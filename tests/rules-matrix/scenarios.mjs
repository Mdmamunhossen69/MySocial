// The permission matrix for firestore.rules, written as DATA so that two different engines can run it:
//   1. tests/rules-matrix/matrix.test.mjs     -> our own rules interpreter (tests/rules-sim), runs everywhere, no network
//   2. tests/emulator/run.mjs                 -> the REAL Firebase Emulator (CI job "rules-emulator")
// Each capability lists the actors that MUST be allowed; every other actor MUST be denied.
// The expectations are written by hand from the security requirements, NOT generated from the rules.
//
// Value markers (translated by each engine):  {$srv:1} serverTimestamp / request.time   {$inc:n} increment(n)
//                                              {$del:1} deleteField()                    {$rel:ms} timestamp = now + ms

export const ACTORS = {
  anon: { uid: null, label: 'Not signed in' },
  user: { uid: 'u1', label: 'Normal user (u1)' },
  other: { uid: 'u2', label: 'Other normal user (u2)' },
  banned: { uid: 'ub', label: 'Blocked user' },
  suspended: { uid: 'us', label: 'Suspended user' },
  fresh: { uid: 'u_new', label: 'New user without profile yet' },
  moderator: { uid: 'mod', label: 'Moderator' },
  admin: { uid: 'adm', label: 'Admin' },
  super: { uid: 'sup', label: 'Super Admin' },
  legacy: { uid: 'leg', label: 'Old admin doc without role' },
  badrole: { uid: 'bad', label: 'Admin doc with unknown role' },
  runner: { uid: 'run', label: 'Bot runner (GitHub Action)' }
};
export const ROLE_LABEL = { moderator: 'moderator', admin: 'admin', super: 'super_admin' };

const SIGNED = Object.keys(ACTORS).filter((a) => a !== 'anon');
const ALL = Object.keys(ACTORS);
// signed in, has a profile, not blocked, not suspended: the people who may write normal content
const N = ['user', 'other', 'moderator', 'admin', 'super', 'legacy', 'badrole'];
const STAFF = ['moderator', 'admin', 'super'];
const ADM = ['admin', 'super'];
const pair = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
const T = (ms) => ({ $rel: ms });

const user = (extra = {}) => ({ name: 'Some One', nameLower: 'some one', bio: '', photo: '', cover: '', banned: false, settings: {}, ...extra });
const post = (uid, extra = {}) => ({ uid, authorName: uid, text: 'hello', image: '', videoUrl: '', visibility: 'public', audience: [], groupId: null, reactions: {}, commentCount: 0, shareCount: 0, createdAt: T(-1000), ...extra });
const newPost = (uid, extra = {}) => ({ ...post(uid), createdAt: { $srv: 1 }, ...extra });

export const SEED = {
  'users/u1': user({ name: 'User One', settings: { allowBotEngagement: false } }),
  'users/u2': user({ name: 'User Two', settings: { allowBotEngagement: true } }),
  'users/ub': user({ name: 'Blocked User', banned: true }),
  'users/us': user({ name: 'Suspended User', suspendedUntil: T(3600e3) }),
  'users/mod': user({ name: 'Mod Person' }), 'users/adm': user({ name: 'Admin Person' }), 'users/adm2': user({ name: 'Second Admin' }),
  'users/sup': user({ name: 'Super Person' }), 'users/leg': user({ name: 'Legacy Admin' }), 'users/bad': user({ name: 'Badrole Admin' }),
  'users/bot_01': user({ name: 'TechTip Nova', isBot: true, bio: 'I am an AI bot.' }),
  'users/bot_02': user({ name: 'Pixel Pal', isBot: true, bio: 'I am an AI bot.' }),
  'admins/mod': { role: 'moderator' }, 'admins/adm': { role: 'admin' }, 'admins/adm2': { role: 'admin' }, 'admins/sup': { role: 'super_admin' },
  'admins/leg': { enabled: true }, 'admins/bad': { role: 'owner' },
  'botRunners/run': { enabled: true },
  'botState/runner': { used: '{}' },
  'botBrains/bot_01': { v: 1, botId: 'bot_01', own: { recentFp: [], commented: [], used: [], posted: [], trivia: null }, people: { u1: { n: 1, last: 1 } }, counters: { day: '', posts: 0 }, updatedAt: 1 },
  // an OLD-shape row (still holds a text) and rows of the new pointer shape in different states
  'botInbox/i1': { fromUid: 'u1', botId: 'bot_01', text: 'hi', handled: false, chatId: 'bot_01_u1', createdAt: T(-3600e3) },
  'botInbox/i_ptr': { fromUid: 'u1', botId: 'bot_01', messageId: 'pm', handled: false, chatId: 'bot_01_u1', createdAt: T(-3600e3) },
  'botInbox/i_done': { fromUid: 'u1', botId: 'bot_01', messageId: 'pm', handled: true, chatId: 'bot_01_u1', createdAt: T(-3600e3) },
  'botInbox/i_old': { fromUid: 'u1', botId: 'bot_01', messageId: 'pm', handled: false, chatId: 'bot_01_u1', createdAt: T(-8 * 24 * 3600e3) },
  // a second bot-runner account (not an actor), used to check that it can never be promoted to staff
  'botRunners/run2': { enabled: true },
  'users/run2': { name: 'Runner Two', nameLower: 'runner two', bio: '', photo: '', cover: '', banned: false, settings: {} },
  'botStatus/runner': { v: 1, day: '2026-11-16', runsToday: 3, failedToday: 0, consecutiveFailures: 0, botsOn: true, reads: 100, readsCap: 6000, quarantined: [] },
  'botStatus/bot_01': { v: 1, botId: 'bot_01', day: '2026-11-16', posts: 1, comments: 0, reactions: 0, chats: 2, failures: 0, people: 1, bytes: 400, health: 'ok' },
  'botLogs/bl1': { botId: 'bot_01', kind: 'post', text: 'x' },
  'posts/p1': post('u1', { reactions: {} }),
  'posts/p2': post('u2', { reactions: { u1: 'like' } }),
  'posts/pb': post('bot_01'),
  'posts/pf': post('u1', { visibility: 'friends', audience: ['u1'] }),
  'posts/pn': post('u2', { commentsDisabled: true }),
  'posts/p1/comments/c1': { uid: 'u2', text: 'nice' },
  'posts/pf/comments/c1': { uid: 'u1', text: 'private' },
  'reports/r1': { kind: 'post', targetId: 'p1', targetUid: 'u1', reporterUid: 'u2', reason: 'Spam', details: '', status: 'open' },
  'adminLogs/l1': { actorUid: 'adm', actorName: 'Admin Person', role: 'admin', action: 'x', target: '', details: '' },
  'settings/global': { botsEnabled: true },
  'announcements/a1': { text: 'Welcome', active: true },
  'deletionRequests/dr1': { status: 'pending', requestedBy: 'sup' },
  'system/backups': { status: 'ok' },
  'chats/c_bot': { type: 'private', members: ['bot_01', 'u1'], lastMessage: { text: 'hi', uid: 'u1' } },
  'chats/c_bot/messages/m1': { uid: 'u1', text: 'hi' },
  'chats/c_uu': { type: 'private', members: ['u1', 'u2'], lastMessage: { text: 'yo', uid: 'u1' } },
  'chats/c_uu/messages/m1': { uid: 'u1', text: 'yo' },
  'notifications/n1': { to: 'u1', from: 'u2', type: 'comment', read: false },
  'groups/g1': { name: 'Photo Lovers', privacy: 'public', ownerUid: 'u1', members: ['u1'] },
  'reels/rl1': { uid: 'u2', videoUrl: 'https://x/y.mp4', caption: '', likes: {} },
  'stories/s1': { uid: 'u2', audience: ['u2'], expiresAt: T(3600e3) }
};

