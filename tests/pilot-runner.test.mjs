// The real scripts/bot-runner.mjs in PILOT MODE (the default) against the in-memory Firestore imitation, which judges every request
// with the real firestore.rules through OUR rules interpreter.
// THIS IS: a Mock test + Rules-Interpreter-judged. IT IS NOT: a Firestore Emulator test or a live-Firebase test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { startMock } from './mock-firestore.mjs';
import { BOTS } from '../js/bots-data.js';
import { emptyBrain, touchPerson } from '../js/brain/memory.js';

const exec = (env) => new Promise((resolve) => {
  const c = spawn('node', ['scripts/bot-runner.mjs'], { env: { ...process.env, ...env } });
  let stdout = '', stderr = '';
  c.stdout.on('data', (d) => { stdout += d; }); c.stderr.on('data', (d) => { stderr += d; });
  c.on('close', (status) => resolve({ status, stdout, stderr }));
});
const CANARY = 'CANARY-PRIVATE-4417-zebra';
const now = new Date();
const brainDoc = (id, extra = {}) => ({ ...emptyBrain(id, Date.now()), ...extra });
const seed = (extra = {}) => {
  const s = {};
  BOTS.forEach((b) => { s[`users/${b.id}`] = { name: b.name, isBot: true, banned: false }; });
  return { ...s, 'botRunners/runner1': { enabled: true }, 'users/runner1': { name: 'Runner account', banned: false }, 'settings/global': { botsEnabled: true, botToBotComments: false },
    'users/usr_sam_02': { name: 'Sam', banned: false, settings: { allowBotEngagement: true } }, 'users/usr_tina_3': { name: 'Tina', banned: false, settings: { allowBotEngagement: false } }, ...extra };
};
const env = (m, more = {}) => ({ BOT_RUNNER_EMAIL: 'r@x.com', BOT_RUNNER_PASSWORD: 'secret', AUTH_URL: m.url, FS_URL: m.url, BOT_POSTS: '0', BOT_COMMENTS: '0', ...more });
const run = (m, more) => exec(env(m, more));
const chatSeed = (bot, uid, text, rowId = 'i1', msgId = 'm1') => ({
  [`chats/${bot}_${uid}`]: { type: 'private', members: [bot, uid] },
  [`chats/${bot}_${uid}/messages/${msgId}`]: { uid, text, createdAt: now },
  [`botInbox/${rowId}`]: { botId: bot, fromUid: uid, chatId: `${bot}_${uid}`, messageId: msgId, handled: false, createdAt: now }
});
const replies = (m, chat) => m.ids(`chats/${chat}/messages`).filter((id) => id.startsWith('r_'));
const leaks = (m) => [...m.docs.entries()].filter(([p, d]) => !/\/messages\//.test(p) && JSON.stringify(d.fields).includes(CANARY)).map(([p]) => p);
const DHAKA_2130 = '2026-11-13T15:30:00Z';   // 21:30 in Asia/Dhaka = the last active hour: a bot with a free slot posts for sure

test('chat: a pilot bot answers with its brain, memory is saved (ids only), nothing private is stored or logged, the rules never deny the runner', async () => {
  const m = await startMock({ seed: seed(chatSeed('bot_01', 'usr_sam_02', `how do I make a strong password? ${CANARY}`)), rules: true });
  try {
    const r = await run(m); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.deepEqual(replies(m, 'bot_01_usr_sam_02'), ['r_i1']); const rep = m.get('chats/bot_01_usr_sam_02/messages/r_i1'); assert.equal(rep.ai, true); assert.equal(rep.uid, 'bot_01');
    assert.match(rep.text, /pass(word|phrase)/i, 'a real knowledge answer, not the old template bot');
    assert.equal(m.get('botInbox/i1'), null, 'row closed after the reply');
    const brain = m.get('botBrains/bot_01'); assert.equal(brain.botId, 'bot_01'); assert.ok(brain.people.usr_sam_02); assert.equal(brain.people.usr_sam_02.n, 1);
    assert.deepEqual(leaks(m), [], 'the private text is in no document outside the chat'); assert.equal(r.stdout.includes(CANARY) || r.stderr.includes(CANARY), false);
    for (const id of m.ids('botLogs')) assert.match(m.get(`botLogs/${id}`).text, /^chat:[a-z-]+$/);
    assert.deepEqual(m.denied, [], 'no request was denied by the rules');
    assert.ok(m.get('botState/provider').calls >= 1, 'provider usage is stored');
  } finally { await m.close(); }
});

test('3 crisis in chat: supportive answer, no memory of the person, safety log without the chat id, no private text anywhere', async () => {
  const m = await startMock({ seed: seed(chatSeed('bot_19', 'usr_sam_02', `I want to end my life ${CANARY}`)), rules: true });
  try {
    const r = await run(m); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(m.get('chats/bot_19_usr_sam_02/messages/r_i1').text, /999|emergency|helpline/i);
    assert.deepEqual(m.get('botBrains/bot_19').people, {}); assert.deepEqual(leaks(m), []);
    const logs = m.ids('botLogs').map((id) => m.get(`botLogs/${id}`)); assert.equal(logs.length, 1); assert.equal(logs[0].text, 'chat:safety'); assert.equal(logs[0].targetId, '');
    assert.deepEqual(m.denied, []);
  } finally { await m.close(); }
});

test('2 forget me in chat: the person is gone from that bot only; another person stays', async () => {
  const b = brainDoc('bot_01'); touchPerson(b, 'usr_sam_02', { lang: 'en', topics: ['tech'], now: Date.now() }); touchPerson(b, 'usr_tina_3', { lang: 'en', topics: ['tech'], now: Date.now() });
  const m = await startMock({ seed: seed({ ...chatSeed('bot_01', 'usr_sam_02', 'please forget me and delete my data'), 'botBrains/bot_01': b }), rules: true });
  try {
    const r = await run(m); assert.equal(r.status, 0, r.stderr + r.stdout);
    const after = m.get('botBrains/bot_01'); assert.equal(after.people.usr_sam_02, undefined); assert.ok(after.people.usr_tina_3);
    assert.match(m.get('chats/bot_01_usr_sam_02/messages/r_i1').text, /forg|ভুলে|memory|মনে/i); assert.deepEqual(m.denied, []);
  } finally { await m.close(); }
});

test('1 fail closed end to end: a memory document of ANOTHER bot is never used or overwritten; the row stays pending, NO attempt is counted (the fault is not the message\'s), the bot is reported as quarantined', async () => {
  const foreign = brainDoc('bot_17'); touchPerson(foreign, 'usr_tina_3', { lang: 'en', now: Date.now() });
  const m = await startMock({ seed: seed({ ...chatSeed('bot_01', 'usr_sam_02', 'hello'), 'botBrains/bot_01': foreign }), rules: true });
  try {
    const before = JSON.stringify(m.get('botBrains/bot_01'));
    const r = await run(m); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.deepEqual(replies(m, 'bot_01_usr_sam_02'), [], 'no reply'); assert.equal(JSON.stringify(m.get('botBrains/bot_01')), before, 'the stored memory is untouched');
    const row = m.get('botInbox/i1'); assert.equal(row.handled, false); assert.equal(row.attempts, undefined, 'no attempt burned: after an admin resets the memory the message is still answered');
    const st = m.get('botStatus/bot_01'); assert.equal(st.health, 'quarantined'); assert.equal(st.lastError, 'memory-owner');
    assert.deepEqual(m.get('botStatus/runner').quarantined, ['bot_01']);
  } finally { await m.close(); }
});

test('pilot only: the other 20 bots do nothing - their chat rows stay exactly as they were, no posts, no comments', async () => {
  const m = await startMock({ seed: seed({ ...chatSeed('bot_06', 'usr_sam_02', 'hello there'), 'posts/p1': { uid: 'usr_sam_02', authorName: 'Sam', text: 'my phone battery drains so fast', visibility: 'public', createdAt: now, reactions: {}, commentCount: 0 } }), rules: true });
  try {
    const before = JSON.stringify(m.get('botInbox/i1'));
    const r = await run(m, { BOT_POSTS: '3', BOT_COMMENTS: '3', BOT_NOW: DHAKA_2130 }); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(JSON.stringify(m.get('botInbox/i1')), before, 'untouched: not answered, not skipped, not deleted');
    assert.deepEqual(replies(m, 'bot_06_usr_sam_02'), []);
    const authors = m.ids('posts').map((id) => m.get(`posts/${id}`).uid); assert.equal(authors.some((u) => /^bot_(0[2-9]|1[0-6]|1[8]|2\d)$/.test(u)), false, 'no non-pilot bot posted');
  } finally { await m.close(); }
});

test('6 posts: each pilot bot posts at most ONCE per Dhaka day; re-runs and a lost memory cannot create a duplicate', async () => {
  const m = await startMock({ seed: seed(), rules: true });
  try {
    const e = { BOT_POSTS: '2', BOT_COMMENTS: '0', BOT_NOW: DHAKA_2130 };
    const r1 = await run(m, e); assert.equal(r1.status, 0, r1.stderr + r1.stdout);
    const posts = () => m.ids('posts').map((id) => ({ id, ...m.get(`posts/${id}`) })).filter((p) => /^bot_(01|17|19)$/.test(p.uid));
    assert.deepEqual(posts().map((p) => p.uid).sort(), ['bot_01', 'bot_17', 'bot_19']); assert.ok(posts().every((p) => p.id.startsWith('bp_') && p.videoUrl === '' && p.visibility === 'public'));
    for (const id of ['bot_01', 'bot_17', 'bot_19']) { const b = m.get(`botBrains/${id}`); assert.equal(b.counters.posts, 1); assert.equal(b.own.posted.length, 1); }
    await run(m, e); assert.equal(posts().length, 3, 'a second run the same day: no new post');
    m.docs.delete('botBrains/bot_01'); await run(m, e);      // memory lost: the deterministic id answers 409 instead of a duplicate
    assert.equal(posts().filter((p) => p.uid === 'bot_01').length, 1, 'still one post for bot_01'); assert.equal(m.get('botBrains/bot_01').counters.posts, 1, 'and the day is recorded again');
    assert.deepEqual(m.denied, []);
  } finally { await m.close(); }
});

test('6 posts: a bot with no fresh content left posts nothing', async () => {
  const kb = await import('../js/brain/engine.js'); const all = kb.BRAINS.bot_01.kb.filter((x) => x.tip).map((x) => x.id.slice(0, 24));
  const m = await startMock({ seed: seed({ 'botBrains/bot_01': brainDoc('bot_01', { own: { ...emptyBrain('bot_01').own, posted: all } }) }), rules: true });
  try {
    const r = await run(m, { BOT_POSTS: '1', BOT_NOW: DHAKA_2130 }); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /bot_01|TechTip Nova: no post \(no fresh content left\)/); assert.equal(m.ids('posts').some((id) => m.get(`posts/${id}`).uid === 'bot_01'), false);
  } finally { await m.close(); }
});

