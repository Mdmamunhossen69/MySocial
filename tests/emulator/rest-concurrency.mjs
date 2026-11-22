// Checks, against the REAL Firebase Firestore Emulator, the exact REST behaviours the bot runner and the deletion job depend on:
//   * a write conditional on updateTime is accepted when the document is unchanged and REFUSED when it changed
//   * a write conditional on "does not exist" is refused when the document exists
//   * a create with a fixed document id answers 409 the second time
//   * the refusal is recognised by isConflict() (scripts/lib/firestore-rest.mjs)
// It uses the same REST client as the scripts. The emulator treats the bearer token "owner" as an admin (rules are not under test here;
// the permission matrix is tested by run.mjs). Only talks to the local emulator (demo-* project), never to a real Firebase project.
//
//   ./tests/emulator/node_modules/.bin/firebase emulators:exec --only firestore --project demo-mysocial "node tests/emulator/rest-concurrency.mjs"
import { createClient, isConflict, revOf } from '../../scripts/lib/firestore-rest.mjs';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
if (!HOST) { console.error('Run this through `firebase emulators:exec` so FIRESTORE_EMULATOR_HOST is set.'); process.exit(2); }
const fs = createClient({ projectId: 'demo-mysocial', fsUrl: `http://${HOST}`, getToken: async () => 'owner' });

let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`); if (!ok) failed++; };
const status = (e) => { const m = /->\s*(\d{3})\s*(.{0,120})/.exec(String(e && e.message)); return m ? `${m[1]} ${m[2].replace(/\s+/g, ' ')}` : String(e && e.message).slice(0, 120); };
const attempt = async (fn) => { try { return { ok: true, value: await fn() }; } catch (e) { return { ok: false, error: e }; } };

const path = `rc_${Date.now()}/doc`;
await fs.set(path, { n: 1 });
const d1 = await fs.get(path); const v1 = revOf(d1);
check('a read document carries its version (updateTime)', typeof v1 === 'string' && v1.length > 10, v1);
check('the version is not a field of the decoded document', !('updateTime' in d1));

const ok1 = await attempt(() => fs.set(path, { n: 2 }, { ifUpdateTime: v1 }));
check('conditional write with the current version is accepted', ok1.ok, ok1.ok ? '' : status(ok1.error));
const v2 = ok1.ok ? ok1.value.updateTime : null;
check('the answer of a write carries the NEW version', !!v2 && v2 !== v1, `${v1} -> ${v2}`);

const stale = await attempt(() => fs.set(path, { n: 3 }, { ifUpdateTime: v1 }));
check('conditional write with a STALE version is refused', !stale.ok, stale.ok ? 'it was accepted!' : status(stale.error));
check('the refusal is recognised by isConflict()', !stale.ok && isConflict(stale.error), stale.ok ? '' : status(stale.error));
check('the stale write changed nothing', (await fs.get(path)).n === 2);

const exists = await attempt(() => fs.set(path, { n: 4 }, { ifAbsent: true }));
check('"only if absent" is refused when the document exists', !exists.ok && isConflict(exists.error), exists.ok ? 'it was accepted!' : status(exists.error));
check('...and changed nothing', (await fs.get(path)).n === 2);

const fresh = await attempt(() => fs.set(`${path}_new`, { n: 1 }, { ifAbsent: true }));
check('"only if absent" creates a new document', fresh.ok, fresh.ok ? '' : status(fresh.error));

const gone = await attempt(() => fs.set(`${path}_none`, { n: 1 }, { ifUpdateTime: v1 }));
check('a version condition never creates a missing document', !gone.ok && isConflict(gone.error), gone.ok ? 'it was created!' : status(gone.error));

const col = `rc_dup_${Date.now()}`;
await fs.create(col, { a: 1 }, 'ai_bot_01');
const dup = await attempt(() => fs.create(col, { a: 2 }, 'ai_bot_01'));
check('creating the same fixed id twice answers 409 (what the runner treats as "already done")', !dup.ok && /->\s*409\b/.test(String(dup.error.message)), dup.ok ? 'second create accepted!' : status(dup.error));
check('...and the first document is unchanged', (await fs.get(`${col}/ai_bot_01`)).a === 1);

const again = await attempt(() => fs.set(path, { n: 5 }, { ifUpdateTime: v2 }));
check('a write with the version that the last accepted write returned is accepted (the runner can save several times in one run)', again.ok, again.ok ? '' : status(again.error));
const ordinary = await attempt(() => fs.get(`${col}/missing`));
check('reading a missing document is an ordinary null, not a conflict', ordinary.ok && ordinary.value === null);

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed on the real Firestore emulator');
process.exit(failed ? 1 : 0);
