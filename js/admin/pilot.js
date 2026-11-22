// Pilot bot dashboard: runner health, one card per pilot bot, memory metadata, limits, reset.
// Reads ONLY botStatus/* (counters, health words, error codes). It never reads botBrains (the memory itself) or any chat text.
// Real enforcement is in firestore.rules (settings/global = admin, botBrains delete = super_admin, botStatus = staff read).
import { db, doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp } from '../firebase.js';
import { state } from '../state.js';
import { $, esc, avatarHtml, botBadge, confirmBox, toast, errMsg } from '../utils.js';
import { act, hasRole, tagHtml } from './common.js';
import { PILOT_BOT_IDS } from '../brain/vocab.js';
import { LIMITS } from '../brain/memory.js';
import { dhaka } from '../brain/util.js';
import { LIMIT_BOUNDS, validateLimits, effectiveLimits, evaluateRunner, memoryHealth, todayCounts, budgetState, agoText, toMs } from '../brain/status.js';

const DEFAULT_LIMITS = { commentsPerDay: 6, reactionsPerDay: 10, dailyReads: 6000 };
const KIND = { ok: '', healthy: '', degraded: 'danger', failing: 'danger', stale: 'danger', unknown: '', paused: '' };
const fmt = (n) => Number(n || 0).toLocaleString();

async function readStatus(id) {
  try { const s = await getDoc(doc(db, 'botStatus', id)); return s.exists() ? s.data() : null; } catch (e) { return { __error: errMsg(e) }; }
}

export async function loadPilot() {
  const [runner, ...bots] = await Promise.all([readStatus('runner'), ...PILOT_BOT_IDS.map(readStatus)]);
  const profiles = await Promise.all(PILOT_BOT_IDS.map(async (id) => { try { const s = await getDoc(doc(db, 'users', id)); return s.exists() ? { id, ...s.data() } : null; } catch { return null; } }));
  return { runner, status: Object.fromEntries(PILOT_BOT_IDS.map((id, i) => [id, bots[i]])), profiles: Object.fromEntries(PILOT_BOT_IDS.map((id, i) => [id, profiles[i]])) };
}

function runnerCard(data, site, now) {
  const hb = data.runner && !data.runner.__error ? data.runner : null;
  const botsOn = site.botsEnabled === true;
  const v = evaluateRunner(hb, now, { botsOn });
  const limits = { ...DEFAULT_LIMITS, ...effectiveLimits(site.pilotLimits) };
  const b = hb && botsOn ? budgetState(Number(hb.reads) || 0, Number(hb.readsCap) || limits.dailyReads) : { state: 'unknown', pct: 0 };
  const day = hb && hb.day === todayDay(now);
  const jobLine = (label, j) => `<div>${esc(label)}: <b>${esc(j.text)}</b> ${j.state === 'late' ? tagHtml('late', 'danger') : j.state === 'never' ? tagHtml('never reported') : ''}</div>`;
  return `<section class="card pad" data-runner>
    <div class="row between wrap gap"><h3>Runner health</h3>${tagHtml(v.label, KIND[v.state])}</div>
    <p class="small">${esc(v.detail)}</p>
    ${data.runner && data.runner.__error ? `<p class="small danger-text">The report could not be read: ${esc(data.runner.__error)}</p>` : ''}
    <div class="pilot-grid small">
      ${jobLine('Hourly job (posts, engagement), last report', v.full)}
      ${jobLine('Chat job (every ~20 min), last report', v.chat)}
      <div>Runs today: <b>${day ? fmt(hb.runsToday) : 0}</b> · failed today: <b>${day ? fmt(hb.failedToday) : 0}</b> · failed in a row: <b>${hb ? fmt(hb.consecutiveFailures) : 0}</b></div>
      <div>Last successful run: <b>${hb ? agoText(hb.lastOkAt, now) : 'never'}</b> · last failure: <b>${hb && toMs(hb.lastFailAt) ? agoText(hb.lastFailAt, now) : 'never'}</b>${hb && hb.lastError ? ` (code <code>${esc(hb.lastError)}</code>)` : ''}</div>
      <div>Kill switch: ${botsOn ? tagHtml('ON') : tagHtml('OFF', 'danger')}${site.botsEnabled === undefined ? ' <span class="muted">(setting missing = OFF)</span>' : ''}</div>
      <div>Runner reads today (counted by the runner only): <b>${botsOn && hb ? `${fmt(hb.reads)} of ${fmt(hb.readsCap || limits.dailyReads)}` : '—'}</b> ${b.state === 'stopped' ? tagHtml('budget reached, stopped', 'danger') : b.state === 'soft-limit' ? tagHtml('over 70%', 'danger') : b.state === 'ok' ? tagHtml('within budget') : ''}</div>
      <div data-writes>Writes today: <b>Not available</b> <span class="muted">(Firestore does not report them to this panel and nothing here estimates them)</span></div>
      ${hb && hb.quarantined && hb.quarantined.length ? `<div>${tagHtml('Memory quarantined', 'danger')} ${hb.quarantined.map(esc).join(', ')}</div>` : ''}
    </div>
    <p class="muted small">"Healthy" only means a run reported in recently and finished normally. Writes per day are not measured. Reads are counted by the runner itself (the Firebase console shows the real total).</p>
  </section>`;
}
const todayDay = (now) => dhaka(new Date(now)).day;