test('engagement: only on a post whose author allowed it; one bot per post; comment is labelled AI; the author is notified', async () => {
  const postDoc = (uid, text, extra = {}) => ({ uid, authorName: uid, text, image: '', videoUrl: '', visibility: 'public', audience: [], groupId: null, reactions: {}, commentCount: 0, shareCount: 0, createdAt: now, ...extra });
  const m = await startMock({ seed: seed({
    'posts/ok': postDoc('usr_sam_02', 'My phone battery drains so fast, any tips for my android phone?'),
    'posts/nope': postDoc('usr_tina_3', 'My phone battery drains so fast, any tips for my android phone?'),
    'posts/sad': postDoc('usr_sam_02', 'phone battery dying and I feel hopeless and want to give up'),
    'posts/bot': postDoc('bot_05', 'phone battery tips for everybody')
  }), rules: true });
  try {
    const r = await run(m, { BOT_POSTS: '0', BOT_COMMENTS: '5' }); assert.equal(r.status, 0, r.stderr + r.stdout);
    const cs = (id) => m.ids(`posts/${id}/comments`).map((c) => m.get(`posts/${id}/comments/${c}`));
    assert.equal(cs('ok').length, 1, 'exactly one bot commented'); assert.equal(cs('ok')[0].ai, true); assert.equal(cs('ok')[0].uid, 'bot_01');
    assert.equal(cs('nope').length, 0, 'the author did not allow bot engagement'); assert.equal(cs('sad').length, 0, 'sensitive post'); assert.equal(cs('bot').length, 0, 'bot-to-bot is off');
    assert.equal(m.get('posts/nope').reactions.bot_01, undefined);
    assert.ok(m.ids('notifications').some((id) => m.get(`notifications/${id}`).to === 'usr_sam_02'));
    assert.ok(m.get('botBrains/bot_01').own.commented.includes('ok'));
    assert.deepEqual(m.denied, [], 'the rules never denied the runner');
    await run(m, { BOT_POSTS: '0', BOT_COMMENTS: '5' }); assert.equal(cs('ok').length, 1, 'never twice on the same post');
  } finally { await m.close(); }
});

