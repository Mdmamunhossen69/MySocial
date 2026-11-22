#!/usr/bin/env python3
"""Browser smoke test of the admin panel and the user-facing admin features.

Runs the real site files in headless Chromium against a FAKE in-page Firebase (the gstatic SDK files are replaced by
a small stateful stub). It proves the UI renders without JavaScript errors and that buttons issue the expected
writes. It does NOT prove Firestore security rules or real Firebase behaviour.
Usage: python3 tests/admin-smoke.py [repo_dir]   (needs playwright + chromium)
"""
import asyncio, functools, http.server, json, sys, threading, os
from playwright.async_api import async_playwright

REPO = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '.')
FAKE_CFG = "export const firebaseConfig={apiKey:'x',authDomain:'x',projectId:'demo',storageBucket:'',messagingSenderId:'1',appId:'1:1:web:1'};export const appCheckSiteKey='';export const cloudinary={cloudName:'',uploadPreset:''};"

STUB = r"""
const DB = window.__DB; const LOG = (window.__log = window.__log || []);
const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms), seconds: Math.floor(ms / 1000) });
const NOW = Date.now();
const mk = (kind, path, extra = {}) => ({ kind, path, ...extra });
const parent = (p) => p.split('/').slice(0, -1).join('/');
const val = (o, f) => f.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
const num = (v) => (v && v.toMillis ? v.toMillis() : v);
const matches = (d, w) => { const a = num(val(d, w.f)), b = num(w.v);
  switch (w.op) { case '==': return a === b; case '!=': return a !== b; case '>=': return a >= b; case '<=': return a <= b; case '<': return a < b; case '>': return a > b;
    case 'array-contains': return Array.isArray(a) && a.includes(b); case 'in': return w.v.includes(a); default: return true; } };
const rows = (q) => Object.entries(DB).filter(([p]) => parent(p) === q.path).map(([p, d]) => ({ id: p.split('/').pop(), path: p, d }))
  .filter((r) => (q.wheres || []).every((w) => matches(r.d, w)));
const snapOf = (items) => ({ docs: items.map((i) => ({ id: i.id, data: () => i.d, ref: { path: i.path } })), size: items.length, empty: !items.length });
const apply = (cur, data) => { const o = { ...(cur || {}) }; for (const [k, v] of Object.entries(data)) {
  const x = v && v.__inc !== undefined ? (val(o, k) || 0) + v.__inc : v;
  if (k.includes('.')) { const ks = k.split('.'); let c = o; ks.slice(0, -1).forEach((s) => { c[s] = { ...(c[s] || {}) }; c = c[s]; }); c[ks.at(-1)] = x; } else o[k] = x; } return o; };
const changed = (path) => (window.__subs || []).forEach((f) => f(path));
export const initializeApp = () => ({}); export const getAuth = () => ({}); export const getFirestore = () => ({});
export const onAuthStateChanged = (a, cb) => { setTimeout(() => cb(window.__USER || null), 0); return () => {}; };
export const collection = (db, ...p) => mk('col', p.join('/'));
export const doc = (db, ...p) => (db && db.kind === 'col') ? mk('doc', db.path + '/' + (p[0] || ('auto' + Math.random().toString(36).slice(2, 8)))) : mk('doc', p.join('/'));
export const getDoc = async (r) => { const d = DB[r.path]; return { id: r.path.split('/').pop(), exists: () => !!d, data: () => d }; };
export const getDocs = async (q) => snapOf(rows(q));
export const onSnapshot = (q, cb) => { const run = () => { if (q.kind === 'doc') { const d = DB[q.path]; cb({ exists: () => !!d, data: () => d, id: q.path.split('/').pop() }); } else cb(snapOf(rows(q))); };
  setTimeout(run, 0); window.__subs = (window.__subs || []).concat([() => run()]); return () => {}; };
export const query = (c, ...rest) => ({ kind: 'query', path: c.path, wheres: [...(c.wheres || []), ...rest.filter((r) => r && r.f)] });
export const where = (f, op, v) => ({ f, op, v }); export const orderBy = () => ({}); export const limit = () => ({}); export const startAfter = () => ({});
export const setDoc = async (r, data, opt) => { DB[r.path] = opt && opt.merge ? apply(DB[r.path], data) : { ...data }; LOG.push(['setDoc', r.path, data]); changed(r.path); };
export const addDoc = async (c, data) => { const id = 'n' + Math.random().toString(36).slice(2, 8); DB[c.path + '/' + id] = { ...data }; LOG.push(['addDoc', c.path, data]); changed(c.path); return { id }; };
export const updateDoc = async (r, data) => { if (!DB[r.path]) throw new Error('no document to update: ' + r.path); DB[r.path] = apply(DB[r.path], data); LOG.push(['updateDoc', r.path, data]); changed(r.path); };
export const deleteDoc = async (r) => { delete DB[r.path]; LOG.push(['deleteDoc', r.path]); changed(r.path); };
export const serverTimestamp = () => ts(Date.now()); export const increment = (n) => ({ __inc: n }); export const deleteField = () => null;
export const arrayUnion = (x) => x; export const arrayRemove = (x) => x;
export const writeBatch = () => { const ops = []; return { set(r, d) { ops.push([r, d]); }, update() {}, delete() {}, commit: async () => ops.forEach(([r, d]) => { DB[r.path] = d; }) }; };
export const Timestamp = { now: () => ts(Date.now()), fromMillis: (m) => ts(m), fromDate: (d) => ts(d.getTime()) };
export const getCountFromServer = async (q) => ({ data: () => ({ count: rows(q).length }) });
export const sum = (f) => ({ sum: f });
export const getAggregateFromServer = async (q) => ({ data: () => ({ n: rows(q).reduce((a, r) => a + (r.d.commentCount || 0), 0) }) });
export const createUserWithEmailAndPassword = async () => ({}); export const signInWithEmailAndPassword = async () => ({});
export const signOut = async () => { LOG.push(['signOut']); }; export const sendPasswordResetEmail = async () => {}; export const updateProfile = async () => {};
export class GoogleAuthProvider {} export const signInWithPopup = async () => ({});
"""

