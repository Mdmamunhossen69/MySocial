// Concurrency, duplicate and interruption safety of the pilot bots (final audit, area B).
// WHAT THESE TESTS ARE: Mock Firestore (tests/mock-firestore.mjs, an in-memory imitation of the REST API with version stamps and preconditions
// like Firestore's updateTime) judged by the real firestore.rules through OUR rules interpreter where `rules: true`.
// WHAT THEY ARE NOT: a real Firestore Emulator or live-Firebase test. (The same precondition behaviour is checked against the real emulator
// by tests/emulator/rest-concurrency.mjs in CI.)
//
// The point: GitHub Actions' concurrency group is only a convenience (it can drop an older PENDING run and does not protect a manual run
// or a second workflow). Data safety must not depend on it. So: every memory write is conditional on the version that was read,
// every created thing has a fixed id, and every piece of work is derived from durable Firestore state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { startMock } from './mock-firestore.mjs';
import { BOTS } from '../js/bots-data.js';
import { emptyBrain, touchPerson } from '../js/brain/memory.js';
import { createClient, isConflict, revOf } from '../scripts/lib/firestore-rest.mjs';
import { PilotBrains, PilotProvider, answerPilot, BrainConflictError } from '../scripts/lib/pilot.mjs';

const now = new Date();
const brainDoc = (id, people = []) => { const b = emptyBrain(id, Date.now()); for (const u of people) touchPerson(b, u, { lang: 'en', topics: ['tech'], now: Date.now() }); return b; };
const clientOf = (m) => createClient({ projectId: 'test-proj', fsUrl: m.url, getToken: async () => 'USER_TOKEN' });
const exec = (file, env) => new Promise((resolve) => {
  const c = spawn('node', [file], { env: { ...process.env, ...env } });
  let stdout = '', stderr = ''; c.stdout.on('data', (d) => { stdout += d; }); c.stderr.on('data', (d) => { stderr += d; });
  c.on('close', (status) => resolve({ status, stdout, stderr }));
});
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SA = JSON.stringify({ client_email: 'svc@test-proj.iam.gserviceaccount.com', private_key: privateKey, project_id: 'test-proj' });
const runDeletion = (m) => exec('scripts/account-deletion.mjs', { FIREBASE_SERVICE_ACCOUNT: SA, FS_URL: m.url, IDT_URL: m.url, TOKEN_URL: `${m.url}/token` });
const runBots = (m, more = {}) => exec('scripts/bot-runner.mjs', { BOT_RUNNER_EMAIL: 'r@x.com', BOT_RUNNER_PASSWORD: 'secret', AUTH_URL: m.url, FS_URL: m.url, BOT_POSTS: '0', BOT_COMMENTS: '0', ...more });
const baseSeed = (extra = {}) => {
  const s = {};
  BOTS.forEach((b) => { s[`users/${b.id}`] = { name: b.name, isBot: true, banned: false }; });
  return { ...s, 'botRunners/runner1': { enabled: true }, 'users/runner1': { name: 'Runner account', banned: false }, 'settings/global': { botsEnabled: true, botToBotComments: false },
    'users/usr_sam_02': { name: 'Sam', banned: false, settings: { allowBotEngagement: true } }, ...extra };
};
const postDoc = (uid, text) => ({ uid, authorName: uid, text, image: '', videoUrl: '', visibility: 'public', audience: [], groupId: null, reactions: {}, commentCount: 0, shareCount: 0, createdAt: now });

// ------------------------------------------------------------ the REST preconditions themselves
test('REST client: a write conditional on the version read succeeds once, a stale one is refused and changes nothing', async () => {
  const m = await startMock({ seed: { 'x/a': { n: 1 } } });
  try {
    const fs = clientOf(m);
    const d = await fs.get('x/a'); const v1 = revOf(d); assert.ok(v1, 'the version of a read document is known');
    assert.equal(Object.keys(d).includes('updateTime'), false, 'the version never becomes a field of the document');
    const w = await fs.set('x/a', { n: 2 }, { ifUpdateTime: v1 }); assert.ok(w.updateTime && w.updateTime !== v1);
    await assert.rejects(fs.set('x/a', { n: 3 }, { ifUpdateTime: v1 }), (e) => isConflict(e));
    assert.equal(m.get('x/a').n, 2, 'the stale write changed nothing');
    await fs.set('x/a', { n: 4 }, { ifUpdateTime: w.updateTime });
    assert.equal(m.get('x/a').n, 4);
  } finally { await m.close(); }
});
test('REST client: ifAbsent creates only a document that does not exist; ifUpdateTime never creates', async () => {
  const m = await startMock({ seed: {} });
  try {
    const fs = clientOf(m);
    await fs.set('x/new', { n: 1 }, { ifAbsent: true });
    await assert.rejects(fs.set('x/new', { n: 2 }, { ifAbsent: true }), (e) => isConflict(e));
    await assert.rejects(fs.set('x/none', { n: 2 }, { ifUpdateTime: '2026-01-01T00:00:00.000001Z' }), (e) => isConflict(e));
    assert.equal(m.get('x/new').n, 1); assert.equal(m.get('x/none'), null);
    assert.equal(isConflict(new Error('GET x -> 500 boom')), false, 'a server error is not a conflict');
  } finally { await m.close(); }
});