// every actor's own message in its chat with bot_01 (what a botInbox pointer points to), plus one message written by someone else
for (const a of Object.values(ACTORS)) {
  if (!a.uid) continue;
  SEED[`chats/${pair(a.uid, 'bot_01')}/messages/pm`] = { uid: a.uid, text: 'private question' };
  SEED[`chats/${pair(a.uid, 'bot_01')}/messages/pm_other`] = { uid: 'somebody_else', text: 'not yours' };
  SEED[`chats/${pair(a.uid, 'u2')}/messages/pm`] = { uid: a.uid, text: 'to a person, not a bot' }; // so that only "not a bot" can stop it
}

// [group, name, op, path, data|fn(actor)->data, allowedActors]
const C = [];
const cap = (group, name, op, path, data, allow) => C.push({ group, name, op, path, data, allow });

// ---------------------------------------------------------------- users
cap('Users', 'Read any profile', 'get', 'users/u2', null, SIGNED);
cap('Users', 'Create own profile', 'create', 'users/u_new', { name: 'New Person', nameLower: 'new person', bio: '', photo: '', cover: '', banned: false, settings: {} }, ['fresh']);
cap('Users', 'Create own profile as blocked', 'create', 'users/u_new', { name: 'New Person', bio: '', banned: true }, []);
cap('Users', 'Create own profile as a bot', 'create', 'users/u_new', { name: 'New Person', bio: '', banned: false, isBot: true }, []);
cap('Users', 'Create own profile already verified', 'create', 'users/u_new', { name: 'New Person', bio: '', banned: false, verified: true }, []);
cap('Users', 'Edit the bio of a normal user (owner: u1)', 'update', 'users/u1', { bio: 'hello world' }, ['user', 'admin', 'super']);
cap('Users', 'Moderator edits own bio (a super admin may too)', 'update', 'users/mod', { bio: 'hello' }, ['moderator', 'super']);
cap('Users', 'Admin edits own bio (a super admin may too)', 'update', 'users/adm', { bio: 'hello' }, ['admin', 'super']);
cap('Users', 'Super admin edits own bio (nobody else may)', 'update', 'users/sup', { bio: 'hello' }, ['super']);
cap('Users', 'Block a normal user', 'update', 'users/u1', { banned: true }, ADM);
cap('Users', 'Give a normal user the verified badge', 'update', 'users/u1', { verified: true }, ADM);
cap('Users', 'Suspend a normal user', 'update', 'users/u1', { suspendedUntil: T(86400e3) }, ['moderator', 'admin', 'super']);
cap('Users', 'Turn a normal user into a bot', 'update', 'users/u1', { isBot: true }, []);
cap('Users', 'Write a made-up "role" field on own profile (harmless: roles live in /admins only)', 'update', 'users/u1', { role: 'admin' }, ['user']);
cap('Users', 'Block another staff member (admin)', 'update', 'users/adm2', { banned: true }, ['super']);
cap('Users', 'Suspend another staff member', 'update', 'users/adm2', { suspendedUntil: T(86400e3) }, ['super']);
cap('Users', 'Edit another staff member\'s bio', 'update', 'users/adm2', { bio: 'x' }, ['super']);
cap('Users', 'Edit an AI bot profile', 'update', 'users/bot_01', { bio: 'I am an AI bot. New text.' }, ADM);
cap('Users', 'Turn an AI bot into a normal user', 'update', 'users/bot_01', { isBot: false }, []);
cap('Users', 'Create an AI bot profile', 'create', 'users/bot_05', { name: 'Bot Five', nameLower: 'bot five', bio: 'I am an AI bot.', banned: false, isBot: true }, ADM);
cap('Users', 'Create a PILOT bot profile (its id is bound to a brain): super admin only', 'create', 'users/bot_19', { name: 'Trivia Titan', nameLower: 'trivia titan', bio: 'I am an AI bot.', banned: false, isBot: true }, ['super']);
cap('Users', 'Create a non-bot profile for someone else', 'create', 'users/u7', { name: 'Seven', bio: '', banned: false }, []);
cap('Users', 'Delete an AI bot profile (not a pilot bot)', 'delete', 'users/bot_02', null, ADM);
cap('Users', 'Delete a PILOT bot profile (it owns a memory and a status document)', 'delete', 'users/bot_01', null, ['super']);
cap('Users', 'Delete a normal user profile from the client', 'delete', 'users/u2', null, []);
cap('Users', 'Write to own saved posts', 'create', 'users/u1/saved/p1', { createdAt: { $srv: 1 } }, ['user']);