import time
REAL = int(time.time() * 1000)
DAY = time.strftime('%Y-%m-%d', time.gmtime(time.time() + 6 * 3600))   # Asia/Dhaka day (UTC+6)

def seed(role, extra=None):
    now = 1_700_000_000_000 + 10**9
    t = lambda ms: {'__ts': ms}
    return {
        'users/me': dict(name='Test User', nameLower='test user', bio='hi', photo='', cover='', banned=False, createdAt=t(now - 86400000), lastActiveAt=t(now), settings=dict(profileVisibility='everyone', allowMessages='everyone', defaultVisibility='public')),
        'users/u2': dict(name='Rafi Ahmed', nameLower='rafi ahmed', bio='', photo='', cover='', banned=False, verified=True, createdAt=t(now - 86400000), settings={}),
        'users/u3': dict(name='Mina Khan', nameLower='mina khan', bio='', photo='', cover='', banned=False, createdAt=t(now - 3600000), settings={}),
        'users/bot_01': dict(name='TechTip Nova', nameLower='techtip nova', username='techtip_nova', bio='I am an AI bot.', photo='', cover='', isBot=True, banned=False, personality='tech', lang='both', interests=['tech'], dailyLimit=6, active=True, chatEnabled=True, settings={}),
        'users/bot_17': dict(name='Sky Watcher', nameLower='sky watcher', username='sky_watcher', bio='I am an AI bot.', photo='', cover='', isBot=True, banned=False, active=True, settings={}),
        'users/bot_19': dict(name='Trivia Titan', nameLower='trivia titan', username='trivia_titan', bio='I am an AI bot.', photo='', cover='', isBot=True, banned=False, active=True, settings={}),
        'users/bot_02': dict(name='Other Bot', nameLower='other bot', username='other_bot', bio='I am an AI bot.', photo='', cover='', isBot=True, banned=False, active=True, settings={}),
        'botStatus/runner': dict(v=1, day=DAY, runsToday=7, failedToday=1, consecutiveFailures=0, botsOn=True, reads=1234, readsCap=6000, quarantined=[], lastRunAt=t(REAL - 5 * 60000), lastFullRunAt=t(REAL - 20 * 60000), lastChatRunAt=t(REAL - 5 * 60000), lastOkAt=t(REAL - 5 * 60000), lastFailAt=t(REAL - 3 * 3600000), lastError='http-503'),
        'botStatus/bot_01': dict(v=1, botId='bot_01', day=DAY, posts=1, comments=2, reactions=3, chats=4, failures=0, people=5, bytes=1500, health='ok', lastActivityAt=t(REAL - 600000), lastActivityKind='post'),
        'botStatus/bot_17': dict(v=1, botId='bot_17', day=DAY, posts=0, comments=0, reactions=0, chats=0, failures=1, people=0, bytes=300, health='quarantined', lastError='post-memory-owner', lastErrorAt=t(REAL - 900000)),
        'posts/p1': dict(uid='u2', authorName='Rafi Ahmed', text='Visible post by Rafi', image='', videoUrl='', visibility='public', audience=[], groupId=None, reactions={'me': 'love', 'u2': 'like', 'bot_01': 'wow'}, commentCount=2, shareCount=0, createdAt=t(now - 5000)),
        'posts/p2': dict(uid='u2', authorName='Rafi Ahmed', text='HIDDEN post text', image='', videoUrl='', visibility='public', audience=[], groupId=None, reactions={}, commentCount=0, shareCount=0, hidden=True, createdAt=t(now - 6000)),
        'posts/p3': dict(uid='u2', authorName='Rafi Ahmed', text='Comments are off here', image='', videoUrl='', visibility='public', audience=[], groupId=None, reactions={}, commentCount=0, shareCount=0, commentsDisabled=True, createdAt=t(now - 7000)),
        'reports/r1': dict(kind='post', targetId='p1', targetUid='u2', reporterUid='u3', reason='Spam', details='looks like spam', status='open', createdAt=t(now - 1000)),
        'reports/r2': dict(kind='user', targetId='u3', targetUid='u3', reporterUid='u2', reason='Harassment or bullying', details='', status='resolved', action='dismissed', createdAt=t(now - 90000)),
        'reels/rl1': dict(uid='u2', authorName='Rafi Ahmed', videoUrl='https://example.com/a.mp4', caption='A reel caption', likes={}, createdAt=t(now - 8000)),
        'groups/g1': dict(name='Photo Lovers', nameLower='photo lovers', description='All about photos', privacy='public', ownerUid='u2', members=['u2', 'me'], createdAt=t(now - 9000)),
        'adminLogs/l1': dict(actorUid='me', actorName='Test User', role='super_admin', action='post hidden', target='p2', details='x', createdAt=t(now - 100)),
        'botLogs/b1': dict(botId='bot_01', botName='TechTip Nova', kind='post', targetId='p9', text='Tech tip: restart', createdAt=t(now - 100)),
        'announcements/a1': dict(text='Welcome to the new MySocial', level='info', active=True, createdAt=t(now - 100), expiresAt=None),
        'settings/global': dict(botsEnabled=True),
        'deletionRequests/u3': dict(status='pending', name='Mina Khan', requestedBy='me', createdAt=t(now)),
        'system/backups': dict(status='ok', lastRunAt=t(now - 1000), lastFile='b.enc', sizeBytes=2048, counts={'users': 3}),
        **({'admins/me': dict(role=role)} if role else {}),
        **(extra or {})
    }

