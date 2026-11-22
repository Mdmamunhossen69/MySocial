// Scheduled job (GitHub Actions): runs the AI bots. Everything is template based (js/bots-brain.js), no LLM.
//
// Security model
//  * No Admin SDK / service-account key. The job signs in as a normal Firebase Auth user (the
//    "bot runner") with email + password from GitHub Secrets and uses Firestore's REST API.
//  * Firestore rules decide what that user may do: only act AS an AI bot (public posts, never video,
//    comments, a reaction under a bot's own key, chat replies). It cannot touch real users' data.
//
// What it does each run (all limits are enforced here AND configurable from the Admin panel):
//  1. Global switch  settings/global.botsEnabled. FAIL-CLOSED: bots run ONLY while it is explicitly true. A missing
//                    document or field means OFF. The same rule is enforced by firestore.rules (runnerOn()), so even
//                    this script cannot write while it is off.
//  2. Auto posts     bots with autoPost on, within their daily limit.
//  3. Auto engagement on REAL users' posts: ONLY when the author turned on
//                    Settings -> "Allow AI bots to react and comment" (users/{uid}.settings.allowBotEngagement).
//                    At most one bot per post, a relevant comment + a reaction, always shown as AI.
//  4. Bot-to-bot comments: only if settings/global.botToBotComments is on (default OFF, to avoid
//                    staged conversations that look like real popularity).
//  5. Chat replies   answers messages users sent to a bot (botInbox). A row is only a POINTER to the chat message;
//                    the private text is read from the chat, never copied into logs, state or memory. After a
//                    successful reply the row is closed and deleted; after a failure it stays pending (max 5 tries).
//  Every action is written to botLogs (a code like "chat:greeting", never the user's text).
//
// PILOT MODE (default ON, BOT_PILOT_ONLY=0 turns it off): only the three smart pilot bots (bot_01, bot_17, bot_19) act.
// They use js/brain/* (own rule-based engine, no external AI) with an independent memory in botBrains/{botId}:
//   * chat: memory changes are applied to a copy; a "forget me" is saved BEFORE the reply, other memory AFTER it
//   * posts: at most 1 per bot per Dhaka day, never the same entry twice, deterministic post id (a re-run cannot duplicate)
//   * comments/reactions: only on posts whose author allowed bot engagement, never on sensitive posts, never bot-to-bot
// The other 20 bots do nothing in pilot mode (their chat rows stay pending, nothing is answered, deleted or skipped).
//
// Safety net: a daily read budget (scripts/lib/budget.mjs). BOT_DAILY_READS is a TEMPORARY cap (default 6000), BOT_RUN_READS
// limits one run (default 500). Soft limit 70% = no new posts/engagement, hard limit = full stop (exit 0).
//
// Env: BOT_RUNNER_EMAIL, BOT_RUNNER_PASSWORD (secrets), BOT_POSTS, BOT_COMMENTS (optional),
//      DRY_RUN=1 (print only), AUTH_URL / FS_URL (override endpoints, used by tests).
import { BOTS, isBotId } from '../js/bots-data.js';
import { makeComment, pickReaction, chatReply, nextPostText, relevance, normalize } from '../js/bots-brain.js';
import { firebaseConfig } from '../js/firebase-config.js';
import { createClient, eq, and, lt } from './lib/firestore-rest.mjs';
import { Budget, BudgetStop, meter, isQuotaError } from './lib/budget.mjs';
import { PilotBrains, PilotProvider, answerPilot, isPilot, BrainOwnerError, BrainConflictError } from './lib/pilot.mjs';
import { PILOT_BOT_IDS } from '../js/brain/vocab.js';
import { shouldPostNow, composePost, recordPost, postId, decideEngagement, recordEngagement, recordFailure as brainFailure } from '../js/brain/social.js';
import { botStatusPatch, nextHeartbeat, effectiveLimits } from '../js/brain/status.js';

const EMAIL = process.env.BOT_RUNNER_EMAIL;
const PASSWORD = process.env.BOT_RUNNER_PASSWORD;
const AUTH_URL = process.env.AUTH_URL || 'https://identitytoolkit.googleapis.com';
const FS_URL = process.env.FS_URL || 'https://firestore.googleapis.com';
const DRY = process.env.DRY_RUN === '1';
const clock = () => (process.env.BOT_NOW && Number.isFinite(Date.parse(process.env.BOT_NOW)) ? Date.parse(process.env.BOT_NOW) : Date.now());   // BOT_NOW: tests only
const PILOT_ONLY = process.env.BOT_PILOT_ONLY !== '0';   // default ON: only bot_01 / bot_17 / bot_19 act
const FULL = !(process.env.BOT_POSTS === '0' && process.env.BOT_COMMENTS === '0');   // the hourly job (posts + engagement) or the chat-only job
let siteGlobal = {};          // settings/global as read at the start of the run
let LIMITS_NOW = {};          // settings/global.pilotLimits, validated (the Admin panel's comment / reaction / read limits)
const botErrors = new Map();  // pilot bot id -> a short error CODE of this run (for botStatus only, never message text)