// ---------------------------------------------------------------- staff
cap('Staff', 'Read own staff document (admin)', 'get', 'admins/adm', null, ['admin', 'super']);
cap('Staff', 'Read the super admin\'s staff document', 'get', 'admins/sup', null, ['super']);
cap('Staff', 'Read the old role-less staff document', 'get', 'admins/leg', null, ['legacy', 'super']);
const staffDoc = (a, role = 'moderator', extra = {}) => ({ role, addedBy: a.uid, addedAt: { $srv: 1 }, ...extra });
cap('Staff', 'Add a moderator', 'create', 'admins/u2', (a) => staffDoc(a), ['super']);
cap('Staff', 'Add staff with an unknown role', 'create', 'admins/u2', (a) => staffDoc(a, 'owner'), []);
cap('Staff', 'Add staff without a role', 'create', 'admins/u2', (a) => ({ addedBy: a.uid, addedAt: { $srv: 1 } }), []);
cap('Staff', 'Add staff with extra fields', 'create', 'admins/u2', (a) => staffDoc(a, 'admin', { enabled: true }), []);
cap('Staff', 'Add staff with a forged "addedBy"', 'create', 'admins/u2', () => ({ role: 'admin', addedBy: 'adm', addedAt: { $srv: 1 } }), []);
cap('Staff', 'Make an AI bot staff', 'create', 'admins/bot_02', (a) => staffDoc(a), []);
cap('Staff', 'Make the bot-runner account staff', 'create', 'admins/run2', (a) => staffDoc(a), []);
cap('Staff', 'Make a non-existing user staff', 'create', 'admins/ghost', (a) => staffDoc(a), []);
cap('Staff', 'Change an admin\'s role', 'update', 'admins/adm', (a) => staffDoc(a, 'moderator'), ['super']);
cap('Staff', 'Change own role (super admin)', 'update', 'admins/sup', (a) => staffDoc(a, 'admin'), []);
cap('Staff', 'Remove an admin', 'delete', 'admins/adm', null, ['super']);
cap('Staff', 'Remove the super admin', 'delete', 'admins/sup', null, []);

