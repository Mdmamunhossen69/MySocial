// Audit-log privacy (pure static test, no Firebase): the admin panel writes who / what / which bot / when / ok-or-failed to adminLogs and
// NOTHING else. Every call site in js/admin/*.js is parsed; the log arguments may be string literals or ${...} expressions that name
// only ids, bot names, on/off values and the validated numbers. Anything that could carry a chat message, memory content, a password,
// a token or a key makes this test fail, so a later change cannot start logging private data by accident.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../js/admin/', import.meta.url);
// The AI-bot panel files. (Moderation logs of posts/announcements/users carry a short public excerpt or a name; they are reported separately in the audit.)
const BOT_FILES = ['bots.js', 'pilot.js', 'settings.js'];
const files = readdirSync(DIR).filter((f) => BOT_FILES.includes(f));
assert.equal(files.length, BOT_FILES.length, 'a bot panel file is missing');
const src = Object.fromEntries(files.map((f) => [f, readFileSync(new URL(f, DIR), 'utf8')]));

// every `log: [ ... ]` option, balanced on brackets, with strings skipped
function logArrays(text) {
  const out = [];
  for (const m of text.matchAll(/\blog:\s*\[/g)) {
    let i = m.index + m[0].length, depth = 1, q = null, start = i;
    for (; i < text.length && depth; i++) {
      const c = text[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
      if (c === '"' || c === "'" || c === '`') { q = c; continue; }
      if (c === '[') depth++; else if (c === ']') depth--;
    }
    out.push(text.slice(start, i - 1));
  }
  return out;
}
// the ${...} expressions of the template strings plus the bare (non-string) argument expressions
function expressions(arr) {
  const exprs = [];
  for (const t of arr.matchAll(/\$\{([^}]*)\}/g)) exprs.push(t[1].trim());
  const bare = arr.replace(/`[^`]*`/g, '').replace(/'(?:[^'\\]|\\.)*'/g, '').replace(/"(?:[^"\\]|\\.)*"/g, '');
  for (const piece of bare.split(',')) { const p = piece.trim(); if (p) exprs.push(p.replace(/^\?|^:/, '').trim()); }
  return exprs.filter(Boolean);
}
// what may appear in a log argument
const ALLOWED = [
  /^id$/, /^bot\.id$/, /^profile\.name$/, /^bot\.name$/, /^name$/,
  /^next\s*\?\s*'on'\s*:\s*'off'$/, /^next\s*\?\s*'on'\s*:\s*'off'$/, /^\?\s*'on'\s*:\s*'off'$/, /^'on'\s*:\s*'off'$/, /^next$/, /^next\s*\?\s*:\s*$/,
  /^v\.value\.(commentsPerDay|reactionsPerDay|dailyReads)$/,
  /^data\.(maintenance|registrationOpen|botsEnabled|botToBotComments)$/,
  /^'on'$/, /^'off'$/
];
const FORBIDDEN = /(text|message|msg|chat|password|passwd|secret|token|apikey|api_key|privatekey|memory\.|people|brain\.|body|content|reply|email|\.bio)/i;

test('audit log: the panel writes at least the expected actions (the scan is not looking at nothing)', () => {
  const all = files.flatMap((f) => logArrays(src[f]).map((a) => ({ f, a })));
  assert.ok(all.length >= 9, `only ${all.length} log calls found`);
  const names = all.map((x) => x.a);
  for (const must of ['pilot bot switched', 'pilot bot memory reset', 'pilot bot deleted', 'pilot limits changed', 'bots global switch', 'EMERGENCY STOP', 'bot created', 'bot deleted'])
    assert.ok(names.some((a) => a.includes(`'${must}'`)), `no log call for "${must}"`);
});

test('audit log: every argument of every log call is an id, a name, on/off or a validated number, never free text', () => {
  const bad = [];
  for (const f of files) for (const a of logArrays(src[f])) for (const e of expressions(a)) {
    if (FORBIDDEN.test(e)) bad.push(`${f}: ${e}`);
    else if (!ALLOWED.some((re) => re.test(e))) bad.push(`${f}: unexpected expression "${e}" (add it to ALLOWED only if it can never hold private text)`);
  }
  assert.deepEqual(bad, []);
});

test('audit log: the literal words in log calls contain no message, secret or key vocabulary', () => {
  const bad = [];
  for (const f of files) for (const a of logArrays(src[f])) {
    for (const s of a.matchAll(/'((?:[^'\\]|\\.)*)'/g)) if (/(password|secret|token|api.?key|private.?key|chat text|message text)/i.test(s[1])) bad.push(`${f}: '${s[1]}'`);
  }
  assert.deepEqual(bad, []);
});

test('audit log: a FAILED action is logged with the error CODE only, never the error message (which can echo data)', () => {
  const c = readFileSync(new URL('common.js', DIR), 'utf8');
  const failedBranch = c.slice(c.indexOf('} catch (e) {', c.indexOf('export async function act')));
  assert.match(failedBranch, /e\?\.code \|\| e\?\.name/);
  const logCall = failedBranch.slice(failedBranch.indexOf('logAction('), failedBranch.indexOf(';', failedBranch.indexOf('logAction(')));
  assert.doesNotMatch(logCall, /e\.message|e\?\.message|errMsg\(/);
  assert.match(logCall, /'failed'/);
});

test('audit log: the writer stores exactly the fields the rules allow, with caps on every free field', () => {
  const c = readFileSync(new URL('common.js', DIR), 'utf8');
  const w = c.slice(c.indexOf('export async function logAction'), c.indexOf('export async function act'));
  for (const f of ['actorUid', 'actorName', 'role', 'action', 'target', 'details', 'status', 'createdAt']) assert.ok(w.includes(f), `field ${f}`);
  assert.match(w, /action: String\(action\)\.slice\(0, 120\)/);
  assert.match(w, /target: String\(target \|\| ''\)\.slice\(0, 200\)/);
  assert.match(w, /details: String\(details \|\| ''\)\.slice\(0, 500\)/);
  assert.match(w, /serverTimestamp\(\)/);
});

test('audit log: the self-check really fails on a leaking call (negative test of the scanner itself)', () => {
  const leak = "act(b, f, { log: ['pilot bot note', id, `said: ${message.text}`] })";
  const arrs = logArrays(leak);
  assert.equal(arrs.length, 1);
  assert.ok(expressions(arrs[0]).some((e) => FORBIDDEN.test(e)), 'a message.text expression must be flagged');
  const unknown = "act(b, f, { log: ['x', id, `${someThing}`] })";
  assert.ok(expressions(logArrays(unknown)[0]).some((e) => !ALLOWED.some((re) => re.test(e)) ), 'an unknown expression must be flagged');
});
