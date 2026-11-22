// PURE UNIT TESTS of js/brain/status.js (no network, no DOM, no Firestore of any kind).
// What the Admin panel shows about the runner and the pilot bots is decided here, so the honesty rules are tested here:
// "healthy" needs a recent heartbeat, "unknown" when there is none, "paused" while the kill switch is off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateLimits, effectiveLimits, LIMIT_BOUNDS, memoryHealth, botStatusPatch, nextHeartbeat, evaluateRunner, todayCounts, budgetState, agoText, toMs, STALE_MS, MAX_ERROR_LEN } from '../js/brain/status.js';
import { LIMITS, emptyBrain } from '../js/brain/memory.js';

const MIN = 60000;
const T0 = Date.parse('2026-11-16T06:00:00Z');   // 12:00 in Asia/Dhaka, 2026-11-16

// ------------------------------------------------------------------ limits
test('validateLimits: accepts whole numbers inside the bounds, including both ends', () => {
  assert.deepEqual(validateLimits({ commentsPerDay: 0, reactionsPerDay: 10, dailyReads: 1000 }), { ok: true, value: { commentsPerDay: 0, reactionsPerDay: 10, dailyReads: 1000 }, errors: [] });
  assert.equal(validateLimits({ commentsPerDay: 6, reactionsPerDay: 0, dailyReads: 10000 }).ok, true);
});
test('validateLimits: every violation is refused (range, fraction, text, negative, NaN, unknown key, wrong container)', () => {
  const bad = [
    { commentsPerDay: 7 }, { commentsPerDay: -1 }, { commentsPerDay: 1.5 }, { commentsPerDay: NaN }, { commentsPerDay: Infinity }, { commentsPerDay: 'abc' },
    { reactionsPerDay: 11 }, { dailyReads: 999 }, { dailyReads: 10001 }, { dailyReads: null }, { commentsPerDay: true },
    { postsPerDay: 5 },                 // the post limit is fixed at 1 and has no setting
    { commentsPerDay: 2, hack: 1 }
  ];
  for (const b of bad) assert.equal(validateLimits(b).ok, false, JSON.stringify(b));
  for (const b of [null, undefined, 5, 'x', [1, 2]]) assert.equal(validateLimits(b).ok, false, String(b));
});
test('validateLimits: digits typed into a form field are accepted, other text is not', () => {
  assert.deepEqual(validateLimits({ commentsPerDay: ' 3 ' }).value, { commentsPerDay: 3 });
  for (const t of ['3.5', '-1', '1e2', '0x10', '', ' ']) assert.equal(validateLimits({ commentsPerDay: t }).ok, false, `"${t}"`);
});
test('validateLimits: a refused value is never part of the returned value', () => {
  const r = validateLimits({ commentsPerDay: 99, reactionsPerDay: 4 });
  assert.equal(r.ok, false); assert.deepEqual(r.value, { reactionsPerDay: 4 });
});
test('effectiveLimits (what the runner trusts): only valid stored values count, the rest falls back to the defaults (= missing)', () => {
  assert.deepEqual(effectiveLimits({ commentsPerDay: 2, reactionsPerDay: 'x', dailyReads: 50, extra: 1 }), { commentsPerDay: 2 });
  assert.deepEqual(effectiveLimits({ commentsPerDay: 6, reactionsPerDay: 10, dailyReads: 10000 }), { commentsPerDay: 6, reactionsPerDay: 10, dailyReads: 10000 });
  for (const s of [undefined, null, 5, 'text', [], [3]]) assert.deepEqual(effectiveLimits(s), {}, String(s));
  assert.deepEqual(effectiveLimits({ commentsPerDay: 6.5, reactionsPerDay: '3', dailyReads: 10001 }), {});
});
test('the post limit is not configurable at all', () => assert.deepEqual(Object.keys(LIMIT_BOUNDS).sort(), ['commentsPerDay', 'dailyReads', 'reactionsPerDay']));

