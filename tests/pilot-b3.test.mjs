// B2 audit fixes + the status the runner writes for the B3 Admin panel.
// THIS IS: Mock Firestore + Rules-Interpreter-judged runs of the real scripts. IT IS NOT: a Firestore Emulator test or a live-Firebase test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { startMock } from './mock-firestore.mjs';
import { BOTS } from '../js/bots-data.js';
import { emptyBrain, touchPerson } from '../js/brain/memory.js';

const exec = (script, env) => new Promise((resolve) => {
  const c = spawn('node', [script], { env: { ...process.env, ...env } });
  let stdout = '', stderr = '';
  c.stdout.on('data', (d) => { stdout += d; }); c.stderr.on('data', (d) => { stderr += d; });
  c.on('close', (status) => resolve({ status, stdout, stderr }));
});
const now = new Date();
const seed = (extra = {}) => {
  const s = {};
  BOTS.forEach((b) => { s[`users/${b.id}`] = { name: b.name, isBot: true, banned: false }; });
  return { ...s, 'botRunners/runner1': { enabled: true }, 'users/runner1': { name: 'Runner account', banned: false }, 'settings/global': { botsEnabled: true, botToBotComments: false },
    'users/usr_sam_02': { name: 'Sam', banned: false, settings: { allowBotEngagement: true } }, 'users/usr_tina_3': { name: 'Tina', banned: false, settings: { allowBotEngagement: false } }, ...extra };
};
const env = (m, more = {}) => ({ BOT_RUNNER_EMAIL: 'r@x.com', BOT_RUNNER_PASSWORD: 'secret', AUTH_URL: m.url, FS_URL: m.url, BOT_POSTS: '0', BOT_COMMENTS: '0', ...more });
const run = (m, more) => exec('scripts/bot-runner.mjs', env(m, more));
const postDoc = (uid, text, extra = {}) => ({ uid, authorName: uid, text, image: '', videoUrl: '', visibility: 'public', audience: [], groupId: null, reactions: {}, commentCount: 0, shareCount: 0, createdAt: now, ...extra });
const PHONE = 'My phone battery drains so fast, any tips for my android phone?';
const comments = (m, id) => m.ids(`posts/${id}/comments`);
const DHAKA_2130 = '2026-11-13T15:30:00Z';

// ------------------------------------------------------------ B2 audit fix: a failed REACTION must not make the bot comment twice
test('audit fix: the comment succeeded but the reaction failed -> the comment is remembered and is never repeated by the next run', async () => {
  const m = await startMock({ seed: seed({ 'posts/ok': postDoc('usr_sam_02', PHONE) }), rules: true, faults: { reactionFail: 1 } });
  try {
    const r1 = await run(m, { BOT_COMMENTS: '3' }); assert.equal(r1.status, 0, r1.stderr + r1.stdout);
    assert.equal(comments(m, 'ok').length, 1, 'one comment was posted');
    assert.equal(m.get('posts/ok').reactions.bot_01, undefined, 'the reaction failed (injected)');
    assert.ok(m.get('botBrains/bot_01').own.commented.includes('ok'), 'the memory already knows about the comment');
    for (let i = 0; i < 2; i++) { const r = await run(m, { BOT_COMMENTS: '3' }); assert.equal(r.status, 0, r.stderr + r.stdout); }
    assert.equal(comments(m, 'ok').length, 1, 'still exactly one comment after two more runs');
    assert.deepEqual(m.denied, [], 'the rules never denied the runner');
  } finally { await m.close(); }
});