// ---------------------------------------------------------------- logs, settings, announcements, system
const logDoc = (a, extra = {}) => ({ actorUid: a.uid, actorName: 'x', role: ROLE_LABEL[a.name] || 'super_admin', action: 'post hidden', target: 'p1', details: '', createdAt: { $srv: 1 }, ...extra });
cap('Logs', 'Write an activity-log entry as yourself', 'create', 'adminLogs/new', logDoc, STAFF);
cap('Logs', 'Log with a role you do not have', 'create', 'adminLogs/new', (a) => logDoc(a, { role: 'super_admin' }), ['super']);
cap('Logs', 'Log with a back-dated time', 'create', 'adminLogs/new', (a) => logDoc(a, { createdAt: T(-86400e3) }), []);
cap('Logs', 'Log with extra fields', 'create', 'adminLogs/new', (a) => logDoc(a, { extra: 1 }), []);
cap('Logs', 'Log under the super admin\'s uid', 'create', 'adminLogs/new', (a) => logDoc(a, { actorUid: 'sup', role: 'super_admin' }), ['super']);
cap('Logs', 'Read the activity log', 'get', 'adminLogs/l1', null, ADM);
cap('Logs', 'Edit a log entry', 'update', 'adminLogs/l1', { action: 'nothing happened' }, []);
cap('Logs', 'Delete a log entry', 'delete', 'adminLogs/l1', null, []);
cap('Settings', 'Read global settings (needed before login)', 'get', 'settings/global', null, ALL);
cap('Settings', 'Turn on maintenance mode', 'update', 'settings/global', (a) => ({ maintenance: true, updatedBy: a.uid, updatedAt: { $srv: 1 } }), ADM);
cap('Settings', 'Write a non-boolean maintenance flag', 'update', 'settings/global', { maintenance: 'yes' }, []);
cap('Settings', 'Write an unknown settings field', 'update', 'settings/global', { hacked: 1 }, []);
cap('Settings', 'Create another settings document', 'create', 'settings/other', { maintenance: false }, []);
cap('Announcements', 'Read announcements', 'get', 'announcements/a1', null, SIGNED);
cap('Announcements', 'Publish an announcement', 'create', 'announcements/a2', { text: 'Hi all', level: 'info', active: true, createdAt: { $srv: 1 }, expiresAt: null }, ADM);
cap('Announcements', 'Publish a 600-character announcement', 'create', 'announcements/a2', { text: 'x'.repeat(600) }, []);
cap('Announcements', 'Switch an announcement off', 'update', 'announcements/a1', { active: false }, ADM);
cap('Announcements', 'Delete an announcement', 'delete', 'announcements/a1', null, ADM);
const delReq = (a, extra = {}) => ({ status: 'pending', requestedBy: a.uid, name: 'X', createdAt: { $srv: 1 }, ...extra });
cap('Deletion', 'Queue a permanent account deletion', 'create', 'deletionRequests/u2', (a) => delReq(a), ['super']);
cap('Deletion', 'Queue deletion of an admin', 'create', 'deletionRequests/adm2', (a) => delReq(a), []);
cap('Deletion', 'Queue deletion of an AI bot', 'create', 'deletionRequests/bot_01', (a) => delReq(a), []);
cap('Deletion', 'Queue deletion of yourself', 'create', 'deletionRequests/sup', (a) => delReq(a), []);
cap('Deletion', 'Queue a request that is already "done"', 'create', 'deletionRequests/u2', (a) => delReq(a, { status: 'done' }), []);
cap('Deletion', 'Queue a request with extra fields', 'create', 'deletionRequests/u2', (a) => delReq(a, { x: 1 }), []);
cap('Deletion', 'Read the deletion queue', 'get', 'deletionRequests/dr1', null, ['super']);
cap('Deletion', 'Edit a queued request', 'update', 'deletionRequests/dr1', { status: 'done' }, []);
cap('Deletion', 'Cancel a queued request', 'delete', 'deletionRequests/dr1', null, ['super']);
cap('System', 'Read backup status', 'get', 'system/backups', null, ['super']);
cap('System', 'Write backup status from the client', 'update', 'system/backups', { status: 'ok' }, []);

// ---------------------------------------------------------------- posts and comments
cap('Posts', 'Read a public post', 'get', 'posts/p1', null, SIGNED);
cap('Posts', 'Read a friends-only post of u1', 'get', 'posts/pf', null, ['user', ...STAFF]);
cap('Posts', 'Publish own post', 'create', 'posts/new', (a) => newPost(a.uid), N);
cap('Posts', 'Publish a post as someone else', 'create', 'posts/new', () => newPost('u1'), ['user']);
cap('Posts', 'Publish a post as an AI bot', 'create', 'posts/new', () => newPost('bot_01'), [...ADM, 'runner']);
cap('Posts', 'Publish an AI-bot post with a video', 'create', 'posts/new', () => newPost('bot_01', { videoUrl: 'https://x/y.mp4' }), []);
cap('Posts', 'Publish a friends-only AI-bot post', 'create', 'posts/new', () => newPost('bot_01', { visibility: 'friends', audience: ['bot_01'] }), []);
cap('Posts', 'Publish a post as a real user via the admin/bot path', 'create', 'posts/new', () => newPost('u2'), ['other']);
cap('Posts', 'Hide a post', 'update', 'posts/p1', { hidden: true }, STAFF);
cap('Posts', 'Switch comments off on a post', 'update', 'posts/p1', { commentsDisabled: true }, STAFF);
cap('Posts', 'Edit the text of a post', 'update', 'posts/p1', { text: 'edited' }, []);
cap('Posts', 'Hide a post and edit its text together', 'update', 'posts/p1', { hidden: true, text: 'x' }, []);
cap('Posts', 'React to a post', 'update', 'posts/p1', (a) => ({ [`reactions.${a.uid}`]: 'like' }), N);
cap('Posts', 'React with an invalid reaction type', 'update', 'posts/p1', (a) => ({ [`reactions.${a.uid}`]: 'zzz' }), []);
cap('Posts', 'Add a reaction in somebody else\'s name', 'update', 'posts/p1', () => ({ 'reactions.u2': 'like' }), ['other']);
cap('Posts', 'Remove own reaction', 'update', 'posts/p2', { 'reactions.u1': { $del: 1 } }, ['user']);
cap('Posts', 'Count a comment (+1)', 'update', 'posts/p1', { commentCount: { $inc: 1 } }, N);
cap('Posts', 'Change the comment counter by 5', 'update', 'posts/p1', { commentCount: { $inc: 5 } }, []);
cap('Posts', 'Count a share (+1)', 'update', 'posts/p1', { shareCount: { $inc: 1 } }, N);
cap('Posts', 'Delete a post of u1', 'delete', 'posts/p1', null, ['user', ...STAFF]);
cap('Comments', 'Read comments of a public post', 'get', 'posts/p1/comments/c1', null, SIGNED);
cap('Comments', 'Read comments of a friends-only post', 'get', 'posts/pf/comments/c1', null, ['user', ...STAFF]);
cap('Comments', 'Comment on a public post', 'create', 'posts/p1/comments/new', (a) => ({ uid: a.uid, authorName: 'x', text: 'nice', createdAt: { $srv: 1 } }), N);
cap('Comments', 'Comment on a post where comments are off', 'create', 'posts/pn/comments/new', (a) => ({ uid: a.uid, authorName: 'x', text: 'nice' }), []);
cap('Comments', 'Comment on a friends-only post (u1 is the only audience)', 'create', 'posts/pf/comments/new', (a) => ({ uid: a.uid, authorName: 'x', text: 'nice' }), ['user']);
cap('Comments', 'Comment in somebody else\'s name', 'create', 'posts/p1/comments/new', () => ({ uid: 'u2', authorName: 'x', text: 'nice' }), ['other']);
cap('Comments', 'Comment with 3000 characters', 'create', 'posts/p1/comments/new', (a) => ({ uid: a.uid, authorName: 'x', text: 'x'.repeat(3000) }), []);
cap('Comments', 'Delete a comment (author u2, post owner u1)', 'delete', 'posts/p1/comments/c1', null, ['other', 'user', ...STAFF]);