// ------------------------------------------------------------------ memory health
test('memoryHealth: ok, near its size limit (people or bytes), quarantined wins over everything', () => {
  assert.equal(memoryHealth({ people: 1, bytes: 500 }).state, 'ok');
  assert.equal(memoryHealth({}).state, 'ok');
  assert.equal(memoryHealth({ people: Math.ceil(LIMITS.people * 0.9) }).state, 'near-limit');
  assert.equal(memoryHealth({ people: LIMITS.people * 0.9 - 1 }).state, 'ok');
  assert.equal(memoryHealth({ bytes: LIMITS.maxBytes * 0.8 }).state, 'near-limit');
  assert.equal(memoryHealth({ people: 0, bytes: 0, quarantined: true }).state, 'quarantined');
  assert.equal(memoryHealth({ people: 9999, bytes: 1e9, quarantined: true }).state, 'quarantined');
});

// ------------------------------------------------------------------ botStatusPatch
test('botStatusPatch: counters, sizes and the last activity of a bot; the day is the Asia/Dhaka day', () => {
  const b = emptyBrain('bot_01');
  Object.assign(b.counters, { day: '2026-11-16', posts: 1, comments: 2, reactions: 3, chats: 4, failures: 1, lastPostAt: T0 - 10 * MIN, lastCommentAt: T0 - 30 * MIN });
  b.people = { usr_sam_02: { n: 3, last: T0 - 5 * MIN }, usr_tina_3: { n: 1, last: T0 - 90 * MIN } };
  const p = botStatusPatch(b, { botId: 'bot_01', now: T0 });
  assert.equal(p.v, 1); assert.equal(p.botId, 'bot_01'); assert.equal(p.day, '2026-11-16');
  assert.deepEqual([p.posts, p.comments, p.reactions, p.chats, p.failures, p.people], [1, 2, 3, 4, 1, 2]);
  assert.equal(p.lastActivityKind, 'chat', 'the newest of post / comment / chat');
  assert.equal(p.lastActivityAt.getTime(), T0 - 5 * MIN);
  assert.equal(p.health, 'ok'); assert.ok(p.bytes > 0);
  assert.equal(p.lastError, undefined);
});
test('botStatusPatch: holds NOTHING identifying: no user id, no text, only the allowed keys (the same list as the rules)', () => {
  const b = emptyBrain('bot_17');
  b.people = { usr_sam_02: { n: 1, last: T0 } }; b.own.posted = ['tip-1'];
  const p = botStatusPatch(b, { botId: 'bot_17', now: T0 });
  const allowed = ['v', 'botId', 'day', 'posts', 'comments', 'reactions', 'chats', 'failures', 'people', 'bytes', 'health', 'lastActivityAt', 'lastActivityKind', 'lastErrorAt', 'lastError', 'updatedAt'];
  for (const k of Object.keys(p)) assert.ok(allowed.includes(k), `unexpected key ${k}`);
  assert.ok(!JSON.stringify(p).includes('usr_sam_02'), 'no user id');
  assert.ok(!JSON.stringify(p).includes('tip-1'), 'no memory content');
  for (const v of Object.values(p)) assert.ok(typeof v !== 'object' || v instanceof Date, 'flat values only');
});
test('botStatusPatch: a quarantined bot (no usable brain) reports the word, never counters; an error is cut to a safe short code', () => {
  const p = botStatusPatch(null, { botId: 'bot_19', now: T0, health: 'quarantined', error: 'chat-memory-owner' });
  assert.equal(p.health, 'quarantined'); assert.equal(p.posts, undefined); assert.equal(p.lastError, 'chat-memory-owner'); assert.ok(p.lastErrorAt instanceof Date);
  const long = botStatusPatch(null, { botId: 'bot_19', now: T0, error: 'a b!c/d\n' + 'x'.repeat(100) });
  assert.ok(long.lastError.length <= MAX_ERROR_LEN); assert.match(long.lastError, /^[\w:.-]*$/, 'letters, digits and : . - _ only: free text cannot get in');
  assert.equal(botStatusPatch(emptyBrain('bot_01'), { botId: 'bot_01', now: T0, health: 'bogus' }).health, 'ok', 'an unknown health word is never passed on');
});
test('botStatusPatch: a brain that never did anything has no "last activity" (never an invented one)', () => {
  const p = botStatusPatch(emptyBrain('bot_01'), { botId: 'bot_01', now: T0 });
  assert.equal(p.lastActivityAt, undefined); assert.equal(p.lastActivityKind, undefined);
});

