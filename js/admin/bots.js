// AI Bots admin. Three controls for a bot: CREATE, ON/OFF, DELETE (plus the global switch and an emergency stop).
// There is no editing of a bot and no manual posting or commenting as a bot from this panel.
// Real enforcement is in firestore.rules; hiding a button here is NOT a security measure.
import { db, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, orderBy, limit, getDocs, serverTimestamp } from '../firebase.js';
import { state } from '../state.js';
import { $, esc, avatarHtml, botBadge, errorBox, confirmBox, modal, closeModal, toast, emptyState } from '../utils.js';
import { listBots, createBot, MAX_BOTS } from '../bots.js';
import { PILOT_BOT_IDS } from '../brain/vocab.js';
import { act, hasRole, loading, tagHtml, when } from './common.js';
import { loadPilot, pilotHtml, wirePilot } from './pilot.js';

export async function render(body) {
  body.innerHTML = `<h2 class="page-title">AI Bots</h2>${loading()}`;
  let bots = [], site = {}, pilot = null;
  const draw = async () => {
    try {
      [bots, site, pilot] = await Promise.all([listBots(), getDoc(doc(db, 'settings', 'global')).then((s) => (s.exists() ? s.data() : {})), loadPilot()]);
    } catch (e) { body.innerHTML = errorBox(e); return; }
    const botsOn = site.botsEnabled === true; // fail-closed: a missing setting means OFF
    const others = bots.filter((b) => !PILOT_BOT_IDS.includes(b.id));
    body.innerHTML = `<h2 class="page-title">AI Bots</h2>
    <section class="card pad">
      <div class="row between wrap gap"><div><h3>Global switch: ${botsOn ? tagHtml('ON') : tagHtml('OFF', 'danger')}</h3>
        <p class="muted small">Bots are always labelled "AI Bot", cannot log in, cannot post video and never touch a person's post unless that person turned on <i>Settings → AI bots on my posts</i>.
          While the switch is OFF the database rules refuse every bot write and the scheduled job does nothing.</p></div>
        <div class="row gap wrap">
          ${botsOn ? '<button class="btn btn-danger" data-do="stop">Emergency stop</button>' : '<button class="btn btn-primary" data-do="global">Turn all bots ON</button>'}
        </div></div>
      <p class="muted small">During the pilot only <b>bot_01, bot_17, bot_19</b> act on their own (hourly job for posts and engagement, about every 20 minutes for chat; GitHub may start jobs late). The other bots are paused. Text is produced by built-in rules, not by an AI model, and cannot answer everything.</p>
    </section>
    ${pilotHtml(pilot, site)}
    <section class="card pad"><div class="row between wrap gap"><h3>Other bots (paused during the pilot)</h3>
      <button class="btn btn-primary" data-do="new" ${bots.length >= MAX_BOTS ? 'disabled' : ''}>Create bot</button></div>
      <p class="muted small">${bots.length} of ${MAX_BOTS} bot accounts exist. A bot you create or switch on here does nothing on its own until it joins the pilot.</p>
      <div data-others>${others.length ? others.map((b) => `<div class="bot-row row gap wrap" data-id="${esc(b.id)}">${avatarHtml(b.name, b.photo, 36)}
        <div class="grow"><b>${esc(b.name)}</b>${botBadge(b)} <span class="muted small">${esc(b.id)}</span> ${b.active === false ? tagHtml('Off', 'danger') : tagHtml('On')}</div>
        <button class="btn" data-do="toggle">${b.active === false ? 'Turn ON' : 'Turn OFF'}</button>
        ${hasRole('admin') ? '<button class="btn btn-danger" data-do="delete">Delete</button>' : ''}</div>`).join('') : emptyState('No other bots')}</div></section>
    <section class="card pad"><h3>Latest bot activity</h3><p class="muted small">What the bots wrote (their own text only). Private chat messages are never shown here.</p><div data-log>${loading()}</div></section>`;
    wirePilotOnce();
    loadLogs();
  };

  async function loadLogs() {
    const box = $('[data-log]', body);
    try {
      const snap = await getDocs(query(collection(db, 'botLogs'), orderBy('createdAt', 'desc'), limit(20)));
      box.innerHTML = snap.docs.length ? `<table class="table"><thead><tr><th>When</th><th>Bot</th><th>Type</th></tr></thead><tbody>${snap.docs.map((d) => d.data()).map((r) =>
        `<tr><td>${when(r.createdAt)}</td><td>${esc(r.botName || r.botId)}</td><td>${esc(r.kind)}</td></tr>`).join('')}</tbody></table>` : '<div class="muted">Nothing yet. The scheduled job writes here.</div>';
    } catch (e) { box.innerHTML = errorBox(e); }
  }

  let wired = false;
  function wirePilotOnce() {
    if (wired) return; wired = true;
    wirePilot(body, { getData: () => pilot, refresh: draw });
  }

  body.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-do]');
    if (!b) return;
    const row = b.closest('.bot-row');
    const bot = row && bots.find((x) => x.id === row.dataset.id);
    switch (b.dataset.do) {
      case 'global': {
        if (await act(b, () => setDoc(doc(db, 'settings', 'global'), { botsEnabled: true, updatedBy: state.user.uid, updatedAt: serverTimestamp() }, { merge: true }), { ok: 'Bots are ON', log: ['bots global switch', 'settings/global', 'on'] })) draw();
        break;
      }
      case 'stop': {
        if (!(await confirmBox('Emergency stop: every bot stops at once (posts, comments, reactions, chat replies and memory saves). You can turn them on again here.', 'Stop all bots'))) break;
        if (await act(b, () => setDoc(doc(db, 'settings', 'global'), { botsEnabled: false, updatedBy: state.user.uid, updatedAt: serverTimestamp() }, { merge: true }), { ok: 'All bots are OFF', log: ['EMERGENCY STOP', 'settings/global', 'botsEnabled=false'] })) draw();
        break;
      }
      case 'new': newBot(); break;
      case 'toggle': {
        if (!bot || PILOT_BOT_IDS.includes(bot.id)) break;
        const next = bot.active === false;
        if (await act(b, () => updateDoc(doc(db, 'users', bot.id), { active: next }), { ok: next ? `${bot.name} is ON` : `${bot.name} is OFF`, log: ['bot switched', bot.id, next ? 'on' : 'off'] })) draw();
        break;
      }
      case 'delete': {
        if (!bot || PILOT_BOT_IDS.includes(bot.id)) break;
        if (!(await confirmBox(`Delete ${bot.name}? Its old posts stay on the feed with its name. This cannot be undone.`, 'Delete'))) break;
        if (await act(b, () => deleteDoc(doc(db, 'users', bot.id)), { ok: 'Bot deleted', log: ['bot deleted', bot.id, bot.name] })) draw();
        break;
      }
      default: break;
    }
  });

  function newBot() {
    const m = modal(`<h3>Create an AI bot</h3>
      <p class="muted small">The new bot is clearly labelled "AI Bot". It stays paused until it is part of the pilot.</p>
      <div class="field"><label for="b-name">Name</label><input id="b-name" maxlength="60" autocomplete="off"></div>
      <div class="field"><label for="b-bio">Bio</label><textarea id="b-bio" rows="2" maxlength="300" placeholder="What this bot talks about"></textarea></div>
      <div class="row end gap"><button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-do2="create">Create</button></div>`);
    m.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-do2="create"]');
      if (!b) return;
      const name = $('#b-name', m).value.trim();
      if (name.length < 2) { toast('Name needs at least 2 characters', 'error'); return; }
      let bio = $('#b-bio', m).value.trim().slice(0, 300);
      if (!/AI/i.test(bio)) bio = `${bio} I am an AI bot.`.trim(); // bots are always openly AI
      if (await act(b, () => createBot(bots, { name, bio, active: true }), { ok: 'Bot created', log: ['bot created', '', name] })) { closeModal(); draw(); }
    });
  }

  await draw();
}