// ---------------------------------------------------------------- AI bots and consent
const botComment = { uid: 'bot_01', authorName: 'TechTip Nova', text: 'Nice one.', ai: true, createdAt: { $srv: 1 } };
cap('AI bots', 'Bot comment on a post of a user who ALLOWED it (u2)', 'create', 'posts/p2/comments/new', botComment, [...ADM, 'runner']);
cap('AI bots', 'Bot comment WITHOUT the AI flag (must be refused for everyone)', 'create', 'posts/p2/comments/new', { ...botComment, ai: false }, []);
cap('AI bots', 'Bot comment with the AI flag missing entirely', 'create', 'posts/p2/comments/new', { uid: 'bot_01', authorName: 'TechTip Nova', text: 'Nice one.', createdAt: { $srv: 1 } }, []);
cap('AI bots', 'Bot comment on a post of a user who did NOT allow it (u1)', 'create', 'posts/p1/comments/new', botComment, []);
cap('AI bots', 'Bot comment on a friends-only post', 'create', 'posts/pf/comments/new', botComment, []);
cap('AI bots', 'Bot comment on a bot\'s post', 'create', 'posts/pb/comments/new', botComment, [...ADM, 'runner']);
cap('AI bots', 'Bot comment where comments are off (owner allowed)', 'create', 'posts/pn/comments/new', botComment, []);
cap('AI bots', 'Bot reaction on a post of a user who allowed it', 'update', 'posts/p2', { 'reactions.bot_01': 'love' }, ['runner']);
cap('AI bots', 'Bot reaction on a post of a user who did NOT allow it', 'update', 'posts/p1', { 'reactions.bot_01': 'love' }, []);
cap('AI bots', 'Bot reaction on a friends-only post', 'update', 'posts/pf', { 'reactions.bot_01': 'love' }, []);
cap('AI bots', 'Bot reaction on a bot\'s post', 'update', 'posts/pb', { 'reactions.bot_01': 'love' }, ['runner']);
cap('AI bots', 'Runner writes a reaction under a human\'s key (u2)', 'update', 'posts/p2', { 'reactions.u2': 'wow' }, ['other']);
cap('AI bots', 'Runner raises commentCount on a consenting user\'s post', 'update', 'posts/p2', { commentCount: { $inc: 1 } }, [...N, 'runner']);
cap('AI bots', 'Runner raises commentCount on a non-consenting user\'s post', 'update', 'posts/p1', { commentCount: { $inc: 1 } }, N);
cap('AI bots', 'Runner pretends to be a human in a comment', 'create', 'posts/p2/comments/new', { uid: 'u1', text: 'hi' }, ['user']);
const inboxRow = (a, extra = {}) => ({ fromUid: a.uid, botId: 'bot_01', chatId: pair(a.uid, 'bot_01'), messageId: 'pm', handled: false, createdAt: { $srv: 1 }, ...extra });
cap('AI bots', 'Read the bot inbox (a private-message pointer)', 'get', 'botInbox/i_ptr', null, ['super', 'runner']);
cap('AI bots', 'Read an old inbox row that still holds a text', 'get', 'botInbox/i1', null, ['super', 'runner']);
cap('AI bots', 'Ask a bot something (new inbox pointer to my own message)', 'create', 'botInbox/new', (a) => inboxRow(a), N);
cap('AI bots', 'Inbox pointer that also carries the text', 'create', 'botInbox/new', (a) => inboxRow(a, { text: 'copy of my message' }), []);
cap('AI bots', 'Inbox pointer to somebody else\'s message', 'create', 'botInbox/new', (a) => inboxRow(a, { messageId: 'pm_other' }), []);
cap('AI bots', 'Inbox pointer to a message that does not exist', 'create', 'botInbox/new', (a) => inboxRow(a, { messageId: 'nope' }), []);
cap('AI bots', 'Inbox pointer with an empty messageId', 'create', 'botInbox/new', (a) => inboxRow(a, { messageId: '' }), []);
cap('AI bots', 'Inbox pointer with an oversized messageId', 'create', 'botInbox/new', (a) => inboxRow(a, { messageId: 'x'.repeat(41) }), []);
cap('AI bots', 'Inbox pointer in somebody else\'s name', 'create', 'botInbox/new', (a) => inboxRow(a, { fromUid: 'u2' }), ['other']); // only u2 itself may write u2's name
cap('AI bots', 'Inbox pointer into a chat that is not mine', 'create', 'botInbox/new', (a) => inboxRow(a, { chatId: 'bot_01_u2' }), ['other']); // only u2 owns that chat
cap('AI bots', 'Inbox pointer with an unknown extra field', 'create', 'botInbox/new', (a) => inboxRow(a, { note: 'x' }), []);
cap('AI bots', 'LEGACY (phase 1): old client sends the text itself', 'create', 'botInbox/new', (a) => ({ fromUid: a.uid, botId: 'bot_01', text: 'hello', handled: false, chatId: pair(a.uid, 'bot_01'), createdAt: { $srv: 1 } }), N);
cap('AI bots', 'Send an inbox message to a non-bot', 'create', 'botInbox/new', (a) => inboxRow(a, { botId: 'u2', chatId: pair(a.uid, 'u2') }), []);
cap('AI bots', 'Send an inbox message already marked handled', 'create', 'botInbox/new', (a) => inboxRow(a, { handled: true }), []);
cap('AI bots', 'Mark an inbox message handled', 'update', 'botInbox/i_ptr', { handled: true, handledAt: { $srv: 1 } }, ['runner']);
cap('AI bots', 'Mark an OLD inbox row handled (text untouched, old runner code)', 'update', 'botInbox/i1', { handled: true, handledAt: { $srv: 1 }, skipped: 'daily-limit' }, ['runner']);
cap('AI bots', 'Blank the text of an old inbox row', 'update', 'botInbox/i1', { text: '', handled: true }, ['runner']);
cap('AI bots', 'Write a different text into an inbox row', 'update', 'botInbox/i1', { text: 'copy of the private message' }, []);
cap('AI bots', 'Put a text into a pointer row', 'update', 'botInbox/i_ptr', { text: 'copy of the private message' }, []);
cap('AI bots', 'Redirect an inbox row to another bot or chat', 'update', 'botInbox/i_ptr', { botId: 'bot_02' }, []);
cap('AI bots', 'Redirect an inbox row to another message', 'update', 'botInbox/i_ptr', { messageId: 'other' }, []);
cap('AI bots', 'Record a failed attempt (short code)', 'update', 'botInbox/i_ptr', { attempts: 2, lastError: 'http-503' }, ['runner']);
cap('AI bots', 'Record an unbounded number of attempts', 'update', 'botInbox/i_ptr', { attempts: 99 }, []);
cap('AI bots', 'Store a long free-text error in an inbox row', 'update', 'botInbox/i_ptr', { lastError: 'x'.repeat(200) }, []);
cap('AI bots', 'Delete an inbox row that was answered', 'delete', 'botInbox/i_done', null, ['super', 'runner']);
cap('AI bots', 'Delete a pending inbox row younger than 7 days', 'delete', 'botInbox/i_ptr', null, ['super']);
cap('AI bots', 'Delete a pending inbox row older than 7 days', 'delete', 'botInbox/i_old', null, ['super', 'runner']);
cap('AI bots', 'Write a bot activity log', 'create', 'botLogs/new', { botId: 'bot_01', kind: 'post', text: 'x', createdAt: { $srv: 1 } }, [...ADM, 'runner']);
cap('AI bots', 'Read bot activity logs', 'get', 'botLogs/bl1', null, STAFF);
cap('AI bots', 'Edit a bot activity log', 'update', 'botLogs/bl1', { text: 'changed' }, []);
cap('AI bots', 'Delete a bot activity log', 'delete', 'botLogs/bl1', null, ADM);
cap('AI bots', 'Read the runner state', 'get', 'botState/runner', null, ['runner']);
cap('AI bots', 'Write the runner state', 'update', 'botState/runner', { used: '{"bot_01":["en:0"]}' }, ['runner']);
const brain = (id, extra = {}) => ({ v: 1, botId: id, own: { recentFp: [], commented: [], used: [], posted: [], trivia: null }, people: {}, counters: { day: '', posts: 0 }, updatedAt: 2, ...extra });
cap('Smart bot memory', 'Read a pilot bot memory', 'get', 'botBrains/bot_01', null, ['runner', 'super']);
cap('Smart bot memory', 'Update a pilot bot memory (own document, valid shape)', 'update', 'botBrains/bot_01', brain('bot_01'), ['runner']);
cap('Smart bot memory', 'Create the memory of another pilot bot', 'create', 'botBrains/bot_17', brain('bot_17'), ['runner']);
cap('Smart bot memory', 'Create the memory of the third pilot bot', 'create', 'botBrains/bot_19', brain('bot_19'), ['runner']);
cap('Smart bot memory', 'Create a memory for a bot that is NOT a pilot', 'create', 'botBrains/bot_02', brain('bot_02'), []);
cap('Smart bot memory', 'Create a memory for a made-up id', 'create', 'botBrains/bot_99', brain('bot_99'), []);
cap('Smart bot memory', 'Write bot_17 memory labelled as bot_01 (id mismatch)', 'create', 'botBrains/bot_17', brain('bot_01'), []);
cap('Smart bot memory', 'Overwrite bot_01 memory labelled as bot_17 (id mismatch)', 'update', 'botBrains/bot_01', brain('bot_17'), []);
cap('Smart bot memory', 'Memory with an extra field (e.g. free text)', 'update', 'botBrains/bot_01', brain('bot_01', { note: 'private words' }), []);
cap('Smart bot memory', 'Memory with a wrong version number', 'update', 'botBrains/bot_01', brain('bot_01', { v: 2 }), []);
cap('Smart bot memory', 'Memory whose people is not a map', 'update', 'botBrains/bot_01', brain('bot_01', { people: ['u1'] }), []);
cap('Smart bot memory', 'Memory with more than 60 people', 'update', 'botBrains/bot_01', brain('bot_01', { people: Object.fromEntries(Array.from({ length: 61 }, (_, i) => ['user' + i, { n: 1 }])) }), []);
cap('Smart bot memory', 'Memory with exactly 60 people', 'update', 'botBrains/bot_01', brain('bot_01', { people: Object.fromEntries(Array.from({ length: 60 }, (_, i) => ['user' + i, { n: 1 }])) }), ['runner']);
cap('Smart bot memory', 'Delete a pilot bot memory (reset)', 'delete', 'botBrains/bot_01', null, ['super']);

