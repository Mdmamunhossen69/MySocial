// NON-SENSITIVE status of the pilot bots and of the runner, shared by the runner (writes it) and the Admin panel (reads it).
// Pure functions, no network, no DOM. Nothing here ever holds message text or a user id: counters, a health word, error CODES.
//
//  botStatus/{botId}  one per pilot bot   -> botStatusPatch()      written by the runner after it acted as that bot
//  botStatus/runner   the runner heartbeat -> nextHeartbeat()       written on every run that sees the kill switch ON (while it is OFF the runner writes nothing)
//
// HONESTY RULE: "healthy" only means "a run reported in recently and its last outcome was fine". A workflow file existing,
// or the switch being on, proves nothing. With no heartbeat the answer is "unknown", never "ok".
import { LIMITS } from './memory.js';
import { dhaka } from './util.js';

export const DAY_MS = 86400000;
// how old the last heartbeat of each job may be before the panel calls it late (GitHub starts scheduled jobs late, so generous)
export const STALE_MS = { chat: 90 * 60000, full: 3 * 3600000 };
export const MAX_ERROR_LEN = 40;

// ---- limits an admin may set (settings/global.pilotLimits). The daily POST limit is NOT here: it is fixed at 1 per bot.
export const LIMIT_BOUNDS = {
  commentsPerDay: { min: 0, max: 6, label: 'Comments per bot per day' },
  reactionsPerDay: { min: 0, max: 10, label: 'Reactions per bot per day' },
  dailyReads: { min: 1000, max: 10000, label: 'Daily Firestore read budget of the runner' }
};
const isInt = (v) => typeof v === 'number' && Number.isInteger(v);

// strict check for the Admin form: every value must be a whole number inside its bounds, no unknown keys
export function validateLimits(raw) {
  const errors = []; const value = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, value, errors: ['Limits must be an object.'] };
  for (const k of Object.keys(raw)) if (!LIMIT_BOUNDS[k]) errors.push(`Unknown limit "${k}".`);
  for (const [k, b] of Object.entries(LIMIT_BOUNDS)) {
    if (raw[k] === undefined) continue;
    const n = typeof raw[k] === 'string' && /^\d+$/.test(raw[k].trim()) ? Number(raw[k]) : raw[k];
    if (!isInt(n)) errors.push(`${b.label}: enter a whole number.`);
    else if (n < b.min || n > b.max) errors.push(`${b.label}: must be between ${b.min} and ${b.max}.`);
    else value[k] = n;
  }
  return { ok: errors.length === 0, value, errors };
}
// lenient check for the runner: whatever is stored, only valid values are used, everything else falls back to the built-in default
export function effectiveLimits(stored) {
  const out = {};
  const s = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  for (const [k, b] of Object.entries(LIMIT_BOUNDS)) if (isInt(s[k]) && s[k] >= b.min && s[k] <= b.max) out[k] = s[k];
  return out;
}

// ---- time helpers: a Date, a number of ms or a Firestore Timestamp all work
export const toMs = (v) => (v instanceof Date ? v.getTime() : typeof v === 'number' && Number.isFinite(v) ? v : v && typeof v.toMillis === 'function' ? v.toMillis() : 0);
const safeCode = (c) => String(c || '').replace(/[^\w:.-]/g, '').slice(0, MAX_ERROR_LEN);

// ---- memory health of one bot, from numbers only
export function memoryHealth({ people = 0, bytes = 0, quarantined = false } = {}) {
  if (quarantined) return { state: 'quarantined', label: 'Quarantined', detail: 'The stored memory does not belong to this bot. It is not used and not overwritten. Reset it (super admin) to start fresh.' };
  if (people >= LIMITS.people * 0.9 || bytes >= LIMITS.maxBytes * 0.8) return { state: 'near-limit', label: 'Near its size limit', detail: 'The oldest people are dropped automatically when the limit is reached.' };
  return { state: 'ok', label: 'Healthy', detail: 'Within its size limits.' };
}

// ---- botStatus/{botId}: what the runner writes after it worked as a pilot bot. Built from the bot's own brain.
export function botStatusPatch(brain, { botId, now = Date.now(), health = 'ok', error = '' } = {}) {
  const c = (brain && brain.counters) || {};
  const people = brain && brain.people && typeof brain.people === 'object' ? Object.values(brain.people) : [];
  const lastChat = people.reduce((m, p) => Math.max(m, Number(p && p.last) || 0), 0);
  const acts = [['post', Number(c.lastPostAt) || 0], ['comment', Number(c.lastCommentAt) || 0], ['chat', lastChat]].sort((a, b) => b[1] - a[1]);
  const doc = { v: 1, botId, day: dhaka(new Date(now)).day, updatedAt: new Date(now) };
  if (brain) {
    // the day counters belong to the day stored in the brain; the panel shows them as 0 when that day is not today
    doc.day = typeof c.day === 'string' && c.day ? c.day : doc.day;
    Object.assign(doc, {
      posts: Number(c.posts) || 0, comments: Number(c.comments) || 0, reactions: Number(c.reactions) || 0, chats: Number(c.chats) || 0, failures: Number(c.failures) || 0,
      people: people.length, bytes: JSON.stringify(brain).length
    });
    if (acts[0][1] > 0) { doc.lastActivityAt = new Date(acts[0][1]); doc.lastActivityKind = acts[0][0]; }
  }
  doc.health = health === 'quarantined' ? 'quarantined' : 'ok';
  if (error) { doc.lastError = safeCode(error); doc.lastErrorAt = new Date(now); }
  return doc;
}