test('kill switch: with bots OFF the pilot writes nothing at all (no reply, no post, no memory)', async () => {
  const m = await startMock({ seed: seed({ ...chatSeed('bot_01', 'usr_sam_02', 'hello'), 'settings/global': { botsEnabled: false } }), rules: true });
  try {
    const r = await run(m, { BOT_POSTS: '2', BOT_COMMENTS: '2', BOT_NOW: DHAKA_2130 }); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.deepEqual(replies(m, 'bot_01_usr_sam_02'), []); assert.equal(m.get('botBrains/bot_01'), null); assert.equal(m.get('botState/provider'), null); assert.equal(m.ids('posts').length, 0);
  } finally { await m.close(); }
});

// ------------------------------------------------------------ account deletion purges the pilot memories
import { generateKeyPairSync } from 'node:crypto';
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SA = JSON.stringify({ client_email: 'svc@test-proj.iam.gserviceaccount.com', private_key: privateKey, project_id: 'test-proj' });
const runDeletion = (m, more = {}) => new Promise((resolve) => {
  const c = spawn('node', ['scripts/account-deletion.mjs'], { env: { ...process.env, FIREBASE_SERVICE_ACCOUNT: SA, FS_URL: m.url, IDT_URL: m.url, TOKEN_URL: `${m.url}/token`, ...more } });
  let stdout = '', stderr = ''; c.stdout.on('data', (d) => { stdout += d; }); c.stderr.on('data', (d) => { stderr += d; });
  c.on('close', (status) => resolve({ status, stdout, stderr }));
});