// ------------------------------------------------------------------ heartbeat
const ok = (over = {}) => ({ ok: true, full: true, botsOn: true, reads: 120, readsCap: 6000, quarantined: [], ...over });
test('nextHeartbeat: the first run creates a heartbeat with the right times and counters', () => {
  const h = nextHeartbeat(null, ok(), T0);
  assert.equal(h.v, 1); assert.equal(h.day, '2026-11-16'); assert.equal(h.runsToday, 1); assert.equal(h.failedToday, 0); assert.equal(h.consecutiveFailures, 0);
  assert.equal(h.botsOn, true); assert.equal(h.reads, 120); assert.equal(h.readsCap, 6000);
  assert.equal(h.lastRunAt.getTime(), T0); assert.equal(h.lastFullRunAt.getTime(), T0); assert.equal(h.lastOkAt.getTime(), T0);
  assert.equal(h.lastChatRunAt, undefined, 'a full run is not a chat run'); assert.equal(h.lastFailAt, undefined); assert.equal(h.lastError, undefined);
});
test('nextHeartbeat: runs add up within a day and restart at the next Dhaka day', () => {
  let h = nextHeartbeat(null, ok(), T0);
  h = nextHeartbeat(h, ok({ full: false }), T0 + 20 * MIN);
  assert.equal(h.runsToday, 2);
  const tomorrow = nextHeartbeat(h, ok(), Date.parse('2026-11-16T18:30:00Z'));   // 00:30 on 17th in Dhaka
  assert.equal(tomorrow.day, '2026-11-17'); assert.equal(tomorrow.runsToday, 1); assert.equal(tomorrow.failedToday, 0);
});
test('nextHeartbeat: a chat run and a full run keep each other\'s last time', () => {
  let h = nextHeartbeat(null, ok({ full: true }), T0);
  h = nextHeartbeat(h, ok({ full: false }), T0 + 20 * MIN);
  assert.equal(h.lastFullRunAt.getTime(), T0, 'the full time survives a chat run'); assert.equal(h.lastChatRunAt.getTime(), T0 + 20 * MIN);
  h = nextHeartbeat(h, ok({ full: true }), T0 + 60 * MIN);
  assert.equal(h.lastChatRunAt.getTime(), T0 + 20 * MIN, 'the chat time survives a full run'); assert.equal(h.lastFullRunAt.getTime(), T0 + 60 * MIN);
});
test('nextHeartbeat: failures count in a row, keep the last GOOD time, and one good run resets the row (the error code stays as history)', () => {
  let h = nextHeartbeat(null, ok(), T0);
  h = nextHeartbeat(h, ok({ ok: false, error: 'http-503' }), T0 + 20 * MIN);
  h = nextHeartbeat(h, ok({ ok: false, error: 'http-503' }), T0 + 40 * MIN);
  assert.equal(h.consecutiveFailures, 2); assert.equal(h.failedToday, 2); assert.equal(h.lastError, 'http-503');
  assert.equal(h.lastOkAt.getTime(), T0, 'the last good run is not overwritten by a failure'); assert.equal(h.lastFailAt.getTime(), T0 + 40 * MIN);
  h = nextHeartbeat(h, ok(), T0 + 60 * MIN);
  assert.equal(h.consecutiveFailures, 0); assert.equal(h.lastOkAt.getTime(), T0 + 60 * MIN); assert.equal(h.lastFailAt.getTime(), T0 + 40 * MIN, 'the last failure time is history, kept');
  assert.equal(h.failedToday, 2);
});
test('nextHeartbeat: failures in a row continue across midnight (the row is about runs, not about the day)', () => {
  let h = nextHeartbeat(null, ok({ ok: false, error: 'x' }), Date.parse('2026-11-16T17:50:00Z'));
  h = nextHeartbeat(h, ok({ ok: false, error: 'x' }), Date.parse('2026-11-16T18:10:00Z'));
  assert.equal(h.consecutiveFailures, 2); assert.equal(h.failedToday, 1, 'but "failed today" restarted');
});
test('nextHeartbeat: error codes are sanitised and an error-less failure still says "error"', () => {
  assert.equal(nextHeartbeat(null, ok({ ok: false, error: '' }), T0).lastError, 'error');
  const e = nextHeartbeat(null, ok({ ok: false, error: 'bad thing: user said "hello" /secret' }), T0).lastError;
  assert.ok(e.length <= MAX_ERROR_LEN && /^[\w:.-]*$/.test(e), e);
});
test('nextHeartbeat: only real pilot bot ids can be named as quarantined (at most 3); numbers are clamped to sane values', () => {
  const h = nextHeartbeat(null, ok({ quarantined: ['bot_01', 'usr_sam_02', 'bot_17', 'bot_19', 'bot_02', 'bot_1'], reads: -5, readsCap: 'x' }), T0);
  assert.deepEqual(h.quarantined, ['bot_01', 'bot_17', 'bot_19'].slice(0, 3).filter((x) => h.quarantined.includes(x)));
  assert.ok(h.quarantined.length <= 3 && h.quarantined.every((x) => /^bot_\d\d$/.test(x)));
  assert.equal(h.reads, 0); assert.equal(h.readsCap, 0);
});
test('nextHeartbeat: only the keys the rules allow, flat values', () => {
  const allowed = ['v', 'day', 'lastRunAt', 'lastFullRunAt', 'lastChatRunAt', 'lastOkAt', 'lastFailAt', 'lastError', 'consecutiveFailures', 'runsToday', 'failedToday', 'botsOn', 'reads', 'readsCap', 'quarantined', 'updatedAt'];
  let h = nextHeartbeat(null, ok({ ok: false, error: 'e' }), T0); h = nextHeartbeat(h, ok({ full: false }), T0 + MIN);
  for (const k of Object.keys(h)) assert.ok(allowed.includes(k), k);
});
test('nextHeartbeat: it also accepts a stored heartbeat whose times are Firestore-style timestamps', () => {
  const prev = { day: '2026-11-16', runsToday: 5, lastOkAt: { toMillis: () => T0 - MIN }, lastFullRunAt: { toMillis: () => T0 - 2 * MIN } };
  const h = nextHeartbeat(prev, ok({ ok: false, error: 'e', full: false }), T0);
  assert.equal(h.runsToday, 6); assert.equal(h.lastOkAt.getTime(), T0 - MIN); assert.equal(h.lastFullRunAt.getTime(), T0 - 2 * MIN);
});