// ---------------------------------------------------------------- status shown in the Admin panel (non-sensitive counters only)
const hb = (extra = {}) => ({ v: 1, day: '2026-11-16', runsToday: 4, failedToday: 0, consecutiveFailures: 0, botsOn: true, reads: 120, readsCap: 6000, quarantined: [], lastRunAt: { $srv: 1 }, updatedAt: { $srv: 1 }, ...extra });
const st = (id, extra = {}) => ({ v: 1, botId: id, day: '2026-11-16', posts: 1, comments: 2, reactions: 3, chats: 4, failures: 0, people: 5, bytes: 1200, health: 'ok', updatedAt: { $srv: 1 }, ...extra });
cap('Bot status', 'Read the runner heartbeat', 'get', 'botStatus/runner', null, [...STAFF, 'runner']);
cap('Bot status', 'Read the status of a pilot bot', 'get', 'botStatus/bot_01', null, STAFF);
cap('Bot status', 'Write the runner heartbeat', 'update', 'botStatus/runner', hb(), ['runner']);
cap('Bot status', 'Heartbeat with an extra field', 'update', 'botStatus/runner', hb({ note: 'free text' }), []);
cap('Bot status', 'Heartbeat with a wrong version', 'update', 'botStatus/runner', hb({ v: 2 }), []);
cap('Bot status', 'Heartbeat with a text where a number belongs', 'update', 'botStatus/runner', hb({ runsToday: 'many' }), []);
cap('Bot status', 'Heartbeat with a long error text (not a code)', 'update', 'botStatus/runner', hb({ lastError: 'x'.repeat(41) }), []);
cap('Bot status', 'Heartbeat naming more than three quarantined bots', 'update', 'botStatus/runner', hb({ quarantined: ['bot_01', 'bot_17', 'bot_19', 'bot_02'] }), []);
cap('Bot status', 'Write the status of a pilot bot', 'update', 'botStatus/bot_01', st('bot_01'), ['runner']);
cap('Bot status', 'Write the status of another pilot bot', 'create', 'botStatus/bot_17', st('bot_17'), ['runner']);
cap('Bot status', 'Status of a bot that is not a pilot', 'create', 'botStatus/bot_02', st('bot_02'), []);
cap('Bot status', 'Status labelled as another bot', 'update', 'botStatus/bot_01', st('bot_17'), []);
cap('Bot status', 'Status with an extra field (e.g. free text)', 'update', 'botStatus/bot_01', st('bot_01', { lastMessage: 'private words' }), []);
cap('Bot status', 'Status with an unknown health word', 'update', 'botStatus/bot_01', st('bot_01', { health: 'great' }), []);
cap('Bot status', 'Status with a text where a number belongs', 'update', 'botStatus/bot_01', st('bot_01', { posts: 'one' }), []);
cap('Bot status', 'Delete a bot status document', 'delete', 'botStatus/bot_01', null, ADM);

