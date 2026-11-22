// Static checks of the GitHub Actions workflows and of the browser code: schedules, permissions, concurrency, secrets.
// THIS IS: a text check of the files in the repository. IT IS NOT: proof that GitHub runs the schedules (GitHub may delay or
// pause them; the Admin panel's runner health comes from heartbeats the runner really wrote, see tests/status.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const WF = '.github/workflows';
const wf = Object.fromEntries(readdirSync(WF).filter((f) => f.endsWith('.yml')).map((f) => [f, readFileSync(join(WF, f), 'utf8')]));
const noComments = (t) => t.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
const code = Object.fromEntries(Object.entries(wf).map(([k, v]) => [k, noComments(v)]));

test('every workflow is read-only: contents: read and no write permission anywhere', () => {
  for (const [f, t] of Object.entries(code)) {
    assert.match(t, /permissions:\s*\n\s+contents: read/, `${f}: needs the read-only permission block`);
    assert.ok(!/:\s*write\b/.test(t), `${f}: no write permission`);
  }
});
test('no workflow uses pull_request_target, continue-on-error, or an inline secret value', () => {
  for (const [f, t] of Object.entries(code)) {
    assert.ok(!/pull_request_target/.test(t), `${f}: pull_request_target`);
    assert.ok(!/continue-on-error/.test(t), `${f}: continue-on-error would hide failures`);
    for (const m of t.matchAll(/(PASSWORD|PASSPHRASE|SERVICE_ACCOUNT|EMAIL)\s*:\s*(.+)/g)) assert.match(m[2].trim(), /^\$\{\{ secrets\.[A-Z_]+ \}\}$/, `${f}: ${m[1]} must come from a secret`);
  }
});
test('secrets: the bot jobs use only the runner account (a normal user), never the service-account key; the key only in deletion and backup', () => {
  for (const f of ['bot-runner.yml', 'bot-chat.yml']) {
    assert.ok(!/FIREBASE_SERVICE_ACCOUNT|BACKUP_PASSPHRASE/.test(code[f]), `${f}: the bot jobs must not see the admin key`);
    assert.ok(/secrets\.BOT_RUNNER_EMAIL/.test(code[f]) && /secrets\.BOT_RUNNER_PASSWORD/.test(code[f]), `${f}: runner secrets`);
  }
  for (const f of ['maintenance.yml', 'backup.yml']) assert.ok(/secrets\.FIREBASE_SERVICE_ACCOUNT/.test(code[f]) && !/BOT_RUNNER/.test(code[f]), `${f}`);
});
test('schedules: the hourly pilot job and the 20-minute chat job', () => {
  assert.match(code['bot-runner.yml'], /cron: '17 \* \* \* \*'/);
  assert.match(code['bot-chat.yml'], /cron: '\*\/20 \* \* \* \*'/);
  assert.match(code['bot-chat.yml'], /BOT_POSTS: '0'/); assert.match(code['bot-chat.yml'], /BOT_COMMENTS: '0'/, 'the chat job never posts or engages');
});
test('pilot only: no workflow switches the other 20 bots on (BOT_PILOT_ONLY is never set)', () => {
  for (const [f, t] of Object.entries(code)) assert.ok(!/BOT_PILOT_ONLY/.test(t), `${f}`);
});
test('concurrency: the bot jobs AND the account-deletion job share ONE group and never cancel a running job', () => {
  for (const f of ['bot-runner.yml', 'bot-chat.yml', 'maintenance.yml']) {
    assert.match(code[f], /concurrency:\s*\n\s+group: bot-runner\s*\n\s+cancel-in-progress: false/, `${f}: the memory (botBrains) is read-modify-written by both jobs`);
  }
});
test('every job has a timeout so a hung run cannot burn the free Actions minutes', () => {
  for (const [f, t] of Object.entries(code)) if (/^jobs:/m.test(t)) assert.match(t, /timeout-minutes: \d+/, f);
  for (const f of ['bot-runner.yml', 'bot-chat.yml']) assert.ok(Number(/timeout-minutes: (\d+)/.exec(code[f])[1]) <= 5, f);
});

// ---------------------------------------------------------------- nothing secret in the code that is served to browsers
function walk(dir) { return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; }); }
test('browser code (js/, index.html, css/) holds no private key, service-account, runner password or AI-provider key', () => {
  const files = [...walk('js'), 'index.html', ...walk('css')];
  // key MATERIAL, not the names of secrets (help texts may name BACKUP_PASSPHRASE)
  const bad = /BEGIN (RSA |EC )?PRIVATE KEY|private_key|"type"\s*:\s*"service_account"|(BOT_RUNNER_PASSWORD|BACKUP_PASSPHRASE)\s*[:=]\s*['"][^'"]+['"]|sk-[A-Za-z0-9]{20,}/;
  const hits = files.filter((f) => bad.test(readFileSync(f, 'utf8')) && !/firebase-config\.js$/.test(f));
  assert.deepEqual(hits, []);
  // the Firebase web config (apiKey) is public by design and may be in js/firebase-config.js only
  const others = files.filter((f) => /AIza[0-9A-Za-z_-]{35}/.test(readFileSync(f, 'utf8')));
  assert.ok(others.every((f) => /firebase-config\.js$/.test(f)), `web API key outside firebase-config.js: ${others}`);
});
test('the paid-AI rule: no AI-provider SDK or endpoint is referenced anywhere in js/ or scripts/', () => {
  const files = [...walk('js'), ...walk('scripts')];
  const bad = /api\.openai\.com|generativelanguage\.googleapis\.com|api\.anthropic\.com|openai|@anthropic-ai|@google\/generative-ai/i;
  assert.deepEqual(files.filter((f) => bad.test(readFileSync(f, 'utf8'))), []);
});