// ------------------------------------------------------------------ the verdict the panel shows
const fresh = (over = {}) => ({ day: '2026-11-16', lastRunAt: T0 - 5 * MIN, lastChatRunAt: T0 - 5 * MIN, lastFullRunAt: T0 - 20 * MIN, lastOkAt: T0 - 5 * MIN, consecutiveFailures: 0, ...over });
test('evaluateRunner: NO heartbeat while the switch is on is "unknown", never "healthy" (a workflow file existing proves nothing)', () => {
  for (const hb of [null, undefined]) { const v = evaluateRunner(hb, T0, { botsOn: true }); assert.equal(v.state, 'unknown'); assert.notEqual(v.state, 'healthy'); }
});
test('evaluateRunner: a recent, clean heartbeat is healthy', () => {
  const v = evaluateRunner(fresh(), T0, { botsOn: true });
  assert.equal(v.state, 'healthy'); assert.equal(v.chat.state, 'on-time'); assert.equal(v.full.state, 'on-time');
});
test('evaluateRunner: a heartbeat older than the limit is "stale" (not running), whatever its content says', () => {
  const old = fresh({ lastRunAt: T0 - STALE_MS.chat - MIN });
  assert.equal(evaluateRunner(old, T0, { botsOn: true }).state, 'stale');
  assert.equal(evaluateRunner(fresh({ lastRunAt: T0 - STALE_MS.chat + MIN }), T0, { botsOn: true }).state, 'healthy', 'just inside the limit');
  assert.equal(evaluateRunner(fresh({ lastRunAt: undefined }), T0, { botsOn: true }).state, 'stale', 'no run time at all');
});
test('evaluateRunner: failures: one failed run = degraded, three in a row = failing', () => {
  assert.equal(evaluateRunner(fresh({ consecutiveFailures: 1, lastError: 'http-503' }), T0, { botsOn: true }).state, 'degraded');
  assert.equal(evaluateRunner(fresh({ consecutiveFailures: 2 }), T0, { botsOn: true }).state, 'degraded');
  const f = evaluateRunner(fresh({ consecutiveFailures: 3, lastError: 'http-503' }), T0, { botsOn: true });
  assert.equal(f.state, 'failing'); assert.match(f.detail, /http-503/);
});
test('evaluateRunner: stale wins over "failing" (a dead runner is reported as not running)', () => {
  assert.equal(evaluateRunner(fresh({ consecutiveFailures: 9, lastRunAt: T0 - 5 * 3600000 }), T0, { botsOn: true }).state, 'stale');
});
test('evaluateRunner: while the global switch is off (or missing / not a real true) the answer is "paused", whatever the heartbeat says', () => {
  for (const botsOn of [false, undefined, null, 'true', 1, 'yes']) {
    for (const hb of [null, fresh(), fresh({ consecutiveFailures: 9 })]) assert.equal(evaluateRunner(hb, T0, { botsOn }).state, 'paused', `${botsOn}`);
  }
  assert.equal(evaluateRunner(fresh(), T0).state, 'paused', 'no option at all: still paused');
});
test('evaluateRunner: the two jobs are judged separately: the chat job late, the hourly job on time', () => {
  const v = evaluateRunner(fresh({ lastChatRunAt: T0 - STALE_MS.chat - MIN, lastFullRunAt: T0 - 10 * MIN }), T0, { botsOn: true });
  assert.equal(v.chat.state, 'late'); assert.equal(v.full.state, 'on-time');
  const never = evaluateRunner(fresh({ lastChatRunAt: undefined }), T0, { botsOn: true });
  assert.equal(never.chat.state, 'never'); assert.equal(never.chat.text, 'never');
  assert.equal(evaluateRunner(fresh({ lastFullRunAt: T0 - STALE_MS.full - MIN }), T0, { botsOn: true }).full.state, 'late');
});