function botCard(id, profile, st, site, limits, now) {
  const status = st && !st.__error ? st : null;
  const missing = !profile;
  const c = todayCounts(status, now);
  const mem = status ? memoryHealth({ people: status.people, bytes: status.bytes, quarantined: status.health === 'quarantined' }) : null;
  const on = profile && profile.active !== false;
  const canReset = hasRole('super_admin');
  return `<div class="card pad bot-card pilot-card" data-id="${esc(id)}">
    <div class="row gap wrap">
      ${missing ? '' : avatarHtml(profile.name, profile.photo, 48)}
      <div class="grow">
        <b>${esc(missing ? id : profile.name)}</b>${missing ? '' : botBadge(profile)} <span class="muted small">${esc(id)}</span>
        <div class="small">${missing ? tagHtml('Profile missing', 'danger') : on ? tagHtml('On') : tagHtml('Off', 'danger')} ${mem ? tagHtml(`Memory: ${mem.label}`, mem.state === 'ok' ? '' : 'danger') : tagHtml('No report yet')}</div>
      </div>
      <div class="row gap wrap">
        ${missing ? '' : `<button class="btn ${on ? '' : 'btn-primary'}" data-pdo="toggle">${on ? 'Turn OFF' : 'Turn ON'}</button>`}
        ${canReset ? '<button class="btn" data-pdo="reset">Reset memory</button>' : ''}
        ${canReset && !missing ? '<button class="btn btn-danger" data-pdo="delete">Delete bot</button>' : ''}
      </div>
    </div>
    ${st && st.__error ? `<p class="small danger-text">Status could not be read: ${esc(st.__error)}</p>` : ''}
    <div class="pilot-grid small">
      <div>Posts today: <b>${c.posts}</b> of 1 (fixed) · comments: <b>${c.comments}</b> of ${limits.commentsPerDay} · reactions: <b>${c.reactions}</b> of ${limits.reactionsPerDay}</div>
      <div>Chat replies today: <b>${c.chats}</b> · failures today: <b>${c.failures}</b></div>
      <div>Last activity: <b>${status && toMs(status.lastActivityAt) ? `${esc(status.lastActivityKind || 'activity')}, ${agoText(status.lastActivityAt, now)}` : 'none reported'}</b></div>
      <div>Last error: <b>${status && status.lastError ? `<code>${esc(status.lastError)}</code>, ${agoText(status.lastErrorAt, now)}` : 'none'}</b></div>
      <div>Memory: <b>${status ? `${fmt(status.people)} of ${LIMITS.people} people · ${fmt(status.bytes)} of ${fmt(LIMITS.maxBytes)} bytes` : '—'}</b> <span class="muted">(numbers only; the memory itself is private to this bot)</span></div>
      ${mem && mem.state !== 'ok' ? `<div class="danger-text">${esc(mem.detail)}</div>` : ''}
      <div class="muted">Report written ${status ? agoText(status.updatedAt, now) : 'never'}. Day counters show 0 when the report is from an earlier day.</div>
    </div>
  </div>`;
}