if (!EMAIL || !PASSWORD) {
  console.log('Bot runner is not configured (BOT_RUNNER_EMAIL / BOT_RUNNER_PASSWORD secrets are missing). Nothing to do.');
  process.exit(0);
}
if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
  console.error('js/firebase-config.js is missing apiKey or projectId.');
  process.exit(1);
}

const rand = (n) => Math.floor(Math.random() * n);
const shuffle = (a) => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = rand(i + 1); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const num = (v, d, max = 10) => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : d; };
const today = () => new Date().toISOString().slice(0, 10);
const socialOpts = () => ({ ...(LIMITS_NOW.commentsPerDay !== undefined ? { commentsPerDay: LIMITS_NOW.commentsPerDay } : {}), ...(LIMITS_NOW.reactionsPerDay !== undefined ? { reactionsPerDay: LIMITS_NOW.reactionsPerDay } : {}) });
const noteError = (botId, what, e) => botErrors.set(botId, `${what}-${e instanceof BrainOwnerError ? 'memory-owner' : e instanceof BrainConflictError ? 'memory-conflict' : errCode(e)}`.slice(0, 40));

let token = '';
const budget = Budget.fromEnv();
const rawFs = createClient({ projectId: firebaseConfig.projectId, fsUrl: FS_URL, getToken: async () => token });
const fs = meter(rawFs, budget);
let maintenanceDone = false;
const brains = new PilotBrains(fs, { dry: DRY });
const provider = new PilotProvider(fs, { dry: DRY });