// ------------------------------------------------------------ PilotBrains: a stale copy never overwrites a newer memory
test('memory: a save from a stale copy is REFUSED, the newer memory survives, and the next load sees it', async () => {
  const m = await startMock({ seed: { 'botBrains/bot_01': brainDoc('bot_01', ['usr_aaa_01']) } });
  try {
    const brains = new PilotBrains(clientOf(m));
    const mine = brains.copy(await brains.load('bot_01')); touchPerson(mine, 'usr_bbb_02', { lang: 'en', now: Date.now() });
    m.put('botBrains/bot_01', brainDoc('bot_01', ['usr_aaa_01', 'usr_ccc_03']));          // another writer got in first
    await assert.rejects(brains.save('bot_01', mine), (e) => e instanceof BrainConflictError);
    assert.deepEqual(Object.keys(m.get('botBrains/bot_01').people).sort(), ['usr_aaa_01', 'usr_ccc_03'], 'the newer memory was not overwritten');
    const fresh = await brains.load('bot_01'); assert.ok(fresh.people.usr_ccc_03, 'the cache was dropped: the next load reads what is really stored');
  } finally { await m.close(); }
});
test('memory: two runs that both saw NO memory yet: the second creation is refused instead of replacing the first', async () => {
  const m = await startMock({ seed: {} });
  try {
    const a = new PilotBrains(clientOf(m)), b = new PilotBrains(clientOf(m));
    const ba = a.copy(await a.load('bot_17')), bb = b.copy(await b.load('bot_17'));
    touchPerson(ba, 'usr_aaa_01', { lang: 'en', now: Date.now() }); touchPerson(bb, 'usr_bbb_02', { lang: 'en', now: Date.now() });
    await a.save('bot_17', ba);
    await assert.rejects(b.save('bot_17', bb), (e) => e instanceof BrainConflictError);
    assert.deepEqual(Object.keys(m.get('botBrains/bot_17').people), ['usr_aaa_01']);
  } finally { await m.close(); }
});
test('memory: a brain object that was never loaded (unknown version) is never written over a stored memory', async () => {
  const m = await startMock({ seed: { 'botBrains/bot_19': brainDoc('bot_19', ['usr_aaa_01']) } });
  try {
    const brains = new PilotBrains(clientOf(m));
    await assert.rejects(brains.save('bot_19', brainDoc('bot_19', ['usr_zzz_09'])), (e) => e instanceof BrainConflictError);
    assert.deepEqual(Object.keys(m.get('botBrains/bot_19').people), ['usr_aaa_01']);
  } finally { await m.close(); }
});
test('memory: other save failures are NOT reported as conflicts (a 500 stays a 500)', async () => {
  const m = await startMock({ seed: { 'botBrains/bot_01': brainDoc('bot_01') }, faults: { commitAfter: 0 } });
  const fsx = clientOf(m); const brains = new PilotBrains({ ...fsx, set: async () => { throw new Error('PATCH x -> 500 internal'); } });
  try { const b = brains.copy(await brains.load('bot_01')); await assert.rejects(brains.save('bot_01', b), (e) => !(e instanceof BrainConflictError)); } finally { await m.close(); }
});

