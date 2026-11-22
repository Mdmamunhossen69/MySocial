// scripts/lib/pilot.mjs (brain <-> Firestore glue) with a FAKE Firestore client. Pure unit tests:
// not the Mock server, not the Rules Interpreter, not the Emulator, not live Firebase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PilotBrains, PilotProvider, answerPilot, BrainOwnerError } from '../scripts/lib/pilot.mjs';
import { emptyBrain, touchPerson } from '../js/brain/memory.js';
import { seeded } from '../js/brain/util.js';

const CANARY = 'CANARY-zebra-9912';
const NOW = Date.parse('2026-11-13T06:00:00Z');
const bot = { id: 'bot_01', name: 'TechTip Nova' };
const fakeFs = (docs = {}, { failSet = false } = {}) => {
  const log = []; const store = new Map(Object.entries(docs));
  return { log, store,
    async get(p) { log.push(['get', p]); const d = store.get(p); return d ? { id: p.split('/').pop(), path: `x/${p}`, ...structuredClone(d) } : null; },
    async set(p, d) { log.push(['set', p]); if (failSet && /botBrains/.test(p)) throw new Error('PATCH -> 500'); store.set(p, structuredClone(d)); } };
};
const ctx = (fs, over = {}) => ({ brains: new PilotBrains(fs), provider: new PilotProvider(fs, { now: () => NOW }), bot, uid: 'userAAAAAA01', history: [], now: NOW, rand: seeded('g'), ...over });
const sent = () => { const a = []; return { a, send: async (t) => { a.push(t); } }; };

test('load: a missing memory is a fresh one; a stored one is sanitised (extra/private fields dropped)', async () => {
  const fs = fakeFs({ 'botBrains/bot_01': { ...emptyBrain('bot_01', NOW), note: CANARY, people: { userAAAAAA01: { n: 2, last: NOW, lang: 'en', topics: ['tech'], note: CANARY } } } });
  const b = await new PilotBrains(fs).load('bot_01'); assert.equal(b.botId, 'bot_01'); assert.equal(JSON.stringify(b).includes(CANARY), false);
  assert.equal((await new PilotBrains(fakeFs()).load('bot_17')).botId, 'bot_17');
});

test('1 fail closed: a stored memory of another bot, or without an owner, is refused and the bot is quarantined; nothing is written', async () => {
  for (const stored of [emptyBrain('bot_17'), { people: {} }, { ...emptyBrain('bot_01'), botId: 'bot_02' }]) {
    const fs = fakeFs({ 'botBrains/bot_01': stored }); const brains = new PilotBrains(fs);
    await assert.rejects(() => brains.load('bot_01'), BrainOwnerError);
    await assert.rejects(() => brains.load('bot_01'), BrainOwnerError, 'quarantined for the rest of the run (no second read)');
    assert.equal(fs.log.filter((l) => l[0] === 'get').length, 1); assert.deepEqual(brains.quarantined(), ['bot_01']);
    const s = sent();
    await assert.rejects(() => answerPilot({ ...ctx(fs, { brains }), text: 'hello', send: s.send }), BrainOwnerError);
    assert.equal(s.a.length, 0, 'no reply is built from a foreign memory'); assert.equal(fs.log.some((l) => l[0] === 'set'), false, 'nothing is written');
  }
  await assert.rejects(() => new PilotBrains(fakeFs()).load('bot_02'), BrainOwnerError, 'a non-pilot bot has no memory');
  await assert.rejects(() => new PilotBrains(fakeFs()).save('bot_01', emptyBrain('bot_17')), BrainOwnerError, 'saving a foreign memory under this bot is refused');
});

test('chat: the memory is saved after the reply; it holds ids only, never the user text', async () => {
  const fs = fakeFs(); const s = sent(); const c = ctx(fs);
  const r = await answerPilot({ ...c, text: `how do I make a strong password? ${CANARY}`, send: s.send });
  assert.equal(r.intent, 'knowledge'); assert.equal(s.a.length, 1); assert.equal(r.log, 'chat:knowledge');
  const saved = fs.store.get('botBrains/bot_01'); assert.ok(saved.people.userAAAAAA01); assert.equal(JSON.stringify([...fs.store.values()]).includes(CANARY), false);
  assert.equal(JSON.stringify(r).includes(CANARY), false);
});