// ---------------------------------------------------------------- limits an admin can set (settings/global.pilotLimits)
const lim = (pilotLimits) => ({ botsEnabled: true, pilotLimits, updatedBy: 'x', updatedAt: { $srv: 1 } });
cap('Settings', 'Set valid pilot limits', 'update', 'settings/global', lim({ commentsPerDay: 3, reactionsPerDay: 5, dailyReads: 6000 }), ADM);
cap('Settings', 'Pilot limits at the exact upper bounds', 'update', 'settings/global', lim({ commentsPerDay: 6, reactionsPerDay: 10, dailyReads: 10000 }), ADM);
cap('Settings', 'Pilot limits at the exact lower bounds', 'update', 'settings/global', lim({ commentsPerDay: 0, reactionsPerDay: 0, dailyReads: 1000 }), ADM);
cap('Settings', 'Too many comments per day', 'update', 'settings/global', lim({ commentsPerDay: 7 }), []);
cap('Settings', 'Too many reactions per day', 'update', 'settings/global', lim({ reactionsPerDay: 11 }), []);
cap('Settings', 'A read budget above the free quota ceiling', 'update', 'settings/global', lim({ dailyReads: 10001 }), []);
cap('Settings', 'A read budget too small to work', 'update', 'settings/global', lim({ dailyReads: 999 }), []);
cap('Settings', 'A negative limit', 'update', 'settings/global', lim({ commentsPerDay: -1 }), []);
cap('Settings', 'A fractional limit', 'update', 'settings/global', lim({ commentsPerDay: 1.5 }), []);
cap('Settings', 'A text limit', 'update', 'settings/global', lim({ commentsPerDay: '3' }), []);
cap('Settings', 'A posts-per-day limit (does not exist: fixed at 1)', 'update', 'settings/global', lim({ postsPerDay: 5 }), []);
cap('Settings', 'Limits that are not a map', 'update', 'settings/global', lim([3]), []);
cap('AI bots', 'Read the runner registration', 'get', 'botRunners/run', null, ['runner']);
cap('AI bots', 'Register a new bot runner', 'create', 'botRunners/u1', { enabled: true }, []);

