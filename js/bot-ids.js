// Bot id allocation (pure: no Firebase, no DOM, so it is unit-tested in Node).
// The three pilot ids are RESERVED: the runner and the rules bind a pilot id to its own brain, personality and status. If an admin
// deleted a pilot bot and "Create bot" handed its id to a new bot, that bot would silently run as another bot's brain.
import { PILOT_BOT_IDS } from './brain/vocab.js';

export const MAX_BOTS = 30; // rules allow bot_01 .. bot_30
export const botIdOf = (n) => `bot_${String(n).padStart(2, '0')}`;

export function nextBotId(existing) {
  const used = new Set(existing.map((b) => b.id));
  for (let n = 1; n <= MAX_BOTS; n++) { const id = botIdOf(n); if (!used.has(id) && !PILOT_BOT_IDS.includes(id)) return id; }
  return null;
}