// ------------------------------------------------------------------ small helpers
test('todayCounts: day counters count only for today (Asia/Dhaka); an older report shows zeros', () => {
  const st = { day: '2026-11-16', posts: 1, comments: 2, reactions: 3, chats: 4, failures: 5 };
  assert.deepEqual(todayCounts(st, T0), { posts: 1, comments: 2, reactions: 3, chats: 4, failures: 5 });
  assert.deepEqual(todayCounts(st, T0 + 24 * 3600000), { posts: 0, comments: 0, reactions: 0, chats: 0, failures: 0 });
  assert.deepEqual(todayCounts(null, T0), { posts: 0, comments: 0, reactions: 0, chats: 0, failures: 0 });
  assert.deepEqual(todayCounts({ day: '2026-11-16', posts: 'x' }, T0).posts, 0);
  // 23:30 UTC on the 16th is already the 17th in Dhaka
  assert.equal(todayCounts({ day: '2026-11-17', posts: 1 }, Date.parse('2026-11-16T19:00:00Z')).posts, 1);
  assert.equal(todayCounts({ day: '2026-11-16', posts: 1 }, Date.parse('2026-11-16T19:00:00Z')).posts, 0);
});
test('budgetState: ok under 70%, soft limit from 70%, stopped at 100%, unknown without a cap', () => {
  assert.equal(budgetState(100, 6000).state, 'ok'); assert.equal(budgetState(4199, 6000).state, 'ok');
  assert.equal(budgetState(4200, 6000).state, 'soft-limit'); assert.equal(budgetState(5999, 6000).state, 'soft-limit');
  assert.equal(budgetState(6000, 6000).state, 'stopped'); assert.equal(budgetState(9000, 6000).pct, 100);
  assert.equal(budgetState(10, 0).state, 'unknown'); assert.equal(budgetState(10, undefined).state, 'unknown');
});
test('agoText / toMs: readable ages; Date, number and Timestamp inputs; garbage is "never"', () => {
  assert.equal(agoText(T0 - 10 * 1000, T0), 'just now'); assert.equal(agoText(T0 - 5 * MIN, T0), '5 min ago');
  assert.equal(agoText(T0 - 5 * 3600000, T0), '5 h ago'); assert.equal(agoText(T0 - 3 * 86400000, T0), '3 days ago');
  assert.equal(agoText(T0 + 5 * MIN, T0), 'just now', 'a clock a little ahead never shows a negative age');
  for (const g of [null, undefined, 0, 'x', NaN, {}]) assert.equal(agoText(g, T0), 'never', String(g));
  assert.equal(toMs(new Date(T0)), T0); assert.equal(toMs(T0), T0); assert.equal(toMs({ toMillis: () => T0 }), T0); assert.equal(toMs('2026'), 0);
});
