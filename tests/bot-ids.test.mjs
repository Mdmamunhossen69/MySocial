// PURE UNIT TEST of js/bot-ids.js: which id "Create bot" hands to a new bot.
// Audit finding (B2/B3): after a pilot bot was deleted, "Create bot" used the lowest free id, i.e. the pilot's id. The runner binds an id to a
// brain and a personality, so a differently named bot would have run as TechTip Nova / Sky Watcher / Trivia Titan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextBotId, botIdOf, MAX_BOTS } from '../js/bot-ids.js';
import { PILOT_BOT_IDS } from '../js/brain/vocab.js';

const ids = (...n) => n.map((x) => ({ id: botIdOf(x) }));

test('first free id is used, in order', () => {
  assert.equal(nextBotId(ids(1, 2, 3, 17, 19)), 'bot_04');
  assert.equal(nextBotId(ids(1, 2, 4, 17, 19)), 'bot_03', 'a hole is filled');
});
test('a pilot id is NEVER handed out, even when that pilot bot was deleted (all three, one at a time)', () => {
  for (const pid of PILOT_BOT_IDS) {
    const withoutIt = Array.from({ length: MAX_BOTS }, (_, i) => i + 1).filter((n) => botIdOf(n) !== pid).slice(0, 5).map((n) => ({ id: botIdOf(n) }));
    const got = nextBotId(withoutIt.filter((b) => b.id !== pid));
    assert.ok(!PILOT_BOT_IDS.includes(got), `${pid} was handed out as ${got}`);
  }
  assert.equal(nextBotId([]), 'bot_02', 'bot_01 is a pilot id, so an empty site starts at bot_02');
  assert.equal(nextBotId(ids(2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16)), 'bot_18', 'bot_17 skipped');
});
test('when every non-pilot slot is used the answer is null (never a pilot id)', () => {
  const all = Array.from({ length: MAX_BOTS }, (_, i) => i + 1).filter((n) => !PILOT_BOT_IDS.includes(botIdOf(n)));
  assert.equal(nextBotId(all.map((n) => ({ id: botIdOf(n) }))), null);
});
test('ids look like the rules expect: bot_NN, 01..30', () => {
  assert.equal(botIdOf(1), 'bot_01'); assert.equal(botIdOf(30), 'bot_30'); assert.match(nextBotId([]), /^bot_[0-9][0-9]$/);
});