// ------------------------------------------------------------ B3: what the runner reports to the Admin panel
test('status: a run writes the heartbeat and one status document per active pilot bot; they hold numbers and codes only (no ids of people, no text)', async () => {
  const m = await startMock({ seed: seed({ 'posts/ok': postDoc('usr_sam_02', PHONE) }), rules: true });
  try {
    const r = await run(m, { BOT_POSTS: '1', BOT_COMMENTS: '3', BOT_NOW: DHAKA_2130 }); assert.equal(r.status, 0, r.stderr + r.stdout);
    const hb = m.get('botStatus/runner');
    assert.equal(hb.v, 1); assert.equal(hb.runsToday, 1); assert.equal(hb.failedToday, 0); assert.equal(hb.consecutiveFailures, 0); assert.equal(hb.botsOn, true);
    assert.ok(hb.lastRunAt && hb.lastFullRunAt && hb.lastOkAt, 'times are set'); assert.equal(hb.lastChatRunAt, undefined, 'this was the hourly (full) job');
    assert.ok(hb.readsCap === 6000 && hb.reads > 0 && hb.reads < 500, `reads ${hb.reads}/${hb.readsCap}`);
    const ids = m.ids('botStatus').filter((x) => x !== 'runner'); assert.ok(ids.length >= 1);
    for (const id of ids) { const st = m.get(`botStatus/${id}`); assert.equal(st.botId, id); assert.equal(st.health, 'ok'); assert.ok(['bot_01', 'bot_17', 'bot_19'].includes(id)); assert.equal(typeof st.people, 'number'); }
    const all = JSON.stringify([...m.docs.entries()].filter(([p]) => p.startsWith('botStatus/')));
    assert.ok(!/usr_sam_02|usr_tina_3|battery|android/.test(all), 'no person and no text in any status document');
    assert.deepEqual(m.denied, []);
    // a second, chat-only run keeps the full-run time and adds its own
    const r2 = await run(m, { BOT_POSTS: '0', BOT_COMMENTS: '0', BOT_NOW: '2026-11-13T15:50:00Z' }); assert.equal(r2.status, 0, r2.stderr + r2.stdout);
    const hb2 = m.get('botStatus/runner'); assert.equal(hb2.runsToday, 2);
    assert.equal(hb2.lastFullRunAt.getTime?.() ?? hb2.lastFullRunAt, hb.lastFullRunAt.getTime?.() ?? hb.lastFullRunAt, 'the hourly time survives a chat-only run');
  } finally { await m.close(); }
});

test('status: with the kill switch OFF the runner writes no heartbeat and no status at all', async () => {
  const m = await startMock({ seed: seed({ 'settings/global': { botsEnabled: false } }), rules: true });
  try {
    const r = await run(m, { BOT_POSTS: '1', BOT_COMMENTS: '2', BOT_NOW: DHAKA_2130 }); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.deepEqual(m.ids('botStatus'), []); assert.deepEqual(m.denied, []);
  } finally { await m.close(); }
});

test('status: a bot whose memory is quarantined is reported with a code, and the heartbeat names it', async () => {
  const foreign = { ...emptyBrain('bot_17', Date.now()) };
  const m = await startMock({ seed: seed({ 'botBrains/bot_01': foreign, 'chats/bot_01_usr_sam_02': { type: 'private', members: ['bot_01', 'usr_sam_02'] }, 'chats/bot_01_usr_sam_02/messages/m1': { uid: 'usr_sam_02', text: 'hello', createdAt: now },
    'botInbox/i1': { botId: 'bot_01', fromUid: 'usr_sam_02', chatId: 'bot_01_usr_sam_02', messageId: 'm1', handled: false, createdAt: now } }), rules: true });
  try {
    const r = await run(m, {}); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(m.get('botStatus/bot_01').health, 'quarantined'); assert.equal(m.get('botStatus/bot_01').lastError, 'memory-owner');
    assert.deepEqual(m.get('botStatus/runner').quarantined, ['bot_01']);
    assert.equal(m.get('botInbox/i1').handled, false);
  } finally { await m.close(); }
});