async function signIn() {
  const res = await fetch(`${AUTH_URL}/v1/accounts:signInWithPassword?key=${encodeURIComponent(firebaseConfig.apiKey)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD, returnSecureToken: true })
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.idToken) throw new Error(`Sign-in failed (${res.status}). Check the BOT_RUNNER_* secrets.`);
  token = j.idToken;
  console.log('Signed in as the bot runner.');
}

// ------------------------------------------------------------ state (kept in one small doc)
async function loadState() {
  const d = (await fs.get('botState/runner')) || {};
  const parse = (v, fb) => { try { return v ? JSON.parse(v) : fb; } catch { return fb; } };
  const st = {
    used: parse(d.used, {}), commented: parse(d.commented, []), engaged: parse(d.engaged, []),
    daily: parse(d.daily, {}), usedComments: parse(d.usedComments, {})
  };
  if (st.daily.date !== today()) st.daily = { date: today(), counts: {}, chat: {} };
  st.daily.counts ||= {}; st.daily.chat ||= {};
  return st;
}
async function saveState(st) {
  await fs.patch('botState/runner', {
    used: JSON.stringify(st.used),
    commented: JSON.stringify(st.commented.slice(-400)),
    engaged: JSON.stringify(st.engaged.slice(-400)),
    daily: JSON.stringify(st.daily),
    usedComments: JSON.stringify(st.usedComments),
    updatedAt: new Date()
  });
}

// ------------------------------------------------------------ write helpers (all honour DRY_RUN)
async function log(bot, kind, targetId, text) {
  if (DRY) return;
  try {
    // `text` is public bot content (a post / comment the bot wrote) or a code such as "chat:greeting". Never a user's message.
    await fs.create('botLogs', { botId: bot.id, botName: bot.name, kind, targetId: targetId || '', text: String(text || '').slice(0, 200), source: 'runner', createdAt: new Date() });
  } catch (e) { console.warn('log failed:', e.message); }
}

async function createPost(bot, text) {
  if (DRY) { console.log(`[dry] post as ${bot.name}: ${text}`); return 'dry'; }
  return fs.create('posts', {
    uid: bot.id, authorName: bot.name, text, image: '',
    videoUrl: '', // bots never post video (rules enforce this too)
    visibility: 'public', audience: [], groupId: null, sharedFrom: null,
    reactions: {}, commentCount: 0, shareCount: 0, createdAt: new Date()
  });
}

async function createComment(bot, postId, text) {
  if (DRY) { console.log(`[dry] comment as ${bot.name} on ${postId}: ${text}`); return; }
  await fs.create(`posts/${postId}/comments`, { uid: bot.id, authorName: bot.name, text, ai: true, createdAt: new Date() });
  await fs.increment(`posts/${postId}`, 'commentCount', 1);
}

async function react(bot, postId, type) {
  if (DRY) { console.log(`[dry] ${type} reaction as ${bot.name} on ${postId}`); return; }
  await fs.patch(`posts/${postId}`, { reactions: { [bot.id]: type } }, [`reactions.${bot.id}`]);
}

async function tell(bot, toUid, type, postId, extra) {
  if (DRY) return;
  try {
    await fs.create('notifications', { to: toUid, type, from: bot.id, fromName: bot.name, postId, extra: extra || null, read: false, createdAt: new Date() });
  } catch (e) { console.warn('notification failed:', e.message); }
}

// ------------------------------------------------------------ bots + limits
// a profile document merged with the built-in data for the fields it lacks
function shapeBot(d) {
  const base = BOTS.find((b) => b.id === d.id);
  if (!base && !isBotId(d.id)) return null;
  return {
    ...(base || { posts: [], postsBn: [] }),
    ...d,
    // post ideas: the ones an admin typed in the panel win over the built-in list
    posts: Array.isArray(d.ideas) && d.ideas.length ? d.ideas : (base && base.posts) || [],
    postsBn: Array.isArray(d.ideasBn) && d.ideasBn.length ? d.ideasBn : (base && base.postsBn) || [],
    interests: Array.isArray(d.interests) && d.interests.length ? d.interests : (base && base.interests) || [],
    personality: d.personality || (base && base.personality) || 'friendly',
    lang: d.lang || (base && base.lang) || 'both'
  };
}
async function loadBots() {
  if (PILOT_ONLY) {   // 3 direct reads instead of a 60-document query
    const out = [];
    for (const id of PILOT_BOT_IDS) { const d = await fs.get(`users/${id}`); if (d && d.isBot === true) { const b = shapeBot(d); if (b) out.push(b); } }
    return out;
  }
  // Live profile docs (so admin edits apply); fall back to the built-in data for fields a doc lacks.
  const docs = await fs.query({ from: [{ collectionId: 'users' }], where: eq('isBot', true), limit: 60 });
  return docs.map(shapeBot).filter(Boolean);
}
const limitOf = (bot) => (Number.isFinite(bot.dailyLimit) ? bot.dailyLimit : 6);
const usedToday = (st, bot) => st.daily.counts[bot.id] || 0;
const canAct = (st, bot) => bot.active !== false && usedToday(st, bot) < limitOf(bot);
const spend = (st, bot) => { st.daily.counts[bot.id] = usedToday(st, bot) + 1; };

// ------------------------------------------------------------ chat inbox (pointer rows)
const pairId = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
const MAX_ATTEMPTS = 5;
const RETENTION_MS = 7 * 24 * 3600 * 1000;
const errCode = (e) => { const m = /->\s*(\d{3})/.exec(String((e && e.message) || '')); return m ? `http-${m[1]}` : 'error'; };

// The kill switch can be turned OFF while a run is working. Firestore then answers 403 to every further read/write of the runner (the rules
// check the switch on each request). That is a normal stop, not a failure: when a 403 arrives the PUBLIC switch is read again, and if it is no
// longer explicitly ON the run stops cleanly. (If it is still ON a 403 is a real problem, e.g. rules not published, and is reported as usual.)
class SwitchedOff extends BudgetStop { constructor() { super('switched off'); this.name = 'SwitchedOff'; this.message = 'The bots were switched off during the run'; } }
async function guardSwitch(e) {
  if (!/->\s*403\b/.test(String((e && e.message) || e))) return;
  let g = null;
  try { g = await rawFs.get('settings/global'); } catch { return; }       // cannot tell: treat it as the original error
  if (!g || g.botsEnabled !== true) throw new SwitchedOff();
}

async function deleteRow(id) { await fs.deleteMany([`${fs.docs}/botInbox/${id}`]); }

// Answered: remember that, blank an OLD row's text (private), then delete the row. If the delete fails the row stays
// as "answered" and is removed by the next maintenance pass.
async function closeAnswered(m) {
  if (DRY) return;
  await fs.patch(`botInbox/${m.id}`, { handled: true, answered: true, handledAt: new Date(), ...(typeof m.text === 'string' && m.text ? { text: '' } : {}) });
  try { await deleteRow(m.id); } catch (e) { console.warn(`inbox row ${m.id} kept for the next clean-up (${errCode(e)})`); }
}
// Not answered on purpose (policy / nothing to answer): marked handled so it is not retried, but NOT deleted here.
// (Rows that still hold an old text are removed by the 7-day clean-up.)
async function closeSkipped(m, why) {
  if (DRY) return;
  await fs.patch(`botInbox/${m.id}`, { handled: true, handledAt: new Date(), skipped: why });
}
// A reply failed: keep the row (and the message) pending, count the attempt, give up after MAX_ATTEMPTS.
async function recordFailure(m, e) {
  if (DRY) return;
  const attempts = (Number.isInteger(m.attempts) ? m.attempts : 0) + 1;
  try {
    await fs.patch(`botInbox/${m.id}`, { attempts, lastError: errCode(e), ...(attempts >= MAX_ATTEMPTS ? { handled: true, skipped: 'gave-up' } : {}) });
  } catch (e2) { console.warn(`could not record the failure of inbox row ${m.id} (${errCode(e2)})`); }
}

// Once per Pacific day: remove leftovers (answered rows whose delete failed) and rows older than 7 days.
// Every candidate is re-checked here before it is deleted, and firestore.rules check it again.
async function maintenance() {
  if (DRY || !budget.maintenanceDue()) return;
  let removed = 0;
  const left = await fs.query({ from: [{ collectionId: 'botInbox' }], where: and(eq('handled', true), eq('answered', true)), limit: 25 });
  const cutoff = new Date(Date.now() - RETENTION_MS);
  const old = await fs.query({ from: [{ collectionId: 'botInbox' }], where: lt('createdAt', cutoff), limit: 25 });
  const safe = new Map();
  for (const r of left) if (r.id && typeof r.fromUid === 'string' && isBotId(r.botId) && r.answered === true && r.handled === true) safe.set(r.id, r);
  for (const r of old) if (r.id && typeof r.fromUid === 'string' && isBotId(r.botId) && r.createdAt instanceof Date && r.createdAt.getTime() < cutoff.getTime()) safe.set(r.id, r);
  for (const id of safe.keys()) { try { await deleteRow(id); removed++; } catch (e) { console.warn(`clean-up of ${id} failed (${errCode(e)})`); } }
  maintenanceDone = true;
  console.log(`Inbox clean-up: ${removed} row(s) removed.`);
}

async function answerRow(m, bot, st) {
  if (!bot || bot.active === false || bot.chatEnabled === false) return closeSkipped(m, 'chat-disabled');
  if (typeof m.fromUid !== 'string' || m.chatId !== pairId(m.fromUid, m.botId)) return closeSkipped(m, 'bad-row'); // never act on a row that does not match its own chat
  if ((st.daily.chat[m.fromUid] || 0) >= 15) return closeSkipped(m, 'daily-limit');
  const chat = await fs.get(`chats/${m.chatId}`);
  if (!chat || chat.type !== 'private' || !(chat.members || []).includes(m.fromUid) || !(chat.members || []).includes(bot.id)) return closeSkipped(m, 'no-chat');
  // the user's words: from the chat message the row points to (old rows still carry a copy). Used in memory only.
  let text = typeof m.text === 'string' ? m.text : '';
  if (!text) {
    const msg = typeof m.messageId === 'string' && m.messageId ? await fs.get(`chats/${m.chatId}/messages/${m.messageId}`) : null;
    if (!msg) return closeSkipped(m, 'message-gone');
    if (msg.uid !== m.fromUid) return closeSkipped(m, 'bad-pointer');
    text = String(msg.text || '');
  }
  const hist = (await fs.query({
    from: [{ collectionId: 'messages' }],
    orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }], limit: 6
  }, `chats/${m.chatId}`)).reverse();
  if (isPilot(bot.id)) return answerPilotRow(m, bot, st, text, hist);
  const reply = chatReply({ bot, text, history: hist });
  text = '';
  if (DRY) { console.log(`[dry] chat reply as ${bot.name} (${reply.intent}/${reply.lang})`); return 'answered'; }
  try {
    // fixed id = one reply per row, even if two runs overlap: the second create answers 409 (already replied)
    await fs.create(`chats/${m.chatId}/messages`, { uid: bot.id, text: reply.text, image: '', ai: true, createdAt: new Date() }, `r_${m.id}`);
  } catch (e) {
    if (!/->\s*409\b/.test(String(e.message))) throw e; // a real failure: the caller keeps the row pending
    console.log(`Row ${m.id} was already answered; closing it.`);
  }
  try { await fs.patch(`chats/${m.chatId}`, { lastMessage: { text: reply.text, uid: bot.id }, lastAt: new Date() }); }
  catch (e) { console.warn(`chat preview not updated (${errCode(e)})`); } // the reply itself is sent; do not retry it
  await log(bot, 'chat', m.chatId, `chat:${reply.intent}`);
  st.daily.chat[m.fromUid] = (st.daily.chat[m.fromUid] || 0) + 1;
  await closeAnswered(m);
  console.log(`Chat reply as ${bot.name} (${reply.intent}/${reply.lang})`);
  return 'answered';
}

// A pilot bot answers with its own brain and memory (scripts/lib/pilot.mjs). The user's text is passed on and dropped.
async function answerPilotRow(m, bot, st, text, hist) {
  if (DRY) { console.log(`[dry] chat reply as ${bot.name} (pilot brain)`); return 'answered'; }
  const send = async (out) => {
    try {
      // fixed id = one reply per row, even if two runs overlap: the second create answers 409 (already replied)
      await fs.create(`chats/${m.chatId}/messages`, { uid: bot.id, text: out, image: '', ai: true, createdAt: new Date() }, `r_${m.id}`);
    } catch (e) {
      if (!/->\s*409\b/.test(String(e.message))) throw e; // a real failure: the caller keeps the row pending
      console.log(`Row ${m.id} was already answered; closing it.`);
    }
    try { await fs.patch(`chats/${m.chatId}`, { lastMessage: { text: out, uid: bot.id }, lastAt: new Date() }); }
    catch (e) { console.warn(`chat preview not updated (${errCode(e)})`); }
  };
  const r = await answerPilot({ brains, provider, bot, uid: m.fromUid, text, history: hist, send, now: clock() });
  text = '';
  await log(bot, 'chat', r.quiet ? '' : m.chatId, r.log);   // a code only; safety-related messages are logged without a chat id
  st.daily.chat[m.fromUid] = (st.daily.chat[m.fromUid] || 0) + 1;
  await closeAnswered(m);
  console.log(`Chat reply as ${bot.name} (${r.quiet ? 'safety' : r.intent}/${r.lang})${r.failed ? ' [fallback sentence]' : ''}`);
  return 'answered';
}

// ------------------------------------------------------------ pilot: own posts and engagement
async function pilotPosts(bots, st, stats) {
  for (const bot of bots) {
    if (budget.softReached) break;
    if (bot.active === false || bot.autoPost === false) continue;
    try {
      const brain = await brains.load(bot.id);
      const now = clock();
      const when = shouldPostNow({ botId: bot.id, brain, now });
      if (!when.ok) { console.log(`${bot.name}: no post (${when.why})`); continue; }
      const draft = brains.copy(brain);
      const p = composePost({ bot, brain: draft, now });
      if (!p) { console.log(`${bot.name}: no post (no fresh content left)`); continue; }
      const id = postId(bot.id, now, draft);          // deterministic: a re-run of the same slot answers 409 instead of duplicating
      let created = true;
      if (DRY) { console.log(`[dry] post as ${bot.name}: ${p.text}`); continue; }
      try {
        await fs.create('posts', { uid: bot.id, authorName: bot.name, text: p.text, image: '', videoUrl: '', visibility: 'public', audience: [], groupId: null, sharedFrom: null, reactions: {}, commentCount: 0, shareCount: 0, createdAt: new Date() }, id);
      } catch (e) { if (!/->\s*409\b/.test(String(e.message))) throw e; created = false; }
      recordPost(draft, p, now, bot.id);               // counts the day even when the post already existed
      await brains.save(bot.id, draft);
      if (created) { stats.posts++; await log(bot, 'post', id, p.text); console.log(`Posted as ${bot.name} (${id}): ${p.text.slice(0, 70)}`); }
      else console.log(`${bot.name}: post ${id} already existed; day recorded.`);
    } catch (e) {
      if (e instanceof BudgetStop || isQuotaError(e)) throw e;
      await guardSwitch(e);
      if (e instanceof BrainConflictError) {     // the memory moved on under us: the post (if it was made) exists under its fixed id and the next run records the day. Not a bot failure.
        console.warn(`${bot.name}: memory changed while posting; the next run will record it.`); noteError(bot.id, 'post', e); continue;
      }
      console.warn(`${bot.name}: post failed (${e instanceof BrainOwnerError ? 'brain-owner-mismatch' : errCode(e)}).`);
      noteError(bot.id, 'post', e);
      if (!(e instanceof BrainOwnerError)) { try { const b = brains.copy(await brains.load(bot.id)); brainFailure(b, Date.now(), bot.id); await brains.save(bot.id, b); } catch { /* best effort */ } }
    }
  }
}

async function pilotEngagement(bots, recent, optedIn, nEngage, st, stats) {
  let engaged = 0;
  const cutoff = Date.now() - 48 * 3600 * 1000;
  for (const post of shuffle(recent)) {
    if (engaged >= nEngage || budget.softReached) break;
    if (post.groupId || post.hidden || post.commentsDisabled || post.sharedFrom) continue;
    if (post.createdAt && post.createdAt.getTime() < cutoff) continue;
    if (isBotId(post.uid) || st.engaged.includes(post.id)) continue;      // bot-to-bot stays off for the pilot
    if (!(await optedIn(post.uid))) continue;                              // the author must have allowed it
    let chosen = null;
    for (const bot of bots) {
      if (bot.active === false || st.commented.includes(`${post.id}:${bot.id}`)) continue;
      let brain; try { brain = await brains.load(bot.id); } catch { continue; }
      const draft = brains.copy(brain);
      const d = decideEngagement({ bot, brain: draft, post: { id: post.id, uid: post.uid, text: post.text, createdAt: post.createdAt ? post.createdAt.getTime() : 0 }, opts: socialOpts() });
      const comment = bot.autoComment === false ? null : d.comment;
      const reaction = bot.autoReaction === false ? null : d.reaction;
      if (!comment && !reaction) continue;
      if (!chosen || (comment && !chosen.comment)) chosen = { bot, draft, comment, reaction };
      if (comment) break;
    }
    if (!chosen) continue;
    const { bot, draft, comment, reaction } = chosen;                      // at most ONE bot per post
    if (DRY) { console.log(`[dry] ${bot.name} on ${post.id}: ${comment ? 'comment' : ''}${reaction ? ' reaction' : ''}`); continue; }
    // A comment cannot be taken back, so the moment it exists it is REMEMBERED (memory + runner state), before anything else
    // can fail. Otherwise a failed reaction / counter / notification would make the next run comment on the same post again.
    let done = false;
    try {
      if (comment) {
        // FIXED comment id = at most ONE comment per bot per post, whatever the memory or runner state says (a lost state cannot cause a
        // second comment): the second create answers 409 and is treated as "already commented".
        let fresh = true;
        try { await fs.create(`posts/${post.id}/comments`, { uid: bot.id, authorName: bot.name, text: comment.text, ai: true, createdAt: new Date() }, `ai_${bot.id}`); }
        catch (e) { if (!/->\s*409\b/.test(String((e && e.message) || e))) throw e; fresh = false; console.log(`${bot.name}: already commented on ${post.id}; recording it.`); }
        done = true; if (fresh) stats.comments++;
        st.commented.push(`${post.id}:${bot.id}`); st.engaged.push(post.id);
        recordEngagement(draft, post.id, { comment, reaction: null }, Date.now(), bot.id);
        try { await brains.save(bot.id, draft); } catch (e) { console.warn(`${bot.name}: memory not saved (${e instanceof BrainConflictError ? 'memory-conflict' : errCode(e)})`); if (e instanceof BrainConflictError) noteError(bot.id, 'engage', e); }
        if (fresh) {
          try { await fs.increment(`posts/${post.id}`, 'commentCount', 1); } catch (e) { console.warn(`${bot.name}: comment counter not updated (${errCode(e)})`); }
          await log(bot, 'comment', post.id, comment.text); await tell(bot, post.uid, 'comment', post.id);
        }
      }
      if (reaction) {
        await react(bot, post.id, reaction);
        if (!done) { done = true; st.commented.push(`${post.id}:${bot.id}`); st.engaged.push(post.id); }
        stats.reactions++;
        recordEngagement(draft, post.id, { comment: null, reaction }, Date.now(), bot.id);
        try { await brains.save(bot.id, draft); } catch (e) { console.warn(`${bot.name}: memory not saved (${e instanceof BrainConflictError ? 'memory-conflict' : errCode(e)})`); if (e instanceof BrainConflictError) noteError(bot.id, 'engage', e); }
        await log(bot, 'reaction', post.id, reaction); await tell(bot, post.uid, 'reaction', post.id, reaction);
      }
      if (done) { engaged++; console.log(`${bot.name} engaged with post ${post.id} (${comment ? 'comment' : 'reaction'})`); }
    } catch (e) {
      if (e instanceof BudgetStop || isQuotaError(e)) throw e;
      await guardSwitch(e);
      if (done) { engaged++; console.warn(`${bot.name}: part of the engagement on ${post.id} failed after the comment was posted (${errCode(e)}); it will not be repeated.`); }
      else console.warn(`${bot.name}: engagement failed (${errCode(e)}).`);
      noteError(bot.id, 'engage', e);
      if (!done) { try { const b = brains.copy(await brains.load(bot.id)); brainFailure(b, Date.now(), bot.id); await brains.save(bot.id, b); } catch { /* best effort */ } }
    }
  }
}

// ------------------------------------------------------------ main
async function work() {
  let nPosts = num(process.env.BOT_POSTS, 1 + rand(2));
  let nEngage = num(process.env.BOT_COMMENTS, 1 + rand(3));
  console.log(`Plan: up to ${nPosts} post(s), ${nEngage} engagement(s)${DRY ? ' (dry run)' : ''}`);

  // soft limit: optional work stops, chat replies still go on
  if ((nPosts || nEngage) && budget.softReached) {
    console.log(`Soft read limit reached (${budget.usedToday}/${budget.daily} today): no new posts or engagement, chat replies only.`);
    nPosts = 0; nEngage = 0;
  }

  await maintenance();

  // Chat-only runs (BOT_POSTS=0 BOT_COMMENTS=0) exit right away when nobody wrote to a bot: saves free-tier reads.
  // In pilot mode only the pilot bots' rows are fetched (one small query per bot), so rows of the paused bots can never crowd them out.
  let pending = [];
  if (PILOT_ONLY) { for (const id of PILOT_BOT_IDS) pending.push(...await fs.query({ from: [{ collectionId: 'botInbox' }], where: and(eq('handled', false), eq('botId', id)), limit: 10 })); }
  else pending = await fs.query({ from: [{ collectionId: 'botInbox' }], where: eq('handled', false), limit: 25 });
  if (nPosts === 0 && nEngage === 0 && !pending.length) {
    console.log('No new messages for the bots.'); return;
  }

  const bots = await loadBots();
  if (!bots.length) { console.log('No bot profiles found. Create them in Admin -> AI Bots first.'); return; }
  const botMap = new Map(bots.map((b) => [b.id, b]));
  const st = await loadState();
  const stats = { posts: 0, comments: 0, reactions: 0, chats: 0 };
  const global = siteGlobal;

  // 2. auto posts
  if (PILOT_ONLY) { if (nPosts > 0) await pilotPosts(bots, st, stats); }
  else for (const bot of shuffle(bots.filter((b) => b.autoPost !== false && canAct(st, b))).slice(0, nPosts)) {
    if (budget.softReached) break;
    const pick = nextPostText(bot, st.used);
    if (!pick) continue;
    const id = await createPost(bot, pick.text);
    spend(st, bot); stats.posts++;
    await log(bot, 'post', id, pick.text);
    console.log(`Posted as ${bot.name} (${id}): ${pick.text.slice(0, 70)}`);
  }

  // 3/4. engagement on recent public posts
  let engaged = 0;
  if (nEngage > 0 && !budget.softReached) {
    const recent = await fs.query({
      from: [{ collectionId: 'posts' }],
      where: eq('visibility', 'public'),
      orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
      limit: 30
    });
    const cutoff = Date.now() - 48 * 3600 * 1000;
    const authorOk = new Map();
    const optedIn = async (uid) => {
      if (!authorOk.has(uid)) {
        const u = await fs.get(`users/${uid}`);
        authorOk.set(uid, !!(u && !u.banned && u.settings && u.settings.allowBotEngagement === true));
      }
      return authorOk.get(uid);
    };
    if (PILOT_ONLY) await pilotEngagement(bots, recent, optedIn, nEngage, st, stats);
    else for (const post of shuffle(recent)) {
      if (engaged >= nEngage || budget.softReached) break;
      if (post.groupId || post.hidden || post.commentsDisabled || post.sharedFrom) continue;
      if (post.createdAt && post.createdAt.getTime() < cutoff) continue;
      const fromBot = isBotId(post.uid);
      if (st.engaged.includes(post.id)) continue;
      if (fromBot ? global.botToBotComments !== true : !(await optedIn(post.uid))) continue; // consent / default-off rules
      const ranked = shuffle(bots.filter((b) => b.id !== post.uid && b.autoComment !== false && canAct(st, b) && !st.commented.includes(`${post.id}:${b.id}`)))
        .map((b) => ({ b, score: relevance(b, post.text) }))
        .filter((x) => x.score > 0 || (fromBot && !post.text === false))
        .sort((a, c) => c.score - a.score);
      if (!ranked.length) continue;
      const bot = ranked[0].b;
      const usedTexts = [...(st.usedComments[bot.id] || [])];
      const c = makeComment({ bot, post: { text: post.text, image: post.image, authorName: post.authorName }, used: usedTexts });
      if (!c) continue;
      await createComment(bot, post.id, c.text);
      spend(st, bot); stats.comments++; engaged++;
      st.commented.push(`${post.id}:${bot.id}`); st.engaged.push(post.id);
      st.usedComments[bot.id] = [...usedTexts, normalize(c.text)].slice(-60);
      await log(bot, 'comment', post.id, c.text);
      if (!fromBot) await tell(bot, post.uid, 'comment', post.id);
      console.log(`Commented as ${bot.name} on post ${post.id} (${c.topic}/${c.lang}): ${c.text.slice(0, 60)}`);
      if (bot.autoReaction !== false && canAct(st, bot)) {
        const r = pickReaction({ bot, post });
        if (r) {
          await react(bot, post.id, r);
          spend(st, bot); stats.reactions++;
          await log(bot, 'reaction', post.id, r);
          if (!fromBot) await tell(bot, post.uid, 'reaction', post.id, r);
        }
      }
    }
  }

  // 5. chat replies (the rows fetched above, plus rows that arrived since if there is room)
  try {
    const inbox = pending.length ? pending : [];
    // a pilot bot whose stored memory is not its own is quarantined: its rows are left exactly as they are (pending, no attempt counted,
    // no further reads) until an admin resets that memory. The message is not lost because of a fault that is not the message's.
    if (PILOT_ONLY) for (const id of PILOT_BOT_IDS) if (inbox.some((m) => m.botId === id)) { try { await brains.load(id); } catch (e) { if (e instanceof BudgetStop || isQuotaError(e)) throw e; /* anything else: answerPilot meets it again per row */ } }
    for (const m of inbox) {
      if (budget.hardReached) break;
      if (PILOT_ONLY && brains.bad.has(m.botId)) { noteError(m.botId, 'chat', brains.bad.get(m.botId)); continue; }
      try { if ((await answerRow(m, botMap.get(m.botId), st)) === 'answered') stats.chats++; }
      catch (e) {
        if (e instanceof BudgetStop || isQuotaError(e)) throw e; // stop the whole run, the row stays pending
        await guardSwitch(e);
        if (e instanceof BrainOwnerError) { console.warn(`Reply for inbox row ${m.id} not possible: the memory of ${m.botId} is quarantined; the row stays pending.`); noteError(m.botId, 'chat', e); continue; }
        noteError(m.botId, 'chat', e);
        console.warn(`Reply for inbox row ${m.id} failed (${errCode(e)}); it stays pending.`);
        await recordFailure(m, e);
      }
    }
  } finally {
    if (!DRY) { try { await saveState(st); } catch (e) { console.warn(`runner state not saved (${errCode(e)})`); } }
    try { await provider.save(); } catch (e) { console.warn(`provider usage not saved (${errCode(e)})`); }
  }
  console.log(`Done: ${stats.posts} post(s), ${stats.comments} comment(s), ${stats.reactions} reaction(s), ${stats.chats} chat repl${stats.chats === 1 ? 'y' : 'ies'}.`);
}

// ------------------------------------------------------------ status for the Admin panel (counters, health words, error CODES only)
// Written with the UNMETERED client so that a run that hit its read budget can still report. Failures here never fail the run.
// Only while the kill switch is ON (rules enforce it too): with the switch OFF the runner writes nothing.
async function writeStatuses() {
  if (DRY || !PILOT_ONLY || !token) return;
  const now = clock();
  for (const id of PILOT_BOT_IDS) {
    const quarantined = brains.bad.has(id);
    const brain = brains.cache.get(id);
    const err = quarantined ? 'memory-owner' : botErrors.get(id) || '';
    if (!brain && !quarantined && !err) continue;
    const patch = botStatusPatch(quarantined ? null : brain, { botId: id, now, health: quarantined ? 'quarantined' : 'ok', error: err });
    try { await rawFs.patch(`botStatus/${id}`, patch, Object.keys(patch)); budget.addWrite(); }
    catch (e) { console.warn(`status of ${id} not saved (${errCode(e)})`); }
  }
}
async function writeHeartbeat(event) {
  if (DRY || !token) return;
  try {
    const prev = await rawFs.get('botStatus/runner'); budget.addRead(1);
    await rawFs.set('botStatus/runner', nextHeartbeat(prev, event, clock())); budget.addWrite();
  } catch (e) { console.warn(`runner heartbeat not saved (${errCode(e)})`); }
}

async function main() {
  await signIn();
  const ev = { ok: true, full: FULL, botsOn: false, error: '', reads: 0, readsCap: 0, quarantined: [] };
  try {
    // FAIL-CLOSED kill switch: only an explicit botsEnabled === true lets the bots run.
    const global = await fs.get('settings/global');
    siteGlobal = global || {};
    if (!global || global.botsEnabled !== true) {
      console.log(`Bots are OFF (${global ? 'settings/global.botsEnabled is not true' : 'settings/global does not exist'}). Switch them on in Admin -> AI Bots. Nothing to do.`);
      return;
    }
    ev.botsOn = true;
    LIMITS_NOW = effectiveLimits(global.pilotLimits);                 // set in the Admin panel; invalid values are ignored
    if (LIMITS_NOW.dailyReads) budget.applyDaily(LIMITS_NOW.dailyReads);
    budget.load(await fs.get('botState/budget'));
    if (budget.hardReached) { console.log(`Daily read budget reached (${budget.usedToday}/${budget.daily}). Stopping; it resets at midnight Pacific time.`); }
    else {
      try { await work(); }
      catch (e) {
        if (e instanceof BudgetStop) console.log(`Stopping cleanly. ${e.message}. Unanswered messages stay pending.`);
        else if (isQuotaError(e)) console.log('Firestore answered 429 / quota exceeded. Stopping cleanly and NOT retrying.');
        else throw e;
      }
    }
    if (!DRY) { try { await budget.save(fs, { maintenanceDone }); } catch (e) { console.warn(`read counter not saved (${errCode(e)})`); } }
    console.log(budget.summary());
  } catch (e) {
    ev.ok = false; ev.error = errCode(e); throw e;
  } finally {
    if (ev.botsOn) { ev.reads = budget.usedToday; ev.readsCap = budget.daily; }
    ev.quarantined = brains.quarantined();
    if (ev.botsOn) await writeStatuses();
    if (ev.botsOn) await writeHeartbeat(ev);      // while the kill switch is OFF the runner writes nothing at all
  }
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