// ------------------------------------------------------------ answerPilot under a concurrent writer
const drive = async (m, { uid, text, preload = true }) => {
  const fs = clientOf(m); const brains = new PilotBrains(fs); const provider = new PilotProvider(fs);
  if (preload) await brains.load('bot_01');
  return { brains, sent: [], run: async function () { return answerPilot({ brains, provider, bot: { id: 'bot_01', name: 'TechTip Nova' }, uid, text, history: [], send: async (t) => { this.sent.push(t); }, now: Date.now() }); } };
};
test('concurrency: a "forget me" that meets a newer memory is redone on the newer memory: the person is gone, the others and the newer data stay, ONE reply', async () => {
  const m = await startMock({ seed: { 'botBrains/bot_01': brainDoc('bot_01', ['usr_gone_01', 'usr_stay_02']) } });
  try {
    const d = await drive(m, { uid: 'usr_gone_01', text: 'please forget me and delete my data' });
    m.put('botBrains/bot_01', brainDoc('bot_01', ['usr_gone_01', 'usr_stay_02', 'usr_new_03']));     // a concurrent run added someone after we read
    const r = await d.run();
    assert.equal(r.intent, 'forget'); assert.equal(d.sent.length, 1, 'exactly one reply');
    const people = Object.keys(m.get('botBrains/bot_01').people).sort();
    assert.deepEqual(people, ['usr_new_03', 'usr_stay_02'], 'the person is really gone BEFORE the reply, the newer memory is kept');
  } finally { await m.close(); }
});
test('concurrency: a "forget me" that can NEVER be saved sends NO reply (the user is not told it is done when it is not)', async () => {
  const m = await startMock({ seed: { 'botBrains/bot_01': brainDoc('bot_01', ['usr_gone_01']) }, faults: { setConflict: 99 } });
  try {
    const d = await drive(m, { uid: 'usr_gone_01', text: 'please forget me and delete my data' });
    await assert.rejects(d.run(), (e) => e instanceof BrainConflictError);
    assert.equal(d.sent.length, 0, 'no "forgotten" message without a saved forget');
    assert.ok(m.get('botBrains/bot_01').people.usr_gone_01, 'and nothing was claimed or lost');
  } finally { await m.close(); }
});
test('concurrency: after the reply, a memory conflict is rebased on the newer memory: this conversation is kept AND the other writer\'s data is kept', async () => {
  const m = await startMock({ seed: { 'botBrains/bot_01': brainDoc('bot_01', ['usr_aaa_01']) } });
  try {
    const d = await drive(m, { uid: 'usr_sam_02', text: 'how do I make a strong password?' });
    m.put('botBrains/bot_01', brainDoc('bot_01', ['usr_aaa_01', 'usr_ccc_03']));
    const r = await d.run(); assert.equal(d.sent.length, 1); assert.equal(r.failed, false);
    assert.deepEqual(Object.keys(m.get('botBrains/bot_01').people).sort(), ['usr_aaa_01', 'usr_ccc_03', 'usr_sam_02']);
  } finally { await m.close(); }
});

// ------------------------------------------------------------ account deletion
const deletionSeed = (extra = {}) => ({
  'admins/boss': { role: 'super_admin' }, 'users/usr_gone_01': { name: 'Gone' }, 'users/usr_stay_02': { name: 'Stay' },
  'deletionRequests/usr_gone_01': { status: 'pending', requestedBy: 'boss' },
  'botBrains/bot_01': brainDoc('bot_01', ['usr_gone_01', 'usr_stay_02']), 'botBrains/bot_17': brainDoc('bot_17', ['usr_gone_01']), 'botBrains/bot_19': brainDoc('bot_19', ['usr_stay_02']),
  'botState/runner': { used: '{}', daily: JSON.stringify({ date: '2026-11-22', counts: { bot_01: 1 }, chat: { usr_gone_01: 3, usr_stay_02: 2 } }), commented: '[]' }, ...extra });