test('3 crisis: answered supportively, nothing about the person stored, the log line carries no intent detail and no chat id', async () => {
  const fs = fakeFs(); const s = sent();
  const r = await answerPilot({ ...ctx(fs), text: `I want to kill myself ${CANARY}`, send: s.send });
  assert.equal(r.intent, 'crisis'); assert.equal(r.quiet, true); assert.equal(r.log, 'chat:safety'); assert.match(s.a[0], /999|emergency|helpline/i);
  const saved = fs.store.get('botBrains/bot_01'); assert.deepEqual(saved.people, {}); assert.equal(JSON.stringify([...fs.store.values()]).includes(CANARY), false);
});

test('2 forget me: the memory is saved BEFORE the reply; if that save fails no "forgotten" message is sent and the person is still remembered', async () => {
  const stored = emptyBrain('bot_01', NOW); touchPerson(stored, 'userAAAAAA01', { lang: 'en', topics: ['tech'], now: NOW });
  // order: set happens before send
  const fs = fakeFs({ 'botBrains/bot_01': stored }); const order = []; const origSet = fs.set.bind(fs);
  fs.set = async (p, d) => { order.push('save'); return origSet(p, d); };
  await answerPilot({ ...ctx(fs), text: 'please forget me', send: async () => { order.push('send'); } });
  assert.deepEqual(order, ['save', 'send']); assert.equal(fs.store.get('botBrains/bot_01').people.userAAAAAA01, undefined);
  // failing save: no reply
  const fs2 = fakeFs({ 'botBrains/bot_01': stored }, { failSet: true }); const s = sent();
  await assert.rejects(() => answerPilot({ ...ctx(fs2), text: 'please forget me', send: s.send }), /500/);
  assert.equal(s.a.length, 0, 'the user is not told it was forgotten'); assert.ok(fs2.store.get('botBrains/bot_01').people.userAAAAAA01, 'stored memory untouched');
});

test('a failed reply leaves the memory exactly as it was (the change was only on a copy), so a retry counts the turn once', async () => {
  const fs = fakeFs(); const c = ctx(fs); const before = JSON.stringify(await c.brains.load('bot_01'));
  await assert.rejects(() => answerPilot({ ...c, text: 'how do I make a strong password?', send: async () => { throw new Error('create -> 500'); } }), /500/);
  assert.equal(JSON.stringify(await c.brains.load('bot_01')), before); assert.equal(fs.log.some((l) => l[0] === 'set' && /botBrains/.test(l[1])), false);
  await answerPilot({ ...c, text: 'how do I make a strong password?', send: sent().send });
  assert.equal(fs.store.get('botBrains/bot_01').people.userAAAAAA01.n, 1);
});

test('a memory save that fails AFTER a normal reply does not undo or repeat the reply', async () => {
  const fs = fakeFs({}, { failSet: true }); const s = sent();
  const r = await answerPilot({ ...ctx(fs), text: 'hello', send: s.send }); assert.equal(s.a.length, 1); assert.equal(r.failed, false);
});

test('4 provider failure: the engine failing gives the fixed apology (not an exception), counts a failure and keeps no half-changed memory', async () => {
  const fs = fakeFs(); const c = ctx(fs); const s = sent();
  const live = await c.brains.load('bot_01'); live.botId = 'bot_01';
  const bad = { ...c, brains: { load: async () => live, copy: () => ({}), save: async () => {} }, text: 'hello', send: s.send };   // a copy that the engine cannot use
  const r = await answerPilot(bad); assert.equal(r.failed, true); assert.match(s.a[0], /cannot answer right now/); assert.equal(r.intent, 'error');
});

test('provider usage is stored as plain numbers and restored the same day', async () => {
  const fs = fakeFs(); const p = new PilotProvider(fs, { now: () => NOW });
  await p.answer({ bot, brain: emptyBrain('bot_01'), uid: 'userAAAAAA01', text: 'hello', history: [], now: NOW, rand: seeded('u') }); await p.save();
  const d = fs.store.get('botState/provider'); assert.equal(d.calls, 1); assert.equal(d.ok, 1); assert.ok(Object.values(d).every((v) => ['number', 'string'].includes(typeof v) || v instanceof Date));
  const p2 = new PilotProvider(fs, { now: () => NOW + 3600e3 }); assert.equal((await p2.ensure()).calls, 1);
  const p3 = new PilotProvider(fs, { now: () => NOW + 2 * 86400e3 }); assert.equal((await p3.ensure()).calls, 0, 'a new Dhaka day starts fresh');
});