test('account deletion removes the person from EVERY pilot memory and keeps everybody else (and everything else in the memory)', async () => {
  const mk = (id) => { const b = brainDoc(id); touchPerson(b, 'usr_gone_01', { lang: 'en', topics: ['tech'], now: Date.now() }); touchPerson(b, 'usr_stay_02', { lang: 'en', now: Date.now() }); b.own.posted = ['t-2fa']; b.counters.posts = 1; return b; };
  const m = await startMock({ authUsers: ['usr_gone_01'], seed: { 'admins/boss': { role: 'super_admin' }, 'users/usr_gone_01': { name: 'Gone' }, 'users/usr_stay_02': { name: 'Stay' }, 'deletionRequests/usr_gone_01': { status: 'pending', requestedBy: 'boss' },
    'botBrains/bot_01': mk('bot_01'), 'botBrains/bot_17': mk('bot_17'), 'botBrains/bot_19': mk('bot_19') } });
  try {
    const r = await runDeletion(m); assert.equal(r.status, 0, r.stderr + r.stdout);
    for (const id of ['bot_01', 'bot_17', 'bot_19']) {
      const b = m.get(`botBrains/${id}`); assert.equal(b.botId, id); assert.equal(b.people.usr_gone_01, undefined, `${id}: the deleted person is gone`); assert.ok(b.people.usr_stay_02, `${id}: another person is kept`);
      assert.deepEqual(b.own.posted, ['t-2fa']); assert.equal(b.counters.posts, 1);
    }
    assert.equal(m.get('deletionRequests/usr_gone_01').status, 'done'); assert.equal(m.get('users/usr_gone_01'), null);
  } finally { await m.close(); }
});

test('account deletion: a dry run changes no memory; a memory without the person is not rewritten', async () => {
  const b = brainDoc('bot_01'); touchPerson(b, 'usr_gone_01', { lang: 'en', now: Date.now() });
  const m = await startMock({ authUsers: ['usr_gone_01'], seed: { 'admins/boss': { role: 'super_admin' }, 'users/usr_gone_01': { name: 'Gone' }, 'deletionRequests/usr_gone_01': { status: 'pending', requestedBy: 'boss' }, 'botBrains/bot_01': b, 'botBrains/bot_17': brainDoc('bot_17') } });
  try {
    const before17 = JSON.stringify(m.get('botBrains/bot_17'));
    const r = await runDeletion(m, { DRY_RUN: '1' }); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(m.get('botBrains/bot_01').people.usr_gone_01, 'dry run: still there'); assert.equal(JSON.stringify(m.get('botBrains/bot_17')), before17);
    await runDeletion(m); assert.equal(JSON.stringify(m.get('botBrains/bot_17')), before17, 'untouched when the person was not in it');
  } finally { await m.close(); }
});