test('deletion: a stale runner copy cannot bring a deleted person back (its write is refused)', async () => {
  const m = await startMock({ authUsers: ['usr_gone_01'], seed: deletionSeed() });
  try {
    const brains = new PilotBrains(clientOf(m));
    const stale = brains.copy(await brains.load('bot_01'));        // the runner read the memory while the person was still in it
    assert.ok(stale.people.usr_gone_01);
    const r = await runDeletion(m); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(m.get('botBrains/bot_01').people.usr_gone_01, undefined);
    touchPerson(stale, 'usr_stay_02', { lang: 'en', now: Date.now() });
    await assert.rejects(brains.save('bot_01', stale), (e) => e instanceof BrainConflictError);
    assert.equal(m.get('botBrains/bot_01').people.usr_gone_01, undefined, 'the person stays deleted');
  } finally { await m.close(); }
});
test('deletion: the per-day chat counter of the runner no longer holds the deleted person\'s uid; the rest of the state is untouched', async () => {
  const m = await startMock({ authUsers: ['usr_gone_01'], seed: deletionSeed() });
  try {
    const r = await runDeletion(m); assert.equal(r.status, 0, r.stderr + r.stdout);
    const daily = JSON.parse(m.get('botState/runner').daily);
    assert.deepEqual(daily.chat, { usr_stay_02: 2 }); assert.deepEqual(daily.counts, { bot_01: 1 }); assert.equal(daily.date, '2026-11-22');
    assert.equal(m.get('botState/runner').commented, '[]');
    const botDocs = [...m.docs.entries()].filter(([p]) => /^bot(Brains|State|Logs|Inbox)\//.test(p));
    assert.equal(JSON.stringify(botDocs).includes('usr_gone_01'), false, 'the uid is in no bot document any more');
  } finally { await m.close(); }
});
test('deletion: another writer in between (conflict): the memory is read again and the person is still removed; other people stay', async () => {
  const m = await startMock({ authUsers: ['usr_gone_01'], seed: deletionSeed(), faults: { setConflict: 2 } });
  try {
    const r = await runDeletion(m); assert.equal(r.status, 0, r.stderr + r.stdout);
    for (const id of ['bot_01', 'bot_17']) assert.equal(m.get(`botBrains/${id}`).people.usr_gone_01, undefined, id);
    assert.ok(m.get('botBrains/bot_01').people.usr_stay_02); assert.ok(m.get('botBrains/bot_19').people.usr_stay_02, 'a memory that never held the person is not touched');
    assert.equal(m.get('deletionRequests/usr_gone_01').status, 'done');
  } finally { await m.close(); }
});
test('deletion: memory that keeps changing -> the job FAILS honestly, nothing is overwritten, the request stays pending and a later run finishes it (retry-safe)', async () => {
  const m = await startMock({ authUsers: ['usr_gone_01'], seed: deletionSeed(), faults: { setConflict: 999 } });
  try {
    const r1 = await runDeletion(m); assert.notEqual(r1.status, 0);
    assert.equal(m.get('deletionRequests/usr_gone_01').status, 'pending'); assert.match(m.get('deletionRequests/usr_gone_01').note, /retried/);
    assert.ok(m.get('botBrains/bot_19').people.usr_stay_02, 'other memories untouched'); assert.ok(m.get('botBrains/bot_01').people.usr_stay_02);
    m.fault.setConflict = 0;
    const r2 = await runDeletion(m); assert.equal(r2.status, 0, r2.stderr + r2.stdout);
    assert.equal(m.get('deletionRequests/usr_gone_01').status, 'done'); assert.equal(m.get('botBrains/bot_17').people.usr_gone_01, undefined);
    const r3 = await runDeletion(m); assert.equal(r3.status, 0, 'running it again is harmless');
    assert.ok(m.get('botBrains/bot_01').people.usr_stay_02);
  } finally { await m.close(); }
});

// ------------------------------------------------------------ the runner: duplicates and interruptions
test('duplicate comment: a bot comments at most ONCE per post even when its memory AND the runner state were lost (fixed comment id)', async () => {
  const m = await startMock({ seed: baseSeed({ 'posts/ok': postDoc('usr_sam_02', 'My phone battery drains so fast, any tips for my android phone?') }), rules: true });
  try {
    const r1 = await runBots(m, { BOT_COMMENTS: '5' }); assert.equal(r1.status, 0, r1.stderr + r1.stdout);
    const mine = () => m.ids('posts/ok/comments').filter((id) => id === 'ai_bot_01');
    assert.deepEqual(mine(), ['ai_bot_01']);
    for (const p of ['botBrains/bot_01', 'botBrains/bot_17', 'botBrains/bot_19', 'botState/runner']) m.docs.delete(p);          // everything the runner remembers is gone
    const r2 = await runBots(m, { BOT_COMMENTS: '5' }); assert.equal(r2.status, 0, r2.stderr + r2.stdout);
    assert.deepEqual(mine(), ['ai_bot_01'], 'still ONE comment by that bot');
    assert.equal(m.get('posts/ok').commentCount, m.ids('posts/ok/comments').length, 'the counter matches the real number of comments (no double count)');
    assert.deepEqual(m.denied, [], 'the rules never denied the runner');
  } finally { await m.close(); }
});
test('duplicate comment: a comment that already exists is recorded, not repeated, not counted again, no second notification', async () => {
  const m = await startMock({ seed: baseSeed({
    'posts/ok': { ...postDoc('usr_sam_02', 'My phone battery drains so fast, any tips for my android phone?'), commentCount: 1 },
    'posts/ok/comments/ai_bot_01': { uid: 'bot_01', authorName: 'TechTip Nova', text: 'earlier comment', ai: true, createdAt: now } }), rules: true });
  try {
    const r = await runBots(m, { BOT_COMMENTS: '5' }); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(m.get('posts/ok/comments/ai_bot_01').text, 'earlier comment', 'the existing comment is untouched');
    assert.equal(m.get('posts/ok').commentCount, 1, 'not counted twice');
    assert.equal(m.ids('notifications').filter((id) => m.get(`notifications/${id}`).type === 'comment').length, 0, 'no second "bot commented" notification');
    assert.ok(m.get('botBrains/bot_01').own.commented.includes('ok'), 'but it is remembered now, so it is not tried again');
  } finally { await m.close(); }
});
test('interrupted run: the reply was sent but the row was never closed: the next run closes it WITHOUT a second reply', async () => {
  const chat = 'bot_01_usr_sam_02';
  const m = await startMock({ seed: baseSeed({
    [`chats/${chat}`]: { type: 'private', members: ['bot_01', 'usr_sam_02'] }, [`chats/${chat}/messages/m1`]: { uid: 'usr_sam_02', text: 'how do I make a strong password?', createdAt: now },
    [`chats/${chat}/messages/r_i1`]: { uid: 'bot_01', text: 'FIRST REPLY', image: '', ai: true, createdAt: now },
    'botInbox/i1': { botId: 'bot_01', fromUid: 'usr_sam_02', chatId: chat, messageId: 'm1', handled: false, createdAt: now } }), rules: true });
  try {
    const r = await runBots(m); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.deepEqual(m.ids(`chats/${chat}/messages`).filter((id) => id.startsWith('r_')), ['r_i1']); assert.equal(m.get(`chats/${chat}/messages/r_i1`).text, 'FIRST REPLY');
    assert.equal(m.get('botInbox/i1'), null, 'the row is closed and removed');
  } finally { await m.close(); }
});
test('interrupted run: a failed reply leaves the row pending and the memory unchanged; the next run answers it once', async () => {
  const chat = 'bot_01_usr_sam_02';
  const m = await startMock({ seed: baseSeed({
    [`chats/${chat}`]: { type: 'private', members: ['bot_01', 'usr_sam_02'] }, [`chats/${chat}/messages/m1`]: { uid: 'usr_sam_02', text: 'how do I make a strong password?', createdAt: now },
    'botInbox/i1': { botId: 'bot_01', fromUid: 'usr_sam_02', chatId: chat, messageId: 'm1', handled: false, createdAt: now } }), rules: true, faults: { createFail: 1 } });
  try {
    const r1 = await runBots(m); assert.equal(r1.status, 0, r1.stderr + r1.stdout);
    assert.equal(m.ids(`chats/${chat}/messages`).filter((id) => id.startsWith('r_')).length, 0, 'no reply yet'); assert.ok(m.get('botInbox/i1'), 'the message is NOT lost');
    assert.equal(m.get('botBrains/bot_01')?.people?.usr_sam_02, undefined, 'no memory of a conversation that did not happen');
    const r2 = await runBots(m); assert.equal(r2.status, 0, r2.stderr + r2.stdout);
    assert.deepEqual(m.ids(`chats/${chat}/messages`).filter((id) => id.startsWith('r_')), ['r_i1']); assert.equal(m.get('botInbox/i1'), null);
  } finally { await m.close(); }
});
test('duplicate post: the same day\'s post slot is a fixed id; a run that lost its memory cannot post a second time that day', async () => {
  const m = await startMock({ seed: baseSeed(), rules: true });
  try {
    const at = { BOT_POSTS: '3', BOT_NOW: '2026-11-13T15:30:00Z' };
    const r1 = await runBots(m, at); assert.equal(r1.status, 0, r1.stderr + r1.stdout);
    const first = m.ids('posts'); assert.ok(first.length >= 1 && first.length <= 3);
    for (const p of ['botBrains/bot_01', 'botBrains/bot_17', 'botBrains/bot_19']) m.docs.delete(p);                       // memory lost
    const r2 = await runBots(m, at); assert.equal(r2.status, 0, r2.stderr + r2.stdout);
    assert.deepEqual(m.ids('posts').sort(), first.sort(), 'no extra post: each id is bot + day + number');
    for (const id of first) assert.match(id, /^bp_bot_(01|17|19)_20261113_1$/);
  } finally { await m.close(); }
});

// ------------------------------------------------------------ kill switch: nothing private is read while OFF, and a switch-off in the middle stops cleanly
test('kill switch: with the switch OFF the runner reads ONLY the public switch: no inbox, no chat, no memory, no state is touched', async () => {
  const chat = 'bot_01_usr_sam_02';
  for (const off of [{ botsEnabled: false }, { maintenance: false }, null, { botsEnabled: 'true' }]) {
    const s = baseSeed({ [`chats/${chat}`]: { type: 'private', members: ['bot_01', 'usr_sam_02'] }, [`chats/${chat}/messages/m1`]: { uid: 'usr_sam_02', text: 'hello', createdAt: now },
      'botInbox/i1': { botId: 'bot_01', fromUid: 'usr_sam_02', chatId: chat, messageId: 'm1', handled: false, createdAt: now } });
    if (off) s['settings/global'] = off; else delete s['settings/global'];
    const m = await startMock({ seed: s, rules: true });
    try {
      const r = await runBots(m, { BOT_POSTS: '2', BOT_COMMENTS: '2' }); assert.equal(r.status, 0, r.stderr + r.stdout);
      const reads = m.calls.filter((c) => !c.includes('signInWithPassword'));
      assert.deepEqual(reads.map((c) => c.replace(/^(\w+) .*\/documents\//, '$1 ')), ['GET settings/global'], `only the switch is read (${JSON.stringify(off)})`);
      assert.deepEqual(m.denied, [], 'and the rules were not even asked about anything else');
    } finally { await m.close(); }
  }
});
test('kill switch: if it is turned OFF in the middle of a run the run stops cleanly (exit 0), counts no failure against the message and replies to nobody', async () => {
  const chat = 'bot_01_usr_sam_02';
  const flip = ({ method, path, put }) => { if (method === 'POST' && /\/messages$/.test(path)) put('settings/global', { botsEnabled: false }); };
  const m = await startMock({ seed: baseSeed({ [`chats/${chat}`]: { type: 'private', members: ['bot_01', 'usr_sam_02'] }, [`chats/${chat}/messages/m1`]: { uid: 'usr_sam_02', text: 'how do I make a strong password?', createdAt: now },
    'botInbox/i1': { botId: 'bot_01', fromUid: 'usr_sam_02', chatId: chat, messageId: 'm1', handled: false, createdAt: now } }), rules: true, hook: flip });
  try {
    const r = await runBots(m); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /switched off during the run/);
    assert.equal(m.ids(`chats/${chat}/messages`).filter((id) => id.startsWith('r_')).length, 0, 'no reply after the switch was turned off');
    assert.equal(m.get('botInbox/i1').attempts, undefined, 'the message did not lose an attempt');
    assert.equal(m.get('botInbox/i1').handled, false);
  } finally { await m.close(); }
});
test('kill switch: a 403 while the switch is still ON is NOT hidden as a clean stop (e.g. a rules problem): it is a normal failure of that message and is counted', async () => {
  const chat = 'bot_01_usr_sam_02';
  const m = await startMock({ seed: baseSeed({ [`chats/${chat}`]: { type: 'private', members: ['usr_sam_02', 'usr_xyz_99'] }, [`chats/${chat}/messages/m1`]: { uid: 'usr_sam_02', text: 'hi', createdAt: now },
    'botInbox/i1': { botId: 'bot_01', fromUid: 'usr_sam_02', chatId: chat, messageId: 'm1', handled: false, createdAt: now } }), rules: true });   // a chat WITHOUT a bot: the rules refuse the runner
  try {
    const r = await runBots(m); assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.doesNotMatch(r.stdout + r.stderr, /switched off during the run/, 'the switch is ON, so this must not be reported as a switch-off');
    assert.equal(m.get('botInbox/i1').attempts, 1); assert.equal(m.get('botInbox/i1').lastError, 'http-403');
  } finally { await m.close(); }
});