SERIALIZE_FIX = "(db)=>{const f=(v)=>{if(v&&typeof v==='object'){if(v.__ts!==undefined)return{toMillis:()=>v.__ts,toDate:()=>new Date(v.__ts),seconds:Math.floor(v.__ts/1000)};for(const k in v)v[k]=f(v[k]);}return v;};for(const k in db)f(db[k]);return db;}"

failures = []
def check(name, cond, info=''):
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{info}]' if (info and not cond) else ''))
    if not cond: failures.append(name)

async def page(p, role, extra=None, viewport=None):
    b = await p.chromium.launch()
    ctx = await b.new_context(viewport=viewport or {"width": 1280, "height": 900})
    pg = await ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    pg.on("console", lambda m: errors.append(f"console.error: {m.text}") if m.type == "error" else None)
    await pg.route("**/www.gstatic.com/**", lambda r: r.fulfill(body=STUB, content_type="text/javascript"))
    await pg.route("**/js/firebase-config.js", lambda r: r.fulfill(body=FAKE_CFG, content_type="text/javascript"))
    await pg.add_init_script("window.__USER={uid:'me',email:'t@example.com',displayName:'Test User'};window.__DB=(" + SERIALIZE_FIX + ")(" + json.dumps(seed(role, extra)) + ");")
    await pg.goto("http://127.0.0.1:8771/index.html")
    await pg.wait_for_timeout(700)
    return b, pg, errors