// ------------------------------------------------------------ B3: limits set in the Admin panel
const engageLimits = async (pilotLimits) => {
  const m = await startMock({ seed: seed({ 'settings/global': { botsEnabled: true, pilotLimits }, 'posts/ok': postDoc('usr_sam_02', PHONE) }), rules: true });
  try { const r = await run(m, { BOT_COMMENTS: '3' }); assert.equal(r.status, 0, r.stderr + r.stdout); return { cs: comments(m, 'ok').length, reacted: Object.keys(m.get('posts/ok').reactions).length, out: r.stdout, denied: m.denied }; } finally { await m.close(); }
};
test('limits: comments 0 = no comment (a reaction is still possible); both 0 = nothing; the default still comments', async () => {
  const none = await engageLimits({ commentsPerDay: 0, reactionsPerDay: 0 }); assert.equal(none.cs, 0); assert.equal(none.reacted, 0);
  const rxOnly = await engageLimits({ commentsPerDay: 0, reactionsPerDay: 5 }); assert.equal(rxOnly.cs, 0); assert.equal(rxOnly.reacted, 1);
  const dflt = await engageLimits(undefined); assert.equal(dflt.cs, 1);
});
test('limits: invalid stored values (wrong type, out of range) are ignored, never trusted', async () => {
  for (const bad of [{ commentsPerDay: 99, reactionsPerDay: -4 }, { commentsPerDay: '0' }, { commentsPerDay: 0.5 }, 'x', [1]]) {
    const r = await engageLimits(bad); assert.equal(r.cs, 1, `ignored: ${JSON.stringify(bad)}`);
  }
});
test('limits: the read budget from the Admin panel is used (and a too-small / too-large one is ignored)', async () => {
  const run1 = async (dailyReads) => { const m = await startMock({ seed: seed({ 'settings/global': { botsEnabled: true, pilotLimits: { dailyReads } } }), rules: true }); try { const r = await run(m, {}); return r.stdout; } finally { await m.close(); } };
  assert.match(await run1(2000), /\/2000 \(soft 1400/);
  assert.match(await run1(10000), /\/10000 \(soft 7000/);
  assert.match(await run1(500), /\/6000 /, 'below the minimum: the default stays');
  assert.match(await run1(99999), /\/6000 /, 'above the ceiling: the default stays');
});

// ------------------------------------------------------------ B2 audit fix: deletion also removes the logs that name the person's chats
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SA = JSON.stringify({ client_email: 'svc@test-proj.iam.gserviceaccount.com', private_key: privateKey, project_id: 'test-proj' });
const runDeletion = (m, more = {}) => exec('scripts/account-deletion.mjs', { FIREBASE_SERVICE_ACCOUNT: SA, FS_URL: m.url, IDT_URL: m.url, TOKEN_URL: `${m.url}/token`, ...more });
test('account deletion: bot logs that name this person\'s chat are removed; other people\'s logs and the bot\'s own logs stay', async () => {
  const m = await startMock({ authUsers: ['usr_gone_01'], seed: { 'admins/boss': { role: 'super_admin' }, 'users/usr_gone_01': { name: 'Gone' }, 'deletionRequests/usr_gone_01': { status: 'pending', requestedBy: 'boss' },
    'botLogs/l1': { botId: 'bot_01', kind: 'chat', targetId: 'bot_01_usr_gone_01', text: 'chat:greeting' },
    'botLogs/l2': { botId: 'bot_17', kind: 'chat', targetId: 'bot_17_usr_gone_01', text: 'chat:tip' },
    'botLogs/l3': { botId: 'bot_01', kind: 'chat', targetId: 'bot_01_usr_stay_02', text: 'chat:greeting' },
    'botLogs/l4': { botId: 'bot_01', kind: 'post', targetId: 'bp_bot_01_20261113_1', text: 'a public post' } } });
  try {
    const r = await runDeletion(m); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(m.get('botLogs/l1'), null); assert.equal(m.get('botLogs/l2'), null);
    assert.ok(m.get('botLogs/l3'), 'another person\'s log stays'); assert.ok(m.get('botLogs/l4'), 'public bot activity stays');
    const again = await runDeletion(m); assert.equal(again.status, 0, 'idempotent: running again is harmless');
  } finally { await m.close(); }
});
