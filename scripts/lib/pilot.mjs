// Glue between the smart pilot bots (js/brain/*) and Firestore, used by scripts/bot-runner.mjs and unit-tested on its own.
//
//  * PilotBrains   loads / saves botBrains/{botId}. FAIL-CLOSED: a stored document that does not belong to the bot (or a
//                  bot that is not a pilot) is never read into a reply and never overwritten; the bot is quarantined for
//                  the rest of the run. Every save goes through sanitizeBrain() (ids and numbers only, never message text).
//                  OPTIMISTIC LOCKING: every save is conditional on the version (updateTime) that was read, so a stale copy can never
//                  overwrite a newer memory (a concurrent run, or the deletion job that just removed a person). A refused write throws
//                  BrainConflictError and the cache is dropped.
//  * PilotProvider the provider guard (timeouts, limits, shutdown) with its usage counters stored in botState/provider
//                  (plain numbers) so daily limits and an emergency shutdown survive between runs.
//  * answerPilot   one chat reply: work on a COPY of the memory, persist a "forget me" BEFORE the reply is sent, persist other
//                  memory AFTER it was sent, and never keep the user's text anywhere.
import { emptyBrain, sanitizeBrain, BrainOwnerError } from '../../js/brain/memory.js';
import { isPilot, safeLog } from '../../js/brain/engine.js';
import { guarded, LOCAL, newUsage, exportUsage, restoreUsage } from '../../js/brain/provider.js';
import { recordFailure as brainFailure } from '../../js/brain/social.js';
import { dhaka } from '../../js/brain/util.js';
import { revOf, isConflict } from './firestore-rest.mjs';

export { isPilot, safeLog, BrainOwnerError };
// Another writer (an overlapping run, the deletion job) changed the stored memory after this run read it. The write was REFUSED by
// Firestore (nothing was overwritten); the cached copy is dropped so the next load starts from what is really stored.
export class BrainConflictError extends Error { constructor(botId) { super(`memory of ${botId} changed while this run was working`); this.name = 'BrainConflictError'; this.botId = botId; } }
const strip = (d) => { const { id, path, ...rest } = d || {}; void id; void path; return rest; };

export class PilotBrains {
  constructor(fs, { dry = false } = {}) { this.fs = fs; this.dry = dry; this.cache = new Map(); this.bad = new Map(); this.rev = new Map(); }
  // the bot's memory (a shared, per-run object). Throws BrainOwnerError when the bot is not a pilot or its stored memory is not its own.
  async load(botId) {
    if (!isPilot(botId)) throw new BrainOwnerError(`${botId} is not a pilot bot`);
    if (this.bad.has(botId)) throw this.bad.get(botId);
    if (this.cache.has(botId)) return this.cache.get(botId);
    const d = await this.fs.get(`botBrains/${botId}`);
    try {
      const brain = d ? sanitizeBrain(strip(d), botId) : emptyBrain(botId);
      this.cache.set(botId, brain);
      this.rev.set(botId, d ? revOf(d) : null);      // null = the document did not exist when it was read
      return brain;
    } catch (e) {
      if (e instanceof BrainOwnerError) this.bad.set(botId, e);
      throw e;
    }
  }
  copy(brain) { return structuredClone(brain); }
  async save(botId, brain) {
    const clean = sanitizeBrain(brain, botId);        // throws BrainOwnerError if the object is not this bot's
    if (!this.dry) {
      const seen = this.rev.get(botId);
      // a version we do not know (a stale or foreign cache) is never written over; a missing document is only ever CREATED
      const cond = seen ? { ifUpdateTime: seen } : this.rev.has(botId) ? { ifAbsent: true } : null;
      if (!cond) { this.invalidate(botId); throw new BrainConflictError(botId); }
      try {
        const r = await this.fs.set(`botBrains/${botId}`, clean, cond);
        this.rev.set(botId, (r && r.updateTime) || null);
        if (!(r && r.updateTime)) this.rev.delete(botId);    // no version came back: the next save must re-read first
      } catch (e) {
        if (isConflict(e)) { this.invalidate(botId); throw new BrainConflictError(botId); }
        throw e;
      }
    }
    this.cache.set(botId, clean);
    return clean;
  }
  invalidate(botId) { this.cache.delete(botId); this.rev.delete(botId); }
  quarantined() { return [...this.bad.keys()]; }
}

export class PilotProvider {
  constructor(fs, { dry = false, now = () => Date.now() } = {}) { this.fs = fs; this.dry = dry; this.now = now; this.usage = null; this.dirty = false; }
  async ensure() {
    if (this.usage) return this.usage;
    const day = dhaka(new Date(this.now())).day;
    const d = await this.fs.get('botState/provider');
    this.usage = restoreUsage(d ? strip(d) : null, day);
    return this.usage;
  }
  async answer(input) { const usage = await this.ensure(); this.dirty = true; return guarded(LOCAL, input, { usage }); }
  async save() { if (this.dirty && !this.dry && this.usage) { await this.fs.set('botState/provider', { ...exportUsage(this.usage), updatedAt: new Date(this.now()) }); this.dirty = false; } }
}

// Answers one chat message as a pilot bot. Returns { text, intent, lang, failed, log } where `log` is what may be written to botLogs.
// `send(text)` creates the chat reply and must throw on failure. Nothing of the user's text leaves this function.
export async function answerPilot({ brains, provider, bot, uid, text, history, send, now = Date.now(), rand = Math.random }) {
  const input = { bot: { id: bot.id, name: bot.name }, uid, text, history, now, rand };
  // Up to 3 tries: when the stored memory changed under us (BrainConflictError) the work starts again from what is REALLY stored,
  // so a "forget me" is never lost and a newer memory is never overwritten. Nothing has been sent before the memory step succeeded.
  let live, r, failed, forgot, finalDraft;
  for (let attempt = 0; ; attempt++) {
    live = await brains.load(bot.id);                   // may throw BrainOwnerError: no answer is built, the row stays pending
    const draft = brains.copy(live);                    // a failed reply must not leave half-changed memory behind
    r = await provider.answer({ ...input, brain: draft });
    failed = r.provider === 'static';
    forgot = r.intent === 'forget' && !failed;
    if (!forgot) { finalDraft = draft; break; }
    try { await brains.save(bot.id, draft); break; }    // the memory is really gone BEFORE the user is told so; if this throws, no reply is sent
    catch (e) { if (!(e instanceof BrainConflictError) || attempt >= 2) throw e; }
  }
  await send(r.text);
  if (failed) {
    try { const b = brains.copy(live); brainFailure(b, now, bot.id); await brains.save(bot.id, b); } catch { /* counting the failure is best effort */ }
  } else if (!forgot) {
    try { await brains.save(bot.id, finalDraft); }
    catch (e) {
      // the reply is already sent. If the memory changed meanwhile, redo ONLY the memory step on the newer memory (the new reply text is thrown away),
      // so this conversation is not lost and the newer memory is not overwritten. Any other failure: the next message starts from the older memory.
      if (e instanceof BrainConflictError) {
        try { const d2 = brains.copy(await brains.load(bot.id)); await provider.answer({ ...input, brain: d2 }); await brains.save(bot.id, d2); } catch { /* best effort */ }
      }
    }
  }
  const sl = safeLog(r, bot.id);
  const quiet = ['crisis', 'injection', 'forget'].includes(sl.intent);
  return { text: r.text, intent: r.intent, lang: r.lang, failed, quiet, log: quiet ? 'chat:safety' : `chat:${sl.intent || 'unknown'}` };
}