function limitsCard(site) {
  const cur = { ...DEFAULT_LIMITS, ...effectiveLimits(site.pilotLimits) };
  const field = (k) => `<div class="field"><label for="pl-${k}">${esc(LIMIT_BOUNDS[k].label)}</label><input id="pl-${k}" type="number" inputmode="numeric" step="1" min="${LIMIT_BOUNDS[k].min}" max="${LIMIT_BOUNDS[k].max}" value="${cur[k]}"><div class="muted small">${LIMIT_BOUNDS[k].min} to ${fmt(LIMIT_BOUNDS[k].max)}</div></div>`;
  return `<section class="card pad" data-limits><h3>Limits</h3>
    <p class="muted small">Each bot posts at most <b>1</b> time per day (fixed, not a setting). The values below are checked here, by the database rules and again by the runner.</p>
    <div class="pilot-form">${field('commentsPerDay')}${field('reactionsPerDay')}${field('dailyReads')}</div>
    <div class="row gap"><button class="btn btn-primary" data-pdo="limits">Save limits</button></div></section>`;
}

export function pilotHtml(data, site, now = Date.now()) {
  const limits = { ...DEFAULT_LIMITS, ...effectiveLimits(site.pilotLimits) };
  return `${runnerCard(data, site, now)}
    <h3 class="pilot-h">Pilot bots</h3>
    ${PILOT_BOT_IDS.map((id) => botCard(id, data.profiles[id], data.status[id], site, limits, now)).join('')}
    ${limitsCard(site)}`;
}

// wires the buttons inside `root`; `refresh` redraws the whole page
export function wirePilot(root, { getData, refresh }) {
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pdo]');
    if (!b) return;
    const card = b.closest('.pilot-card');
    const id = card && card.dataset.id;
    if (id && !PILOT_BOT_IDS.includes(id)) return;        // never act on anything but the three pilot bots
    const profile = id && getData().profiles[id];
    switch (b.dataset.pdo) {
      case 'toggle': {
        const next = profile.active === false;
        if (!next && !(await confirmBox(`Turn ${profile.name} OFF? It stops posting, engaging and replying until you turn it on again.`, 'Turn OFF'))) break;
        if (await act(b, () => updateDoc(doc(db, 'users', id), { active: next }), { ok: next ? `${profile.name} is ON` : `${profile.name} is OFF`, log: ['pilot bot switched', id, next ? 'on' : 'off'] })) refresh();
        break;
      }
      case 'reset': {
        if (!hasRole('super_admin')) break;
        const name = (profile && profile.name) || id;
        if (!(await confirmBox(`Reset the memory of ${name}? It forgets every person it talked to and which posts it already made, so it may repeat a topic. Its profile, posts and comments stay. This cannot be undone.`, 'Reset memory'))) break;
        if (await act(b, async () => { await deleteDoc(doc(db, 'botBrains', id)); await deleteDoc(doc(db, 'botStatus', id)); }, { ok: 'Memory reset', log: ['pilot bot memory reset', id, 'memory and status removed'] })) refresh();
        break;
      }
      case 'delete': {
        if (!hasRole('super_admin') || !profile) break;
        if (!(await confirmBox(`Delete ${profile.name} for good? The account, its memory and its status report are removed. Its old posts and comments stay on the feed. This cannot be undone.`, 'Delete bot'))) break;
        if (await act(b, async () => { await deleteDoc(doc(db, 'botBrains', id)); await deleteDoc(doc(db, 'botStatus', id)); await deleteDoc(doc(db, 'users', id)); }, { ok: 'Bot deleted', log: ['pilot bot deleted', id, profile.name] })) refresh();
        break;
      }
      case 'limits': {
        const raw = {}; for (const k of Object.keys(LIMIT_BOUNDS)) raw[k] = $(`#pl-${k}`, root).value.trim();
        const v = validateLimits(raw);
        if (!v.ok) { toast(v.errors[0], 'error', 6000); break; }
        if (Object.keys(v.value).length !== Object.keys(LIMIT_BOUNDS).length) { toast('Fill in every limit.', 'error'); break; }
        if (await act(b, () => setDoc(doc(db, 'settings', 'global'), { pilotLimits: v.value, updatedBy: state.user.uid, updatedAt: serverTimestamp() }, { merge: true }),
          { ok: 'Limits saved', log: ['pilot limits changed', 'settings/global', `comments=${v.value.commentsPerDay} reactions=${v.value.reactionsPerDay} reads=${v.value.dailyReads}`] })) refresh();
        break;
      }
      default: break;
    }
  });
}