async def go(pg, hash_, wait=600):
    await pg.evaluate(f"location.hash='{hash_}'")
    await pg.wait_for_timeout(wait)

SECTIONS = {'dashboard': 'Dashboard', 'reports': 'Reports', 'users': 'Users', 'posts': 'Posts', 'content': 'Reels', 'bots': 'AI Bots',
            'announcements': 'Announcements', 'settings': 'Global settings', 'logs': 'Activity logs', 'staff': 'Staff', 'server': 'Server jobs'}

async def main():
    shots = os.environ.get('SHOTS')
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a, **k): pass
    handler = functools.partial(Quiet, directory=REPO)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8771), handler); threading.Thread(target=srv.serve_forever, daemon=True).start()
    async with async_playwright() as p:
        # ---------- super admin: every section renders
        b, pg, errors = await page(p, 'super_admin')
        for sec, text in SECTIONS.items():
            await go(pg, f'#/admin/{sec}', 700)
            body = await pg.inner_text('#main')
            check(f'super_admin sees section "{sec}"', text.lower() in body.lower() and 'Something went wrong' not in body, body[:120])
            if shots: await pg.screenshot(path=f'{shots}/admin-{sec}.png', full_page=True)
        await go(pg, '#/admin/dashboard', 900)
        check('dashboard shows stats and a chart', 'Active users' in await pg.inner_text('#main') and await pg.locator('.chart svg').count() >= 2)
        # reports: dismiss
        await go(pg, '#/admin/reports'); await pg.click('.report [data-act="dismiss"]'); await pg.wait_for_timeout(300)
        log = await pg.evaluate('window.__log')
        check('dismissing a report updates it and writes an admin log', any(l[0] == 'updateDoc' and l[1] == 'reports/r1' and l[2]['status'] == 'resolved' for l in log) and any(l[0] == 'addDoc' and l[1] == 'adminLogs' for l in log))
        # posts: hide p1
        await go(pg, '#/admin/posts'); await pg.click('.post-row[data-id="p1"] [data-open]'); await pg.wait_for_timeout(300)
        check('post details list the report on the post', 'Spam' in await pg.inner_text('.modal'))
        await pg.click('.modal [data-do="hide"]'); await pg.wait_for_timeout(300)
        log = await pg.evaluate('window.__log')
        check('hide post writes hidden=true', any(l[0] == 'updateDoc' and l[1] == 'posts/p1' and l[2].get('hidden') is True for l in log))
        check('no approve / reject controls exist', 'approve' not in (await pg.inner_text('#main')).lower())
        # users: block + suspend + verify + queue deletion
        await go(pg, '#/admin/users'); await pg.click('.person[data-uid="u3"] [data-open]'); await pg.wait_for_timeout(400)
        modal_text = await pg.inner_text('.modal')
        check('user details show deletion status for super admin', 'pending' in modal_text.lower())
        await pg.click('.modal [data-do="verify"]'); await pg.wait_for_timeout(300)
        await go(pg, '#/admin/users'); await pg.click('.person[data-uid="u3"] [data-open]'); await pg.wait_for_timeout(300)
        await pg.click('.modal [data-do="block"]'); await pg.click('#cf-ok'); await pg.wait_for_timeout(300)
        await go(pg, '#/admin/users'); await pg.click('.person[data-uid="u3"] [data-open]'); await pg.wait_for_timeout(300)
        await pg.click('.modal [data-do="suspend"]'); await pg.click('#cf-ok'); await pg.wait_for_timeout(300)
        log = await pg.evaluate('window.__log')
        ups = [l[2] for l in log if l[0] == 'updateDoc' and l[1] == 'users/u3']
        check('verify / block / suspend write the right fields', any(u.get('verified') is True for u in ups) and any(u.get('banned') is True for u in ups) and any('suspendedUntil' in u for u in ups), str(ups))
        await go(pg, '#/admin/users'); await pg.click('.person[data-uid="u2"] [data-open]'); await pg.wait_for_timeout(300)
        await pg.click('.modal [data-do="delete"]'); await pg.click('#cf-ok'); await pg.wait_for_timeout(300)
        log = await pg.evaluate('window.__log')
        check('permanent deletion only queues a request (server job does the work)', any(l[0] == 'setDoc' and l[1] == 'deletionRequests/u2' and l[2]['status'] == 'pending' for l in log) and not any(l[0] == 'deleteDoc' and l[1].startswith('users/') for l in log))
        # settings: maintenance
        await go(pg, '#/admin/settings'); await pg.check('#gs-maint'); await pg.fill('#gs-msg', 'Back soon'); await pg.click('#gs-save'); await pg.wait_for_timeout(300)
        log = await pg.evaluate('window.__log')
        check('settings save writes maintenance + bot switches', any(l[0] == 'setDoc' and l[1] == 'settings/global' and l[2]['maintenance'] is True and l[2]['botsEnabled'] is True and l[2]['botToBotComments'] is False for l in log))
        # staff
        await go(pg, '#/admin/staff'); await pg.fill('#st-uid', 'u3'); await pg.select_option('#st-role', 'moderator'); await pg.click('#st-add'); await pg.wait_for_timeout(400)
        log = await pg.evaluate('window.__log')
        check('adding staff writes /admins with a role', any(l[0] == 'setDoc' and l[1] == 'admins/u3' and l[2]['role'] == 'moderator' for l in log))
        # announcements
        await go(pg, '#/admin/announcements'); await pg.fill('#an-text', 'Maintenance tonight'); await pg.click('#an-add'); await pg.wait_for_timeout(300)
        log = await pg.evaluate('window.__log')
        check('announcement is published as active', any(l[0] == 'addDoc' and l[1] == 'announcements' and l[2]['active'] is True for l in log))
        # bots admin (B3): only Create / On-Off / Delete, plus the pilot dashboard
        await go(pg, '#/admin/bots', 900)
        txt = await pg.inner_text('#main')
        check('pilot dashboard shows the three pilot bots with the AI Bot badge', all(x in txt for x in ['TechTip Nova', 'Sky Watcher', 'Trivia Titan']) and 'AI Bot' in txt, txt[:200])
        check('runner health is judged from the heartbeat: healthy, runs, failures, reads', 'Healthy' in txt and 'Runs today: 7' in txt and 'failed today: 1' in txt and '1,234 of 6,000' in txt, txt[:600])
        check('usage is honest: reads are labelled as counted by the runner only, writes say Not available (never an invented number)', 'Runner reads today (counted by the runner only)' in txt and 'Writes today: Not available' in txt, txt[:700])
        check('bot_01 card shows today counters and memory numbers only', 'Posts today: 1 of 1' in txt and 'comments: 2 of 6' in txt and '5 of 60 people' in txt and '1,500 of 40,000 bytes' in txt)
        check('a quarantined memory is shown as a problem with its error code', 'Memory: Quarantined' in txt and 'post-memory-owner' in txt)
        check('a pilot bot with no report yet says so (never "ok")', 'No report yet' in txt)
        check('no edit, manual post or comment tools are left', 'Post as a bot' not in txt and 'Comment as a bot' not in txt and await pg.locator('[data-do="edit"]').count() == 0)
        check('moderator-only/private data is not shown: no chat text', 'battery' not in txt.lower())
        await pg.click('.pilot-card[data-id="bot_19"] [data-pdo="toggle"]'); await pg.wait_for_timeout(400)
        await pg.click('.modal [data-ok], .modal .btn-danger, .modal .btn-primary'); await pg.wait_for_timeout(500)
        log = await pg.evaluate('window.__log')
        check('turning a pilot bot OFF writes active=false and an admin log with status ok', any(l[0] == 'updateDoc' and l[1] == 'users/bot_19' and l[2] == {'active': False} for l in log) and any(l[0] == 'addDoc' and l[1] == 'adminLogs' and l[2]['action'] == 'pilot bot switched' and l[2]['target'] == 'bot_19' and l[2]['status'] == 'ok' for l in log), str(log[-4:]))
        await pg.fill('#pl-commentsPerDay', '99'); await pg.click('[data-pdo="limits"]'); await pg.wait_for_timeout(300)
        log = await pg.evaluate('window.__log')
        check('an invalid limit is refused in the form and nothing is written', not any(l[0] == 'setDoc' and l[1] == 'settings/global' and 'pilotLimits' in l[2] for l in log))
        await pg.fill('#pl-commentsPerDay', '2'); await pg.fill('#pl-reactionsPerDay', '4'); await pg.fill('#pl-dailyReads', '5000'); await pg.click('[data-pdo="limits"]'); await pg.wait_for_timeout(400)
        log = await pg.evaluate('window.__log')
        check('valid limits are saved to settings/global.pilotLimits and logged', any(l[0] == 'setDoc' and l[1] == 'settings/global' and l[2].get('pilotLimits') == {'commentsPerDay': 2, 'reactionsPerDay': 4, 'dailyReads': 5000} for l in log) and any(l[0] == 'addDoc' and l[2].get('action') == 'pilot limits changed' for l in log))
        await pg.click('.pilot-card[data-id="bot_01"] [data-pdo="reset"]'); await pg.wait_for_timeout(300)
        check('reset memory asks first and warns that the bot may repeat topics', 'repeat a topic' in await pg.inner_text('.modal'))
        await pg.click('.modal [data-ok], .modal .btn-danger, .modal .btn-primary'); await pg.wait_for_timeout(500)
        log = await pg.evaluate('window.__log')
        check('confirmed reset deletes the memory and the status of THAT bot only', any(l[0] == 'deleteDoc' and l[1] == 'botBrains/bot_01' for l in log) and any(l[0] == 'deleteDoc' and l[1] == 'botStatus/bot_01' for l in log) and not any(l[0] == 'deleteDoc' and l[1] in ('botBrains/bot_17', 'botBrains/bot_19') for l in log))
        await pg.click('[data-do="new"]'); await pg.wait_for_timeout(300)
        await pg.fill('#b-name', 'Fresh Bot'); await pg.click('[data-do2="create"]'); await pg.wait_for_timeout(500)
        log = await pg.evaluate('window.__log')
        created = [l[2] for l in log if l[0] == 'setDoc' and l[1].startswith('users/bot_') and l[2].get('name') == 'Fresh Bot']
        check('creating a bot makes an AI-labelled bot profile (bio says AI)', bool(created) and created[-1]['isBot'] is True and 'AI' in created[-1]['bio'], str(created))
        new_id = [l[1] for l in log if l[0] == 'setDoc' and l[1].startswith('users/bot_') and l[2].get('name') == 'Fresh Bot']
        check('a new bot never gets a pilot id (bot_01, bot_17, bot_19 are reserved)', bool(new_id) and new_id[-1] not in ('users/bot_01', 'users/bot_17', 'users/bot_19'), str(new_id))
        await pg.click('.bot-row[data-id="bot_02"] [data-do="toggle"]'); await pg.wait_for_timeout(500)
        log = await pg.evaluate('window.__log')
        check('other bots can be switched off', any(l[0] == 'updateDoc' and l[1] == 'users/bot_02' and l[2] == {'active': False} for l in log))
        await pg.click('.bot-row[data-id="bot_02"] [data-do="delete"]'); await pg.wait_for_timeout(300)
        await pg.click('.modal [data-ok], .modal .btn-danger, .modal .btn-primary'); await pg.wait_for_timeout(500)
        log = await pg.evaluate('window.__log')
        check('other bots can be deleted after a confirmation', any(l[0] == 'deleteDoc' and l[1] == 'users/bot_02' for l in log))
        await pg.click('[data-do="stop"]'); await pg.wait_for_timeout(300)
        await pg.click('.modal [data-ok], .modal .btn-danger, .modal .btn-primary'); await pg.wait_for_timeout(500)
        log = await pg.evaluate('window.__log')
        check('emergency stop writes botsEnabled=false and an EMERGENCY STOP log', any(l[0] == 'setDoc' and l[1] == 'settings/global' and l[2].get('botsEnabled') is False for l in log) and any(l[0] == 'addDoc' and l[2].get('action') == 'EMERGENCY STOP' for l in log))
        txt = await pg.inner_text('#main')
        verdict = (await pg.inner_text('[data-runner] .tag')).strip()   # the verdict tag of the runner card (its footnote explains the word "Healthy", so look at the tag only)
        check('after the stop the panel says the bots are OFF and the runner is paused (not "healthy")', 'Global switch: OFF' in txt and verdict == 'Bots are OFF', f'verdict tag = {verdict!r}')
        await go(pg, '#/admin/logs', 700)
        check('activity log shows the result of each action', 'OK' in await pg.inner_text('#main'))
        await go(pg, '#/admin/bots', 700)
        check('no JS errors in the admin run', not errors, '; '.join(errors[:3]))
        await b.close()

        # ---------- moderator: limited menu
        b, pg, errors = await page(p, 'moderator')
        await go(pg, '#/admin/dashboard', 800)
        nav = await pg.inner_text('.admin-nav')
        check('moderator sees reports/users/posts but not staff, settings, bots or logs', all(x in nav for x in ['Reports', 'Users', 'Posts']) and not any(x in nav for x in ['Staff', 'Global settings', 'AI Bots', 'Activity logs', 'Server']), nav)
        await go(pg, '#/admin/staff', 600)
        check('moderator cannot open the staff page', 'Staff & roles' not in await pg.inner_text('#main'))
        await go(pg, '#/admin/users'); await pg.click('.person[data-uid="u2"] [data-open]'); await pg.wait_for_timeout(300)
        mt = await pg.inner_text('.modal')
        check('moderator can suspend but not block, verify or delete', 'Suspend' in mt and 'Block account' not in mt and 'verified badge' not in mt.lower() and 'permanent deletion' not in mt.lower())
        check('no JS errors (moderator)', not errors, '; '.join(errors[:3]))
        await b.close()

        # ---------- legacy admin doc without a role (old `enabled: true` setup) must NOT become super admin
        b, pg, errors = await page(p, None, {'admins/me': dict(enabled=True)})
        await go(pg, '#/admin', 500)
        check('legacy admin doc without role gets no admin access (fails closed)', 'Admins only' in await pg.inner_text('#main'))
        await go(pg, '#/feed', 700)
        check('legacy admin doc without role: no Admin link in the menu', 'Admin dashboard' not in await pg.inner_text('body'))
        await b.close()
        b, pg, errors = await page(p, None, {'admins/me': dict(role='owner')})
        await go(pg, '#/admin', 500)
        check('unknown role value gets no admin access', 'Admins only' in await pg.inner_text('#main'))
        await b.close()

        # ---------- normal user: no admin, hidden posts, badges, AI reactions, comments off, announcement, bot chat
        b, pg, errors = await page(p, None)
        await go(pg, '#/admin', 500)
        check('normal user is refused the admin page', 'Admins only' in await pg.inner_text('#main'))
        # feed lists are empty in the stub (queries need filters) so open posts directly
        await go(pg, '#/feed', 900)
        feed_txt = await pg.inner_text('#main')
        check('feed lists visible posts, skips hidden ones and does not crash', 'Visible post by Rafi' in feed_txt and 'HIDDEN post text' not in feed_txt, feed_txt[:200])
        await go(pg, '#/post/p1', 700)
        txt = await pg.inner_text('#main')
        check('bot reaction is shown separately as "🤖 1 AI" and not counted as a person', '🤖 1 AI' in txt and '2' in txt.split('🤖')[0])
        check('verified badge shows next to a verified author', await pg.locator('.verified-badge').count() >= 1)
        await go(pg, '#/post/p2', 600)
        check('hidden post is not shown to a normal user', 'HIDDEN post text' not in await pg.inner_text('#main'))
        await go(pg, '#/post/p3', 800)  # the post page opens its comments by itself
        check('comments-off post shows the notice and no comment box', 'Comments are turned off' in await pg.inner_text('#main') and await pg.locator('.comment-form').count() == 0)
        check('site announcement banner is visible', 'Welcome to the new MySocial' in await pg.inner_text('#announce-bar'))
        await go(pg, '#/settings', 500)
        check('settings has the AI bot consent switch, default OFF', await pg.input_value('#st-bots') == 'off')
        await pg.select_option('#st-bots', 'on'); await pg.click('#st-save'); await pg.wait_for_timeout(300)
        log = await pg.evaluate('window.__log')
        check('saving consent stores allowBotEngagement=true', any(l[0] == 'updateDoc' and l[1] == 'users/me' and l[2].get('settings', {}).get('allowBotEngagement') is True for l in log))
        await go(pg, '#/profile/bot_01', 700)
        check('bot profile offers a chat button and a report button', 'Chat with AI' in await pg.inner_text('#main') and 'Report' in await pg.inner_text('#main'))
        await go(pg, '#/messages/with/bot_01', 900)
        check('chat with a bot shows the AI notice', 'AI bot' in await pg.inner_text('#main') and 'automatic' in (await pg.inner_text('#main')).lower())
        await pg.fill('[data-text]', 'Hello bot'); await pg.press('[data-text]', 'Enter'); await pg.wait_for_timeout(500)
        log = await pg.evaluate('window.__log')
        check('sending to a bot also files a botInbox request', any(l[0] == 'addDoc' and l[1] == 'botInbox' and l[2]['botId'] == 'bot_01' and l[2]['handled'] is False for l in log), str(log)[-300:])
        check('no JS errors (user)', not errors, '; '.join(errors[:3]))
        await b.close()

        # ---------- maintenance + suspension
        b, pg, errors = await page(p, None, {'settings/global': dict(maintenance=True, maintenanceMessage='Upgrading the database')})
        check('maintenance screen blocks a normal user', 'Upgrading the database' in await pg.inner_text('body') and await pg.locator('.topbar').count() == 0)
        await b.close()
        b, pg, errors = await page(p, 'admin', {'settings/global': dict(maintenance=True)})
        check('staff can still use the site during maintenance', await pg.locator('.topbar').count() == 1)
        await b.close()
        # ---------- mobile layout of the admin panel
        b, pg, errors = await page(p, 'super_admin', viewport={"width": 390, "height": 800})
        await go(pg, '#/admin/users', 800)
        overflow = await pg.evaluate('document.documentElement.scrollWidth > window.innerWidth + 2')
        check('admin panel has no horizontal page scroll on a phone', not overflow)
        if shots: await pg.screenshot(path=f'{shots}/admin-mobile-users.png')
        await go(pg, '#/admin/logs', 800)
        check('log table does not break the phone layout', not await pg.evaluate('document.documentElement.scrollWidth > window.innerWidth + 2'))
        await b.close()
    print(f"\n{len(failures)} failed" if failures else "\nall passed")
    sys.exit(1 if failures else 0)

asyncio.run(main())