// ---- botStatus/runner: the heartbeat. `prev` is the stored document (or null).
//  event = { ok, full, botsOn, error, reads, readsCap, quarantined }   full: this run did posts/engagement (hourly job), else chat only
export function nextHeartbeat(prev, event, now = Date.now()) {
  const day = dhaka(new Date(now)).day;
  const p = prev && prev.day === day ? prev : {};
  const hb = {
    v: 1, day,
    runsToday: (Number(p.runsToday) || 0) + 1,
    failedToday: (Number(p.failedToday) || 0) + (event.ok ? 0 : 1),
    consecutiveFailures: event.ok ? 0 : (Number(prev && prev.consecutiveFailures) || 0) + 1,
    botsOn: event.botsOn === true,
    reads: Math.max(0, Math.round(Number(event.reads) || 0)), readsCap: Math.max(0, Math.round(Number(event.readsCap) || 0)),
    quarantined: Array.isArray(event.quarantined) ? event.quarantined.filter((x) => /^bot_\d\d$/.test(x)).slice(0, 3) : [],
    lastRunAt: new Date(now), updatedAt: new Date(now)
  };
  // timestamps that must survive a run which does not touch them (a failed run keeps the last good time, and vice versa)
  const keep = (k) => { const t = prev && toMs(prev[k]); return t ? new Date(t) : undefined; };
  const set = (k, v) => { if (v) hb[k] = v; };
  set('lastFullRunAt', event.full ? new Date(now) : keep('lastFullRunAt'));
  set('lastChatRunAt', !event.full ? new Date(now) : keep('lastChatRunAt'));
  set('lastOkAt', event.ok ? new Date(now) : keep('lastOkAt'));
  set('lastFailAt', event.ok ? keep('lastFailAt') : new Date(now));
  const err = event.ok ? (prev && prev.lastError) || '' : safeCode(event.error) || 'error';
  if (err) hb.lastError = safeCode(err);
  return hb;
}

const ago = (ms) => { const m = Math.round(ms / 60000); return m < 1 ? 'just now' : m < 90 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
export const agoText = (t, now = Date.now()) => (toMs(t) ? ago(Math.max(0, now - toMs(t))) : 'never');

// One verdict for the panel. States: unknown | failing | stale | paused | healthy.
export function evaluateRunner(hb, now = Date.now(), { botsOn } = {}) {
  // while the global switch is OFF the runner does nothing and writes no report, so no verdict about its health is possible (or needed)
  if (botsOn !== true) return { state: 'paused', label: 'Bots are OFF', detail: `The global kill switch is off: the runner does nothing and writes no report while it is off.${hb ? ` Its last report was ${agoText(hb.lastRunAt, now)}.` : ''}`, chat: late(hb && hb.lastChatRunAt, 'chat', now), full: late(hb && hb.lastFullRunAt, 'full', now) };
  if (!hb) return { state: 'unknown', label: 'No report yet', detail: 'The runner has never reported in. Either it has not run since the switch was turned on, the BOT_RUNNER secrets are missing, or sign-in fails. Check the Actions tab.', chat: late(null, 'chat', now), full: late(null, 'full', now) };
  const chat = late(hb.lastChatRunAt, 'chat', now); const full = late(hb.lastFullRunAt, 'full', now);
  const lastRun = toMs(hb.lastRunAt);
  const fails = Number(hb.consecutiveFailures) || 0;
  let verdict;
  if (!lastRun || now - lastRun > STALE_MS.chat) verdict = { state: 'stale', label: 'Not running', detail: `The last report was ${agoText(hb.lastRunAt, now)}. Scheduled jobs should report at least every 20-60 minutes (GitHub may delay them). Check the Actions tab: the workflows may be disabled, the secrets missing, or GitHub paused them after 60 days without a commit. (If the switch was only just turned on, wait for the next scheduled run.)` };
  else if (fails >= 3) verdict = { state: 'failing', label: 'Failing', detail: `${fails} runs in a row failed (last error code: ${hb.lastError || 'unknown'}).` };
  else if (fails > 0) verdict = { state: 'degraded', label: 'Last run failed', detail: `The latest run failed (code: ${hb.lastError || 'unknown'}); earlier runs were fine.` };
  else verdict = { state: 'healthy', label: 'Healthy', detail: `The last run reported ${agoText(hb.lastRunAt, now)} and finished normally.` };
  return { ...verdict, chat, full };
}
function late(t, kind, now) {
  const ms = toMs(t);
  if (!ms) return { state: 'never', text: 'never' };
  return { state: now - ms > STALE_MS[kind] ? 'late' : 'on-time', text: agoText(ms, now) };
}

// day counters of a botStatus doc, shown as 0 when the stored day is not today (Asia/Dhaka)
export function todayCounts(st, now = Date.now()) {
  const same = st && st.day === dhaka(new Date(now)).day;
  const n = (k) => (same ? Number(st[k]) || 0 : 0);
  return { posts: n('posts'), comments: n('comments'), reactions: n('reactions'), chats: n('chats'), failures: n('failures') };
}

// read budget line: "1,234 of 6,000 (21%)"; budget status word
export function budgetState(reads, cap) {
  if (!cap) return { state: 'unknown', pct: 0 };
  const ratio = (Number(reads) || 0) / cap;     // the WORD is decided on the exact ratio (the runner's soft limit is floor(70%)), the number is only for display
  return { state: ratio >= 1 ? 'stopped' : ratio >= 0.7 ? 'soft-limit' : 'ok', pct: Math.min(100, Math.round(ratio * 100)) };
}