// ---------------------------------------------------------------- chats (bot replies)
cap('Chats', 'Open a chat between u1 and a bot', 'get', 'chats/c_bot', null, ['user', 'runner']);
cap('Chats', 'Open a chat between two people', 'get', 'chats/c_uu', null, ['user', 'other']);
cap('Chats', 'Read messages of the bot chat', 'get', 'chats/c_bot/messages/m1', null, ['user', 'runner']);
cap('Chats', 'Read messages between two people', 'get', 'chats/c_uu/messages/m1', null, ['user', 'other']);
cap('Chats', 'Reply as the bot in the bot chat WITHOUT the AI flag', 'create', 'chats/c_bot/messages/new', { uid: 'bot_01', text: 'Hello.', image: '', ai: false, createdAt: { $srv: 1 } }, []);
cap('Chats', 'Reply as the bot in the bot chat', 'create', 'chats/c_bot/messages/new', { uid: 'bot_01', text: 'Hello, I am an AI bot.', image: '', ai: true, createdAt: { $srv: 1 } }, ['runner']);
cap('Chats', 'Reply as a bot in a chat between two people', 'create', 'chats/c_uu/messages/new', { uid: 'bot_01', text: 'hi', createdAt: { $srv: 1 } }, []);
cap('Chats', 'Runner writes as u1 in the bot chat', 'create', 'chats/c_bot/messages/new', { uid: 'u1', text: 'hi' }, ['user']);
cap('Chats', 'Write a message in a chat between two people', 'create', 'chats/c_uu/messages/new', (a) => ({ uid: a.uid, text: 'hi', createdAt: { $srv: 1 } }), ['user', 'other']);
cap('Chats', 'Update the last-message preview of the bot chat', 'update', 'chats/c_bot', { lastMessage: { text: 'x', uid: 'bot_01' }, lastAt: { $srv: 1 } }, ['user', 'runner']);
cap('Chats', 'Update the preview of a chat between two people', 'update', 'chats/c_uu', { lastMessage: { text: 'x', uid: 'bot_01' }, lastAt: { $srv: 1 } }, ['user', 'other']);
cap('Notifications', 'Notify another user', 'create', 'notifications/new', (a) => ({ to: 'u2', from: a.uid, type: 'comment', read: false }), N.filter((x) => x !== 'other'));
cap('Notifications', 'Notify as an AI bot', 'create', 'notifications/new', { to: 'u1', from: 'bot_01', type: 'comment', read: false }, ['runner']);
cap('Notifications', 'Notify in somebody else\'s name', 'create', 'notifications/new', { to: 'u2', from: 'u1', type: 'comment', read: false }, ['user']);
cap('Notifications', 'Read, mark read and delete own notification', 'get', 'notifications/n1', null, ['user']);
cap('Notifications', 'Mark own notification as read', 'update', 'notifications/n1', { read: true }, ['user']);

// ---------------------------------------------------------------- reports and moderation of other content
const report = (a, extra = {}) => ({ kind: 'post', targetId: 'p1', targetUid: 'u1', reporterUid: a.uid, reason: 'Spam', details: 'x', status: 'open', createdAt: { $srv: 1 }, ...extra });
cap('Reports', 'File a report', 'create', 'reports/new', (a) => report(a), N);
cap('Reports', 'File a report in somebody else\'s name', 'create', 'reports/new', (a) => report(a, { reporterUid: 'u1' }), ['user']);
cap('Reports', 'File a report that is already resolved', 'create', 'reports/new', (a) => report(a, { status: 'resolved' }), []);
cap('Reports', 'Read a report', 'get', 'reports/r1', null, STAFF);
const resolve = (a, extra = {}) => ({ status: 'resolved', action: 'dismissed', resolvedBy: a.uid, resolvedAt: { $srv: 1 }, ...extra });
cap('Reports', 'Resolve or dismiss a report', 'update', 'reports/r1', (a) => resolve(a), STAFF);
cap('Reports', 'Resolve a report in somebody else\'s name', 'update', 'reports/r1', (a) => resolve(a, { resolvedBy: 'sup' }), ['super']);
cap('Reports', 'Edit other fields of a report', 'update', 'reports/r1', (a) => resolve(a, { targetUid: 'x' }), []);
cap('Reports', 'Delete a report', 'delete', 'reports/r1', null, ADM);
cap('Groups, reels, stories', 'Delete a group (owner u1)', 'delete', 'groups/g1', null, ['user', ...STAFF]);
cap('Groups, reels, stories', 'Delete a reel (owner u2)', 'delete', 'reels/rl1', null, ['other', ...STAFF]);
cap('Groups, reels, stories', 'Delete a story (owner u2)', 'delete', 'stories/s1', null, ['other', ...STAFF]);

export const CAPS = C;
