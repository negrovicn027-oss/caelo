const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const multer = require('multer');

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// --- БАЗОВАЯ ЗАЩИТА (Rate Limit) ---
const rateLimits = {};
app.use((req, res, next) => {
  const ip = req.ip;
  const now = Date.now();
  if (!rateLimits[ip]) rateLimits[ip] = [];
  rateLimits[ip] = rateLimits[ip].filter(t => now - t < 60000); // 1 минута
  if (rateLimits[ip].length > 150) return res.status(429).json({ error: 'Слишком много запросов' });
  rateLimits[ip].push(now);
  next();
});

const PUBLIC_DIR = path.join(__dirname, 'public');
app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));

app.get('/', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
app.get('/profile', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'profile.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));
app.get('/messages', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'messages.html')));

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
app.use('/uploads', express.static(UPLOADS_DIR));

const USERS_FILE = path.join(DATA_DIR, 'users.json');
const POSTS_FILE = path.join(DATA_DIR, 'posts.json');
const MSGS_FILE = path.join(DATA_DIR, 'messages.json');
const NOTIFS_FILE = path.join(DATA_DIR, 'notifications.json');
const REPORTS_FILE = path.join(DATA_DIR, 'reports.json');

const loadJSON = (f, def) => { try { return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : def; } catch { return def; } };
const saveJSON = (f, d) => fs.writeFileSync(f, JSON.stringify(d, null, 2));

let users = loadJSON(USERS_FILE, {});
let posts = loadJSON(POSTS_FILE, []).map(p => ({ ...p, likes: p.likes || [], reposts: p.reposts || [], comments: p.comments || [], pinned: p.pinned || false }));
let messages = loadJSON(MSGS_FILE, []);
let notifications = loadJSON(NOTIFS_FILE, {});
let reports = loadJSON(REPORTS_FILE, []);

// --- Multer с проверкой MIME ---
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + path.extname(file.originalname))
});
const upload = multer({ 
  storage, 
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/gif', 'video/mp4', 'audio/mpeg'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Недопустимый тип файла'));
  }
});

const OWNER_USER = process.env.OWNER_USER || 'owner';
const OWNER_PASS = process.env.OWNER_PASS || crypto.randomBytes(8).toString('hex');
users[OWNER_USER] = {
  username: OWNER_USER, passwordHash: bcrypt.hashSync(OWNER_PASS, 10),
  role: 'owner', createdAt: users[OWNER_USER] ? users[OWNER_USER].createdAt : Date.now(),
  banned: false, color: '#f85149', isPremium: true, isVerified: true, avatar: null, cover: null, bio: 'Создатель Caelo', lastSeen: Date.now(),
  followers: [], following: [], isPrivate: false, accessKey: users[OWNER_USER] ? users[OWNER_USER].accessKey : null
};
saveJSON(USERS_FILE, users);

const ROLE_LEVELS = { owner: 5, head_admin: 4, admin: 3, moderator: 2, event_moderator: 1, user: 0 };
const TOKEN_TTL = 7 * 24 * 60 * 60 * 1000;
const makeToken = () => crypto.randomBytes(32).toString('hex');
const makeAccessKey = () => 'caelo_' + crypto.randomBytes(24).toString('hex');

function findUserByToken(token) {
  if (!token) return null;
  const now = Date.now();
  for (const name in users) {
    const u = users[name];
    if (u.token === token) {
      if (!u.tokenExpiry || u.tokenExpiry < now) return null;
      u.lastSeen = Date.now(); // Обновляем онлайн
      return u;
    }
  }
  return null;
}

function auth(req, res, next) {
  const raw = req.headers.authorization || '';
  const token = raw.replace(/^Bearer\s+/i, '') || req.query.token;
  const user = findUserByToken(token);
  if (!user) return res.status(401).json({ error: 'Не авторизован' });
  if (user.banned) return res.status(403).json({ error: 'Вы забанены', banReason: user.banReason, banUntil: user.banUntil });
  req.user = user;
  next();
}

const requireRole = (minRole) => (req, res, next) => {
  if ((ROLE_LEVELS[req.user.role] || 0) < (ROLE_LEVELS[minRole] || 99)) return res.status(403).json({ error: 'Нет прав' });
  next();
};

const publicUser = (u) => ({ 
  username: u.username, role: u.role, color: u.color, isPremium: !!u.isPremium, isVerified: !!u.isVerified,
  avatar: u.avatar, cover: u.cover, bio: u.bio, lastSeen: u.lastSeen, followers: u.followers || [], following: u.following || []
});

const sendNotif = (to, from, type, postId = null, text = '') => {
  if (!notifications[to]) notifications[to] = [];
  notifications[to].unshift({ id: crypto.randomBytes(4).toString('hex'), from, type, postId, text, read: false, date: Date.now() });
  if (notifications[to].length > 50) notifications[to].pop();
  saveJSON(NOTIFS_FILE, notifications);
};

// --- AUTH ---
app.post('/api/register', async (req, res) => {
  const { username, password } = req.body;
  const name = username ? username.trim() : '';
  if (name.length < 3 || password.length < 6) return res.status(400).json({ error: 'Логин > 3, пароль > 6' });
  if (users[name]) return res.status(400).json({ error: 'Занято' });
  const token = makeToken();
  users[name] = { username: name, passwordHash: await bcrypt.hash(password, 10), role: 'user', createdAt: Date.now(), banned: false, color: '#e6edf3', isPremium: false, isVerified: false, avatar: null, cover: null, bio: '', followers: [], following: [], lastSeen: Date.now(), token, tokenExpiry: Date.now() + TOKEN_TTL, accessKey: null };
  saveJSON(USERS_FILE, users);
  res.json({ token, user: publicUser(users[name]) });
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;
  const u = users[username ? username.trim() : ''];
  if (!u || !(await bcrypt.compare(password, u.passwordHash))) return res.status(400).json({ error: 'Неверные данные' });
  if (u.banned && u.banUntil > Date.now()) return res.status(403).json({ error: 'Забанен', banReason: u.banReason, banUntil: u.banUntil });
  u.token = makeToken(); u.tokenExpiry = Date.now() + TOKEN_TTL; u.lastSeen = Date.now();
  saveJSON(USERS_FILE, users);
  res.json({ token: u.token, user: publicUser(u) });
});

app.get('/api/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

app.delete('/api/user/delete', auth, (req, res) => {
  const username = req.user.username;
  if (username === OWNER_USER) return res.status(403).json({ error: 'Нельзя удалить аккаунт создателя' });
  delete users[username];
  posts = posts.filter(p => p.author !== username);
  messages = messages.filter(m => m.from !== username && m.to !== username);
  saveJSON(USERS_FILE, users);
  saveJSON(POSTS_FILE, posts);
  saveJSON(MSGS_FILE, messages);
  res.json({ ok: true });
});

// --- NOTIFICATIONS & SEARCH ---
app.get('/api/notifications', auth, (req, res) => res.json({ notifications: notifications[req.user.username] || [] }));
app.post('/api/notifications/read', auth, (req, res) => {
  if (notifications[req.user.username]) { notifications[req.user.username].forEach(n => n.read = true); saveJSON(NOTIFS_FILE, notifications); }
  res.json({ ok: true });
});
app.get('/api/search', auth, (req, res) => {
  const q = (req.query.q || '').toLowerCase();
  const found = Object.values(users).filter(u => u.username.toLowerCase().includes(q)).map(publicUser).slice(0, 10);
  res.json({ users: found });
});

// --- POSTS ---
app.get('/api/posts', auth, (req, res) => {
  const enriched = posts.map(p => {
    const a = users[p.author] || {};
    return { ...p, authorColor: a.color, isVerified: a.isVerified, isPremium: a.isPremium, avatar: a.avatar, likedByMe: p.likes.includes(req.user.username), repostedByMe: p.reposts.includes(req.user.username), likeCount: p.likes.length, repostCount: p.reposts.length, commentCount: p.comments.length };
  }).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.createdAt - a.createdAt);
  res.json({ posts: enriched });
});

app.post('/api/posts', auth, upload.single('media'), (req, res) => {
  const { text } = req.body;
  if (!text && !req.file) return res.status(400).json({ error: 'Пусто' });
  const p = { id: crypto.randomBytes(8).toString('hex'), author: req.user.username, text: text || '', mediaUrl: req.file ? '/uploads/' + req.file.filename : null, mediaType: req.file ? req.file.mimetype.split('/')[0] : null, createdAt: Date.now(), likes: [], reposts: [], comments: [], pinned: false };
  posts.unshift(p); saveJSON(POSTS_FILE, posts); res.json({ post: p });
});

app.delete('/api/posts/:id', auth, (req, res) => {
  const idx = posts.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Нет поста' });
  if (posts[idx].author !== req.user.username && (ROLE_LEVELS[req.user.role] || 0) < 2) return res.status(403).json({ error: 'Нет прав' });
  posts.splice(idx, 1); saveJSON(POSTS_FILE, posts); res.json({ ok: true });
});

app.post('/api/posts/:id/pin', auth, requireRole('moderator'), (req, res) => {
  const p = posts.find(p => p.id === req.params.id);
  if (p) { p.pinned = !p.pinned; saveJSON(POSTS_FILE, posts); res.json({ ok: true }); } else res.status(404).json({ error: 'Нет' });
});

app.post('/api/posts/:id/like', auth, (req, res) => {
  const p = posts.find(p => p.id === req.params.id);
  if (!p) return res.status(404).json({ error: 'Нет' });
  const i = p.likes.indexOf(req.user.username);
  if (i === -1) { p.likes.push(req.user.username); sendNotif(p.author, req.user.username, 'like', p.id); } else p.likes.splice(i, 1);
  saveJSON(POSTS_FILE, posts); res.json({ liked: i === -1, count: p.likes.length });
});

app.post('/api/posts/:id/repost', auth, (req, res) => {
  const p = posts.find(p => p.id === req.params.id);
  if (!p) return res.status(404).json({ error: 'Нет' });
  const i = p.reposts.indexOf(req.user.username);
  if (i === -1) { p.reposts.push(req.user.username); sendNotif(p.author, req.user.username, 'repost', p.id); } else p.reposts.splice(i, 1);
  saveJSON(POSTS_FILE, posts); res.json({ reposted: i === -1, count: p.reposts.length });
});

app.get('/api/posts/:id/comments', auth, (req, res) => {
  const p = posts.find(p => p.id === req.params.id);
  if (!p) return res.status(404).json({ error: 'Нет' });
  res.json({ comments: p.comments.map(c => ({ ...c, authorColor: users[c.author]?.color || '#fff', avatar: users[c.author]?.avatar })) });
});

app.post('/api/posts/:id/comments', auth, (req, res) => {
  const p = posts.find(p => p.id === req.params.id);
  if (!p || !req.body.text) return res.status(400).json({ error: 'Ошибка' });
  const c = { id: crypto.randomBytes(4).toString('hex'), author: req.user.username, text: req.body.text.trim().slice(0, 500), createdAt: Date.now() };
  p.comments.push(c); saveJSON(POSTS_FILE, posts);
  sendNotif(p.author, req.user.username, 'comment', p.id, c.text.slice(0, 50));
  res.json({ comment: c });
});

// --- PROFILE & FOLLOWS ---
app.post('/api/user/update', auth, upload.fields([{ name: 'avatar', maxCount: 1 }, { name: 'cover', maxCount: 1 }]), (req, res) => {
  if (req.files['avatar']) req.user.avatar = '/uploads/' + req.files['avatar'][0].filename;
  if (req.files['cover']) req.user.cover = '/uploads/' + req.files['cover'][0].filename;
  if (req.body.bio !== undefined) req.user.bio = req.body.bio.slice(0, 200);
  if (req.body.isPrivate !== undefined) req.user.isPrivate = req.body.isPrivate === 'true';
  saveJSON(USERS_FILE, users);
  res.json({ ok: true, user: publicUser(req.user) });
});

app.post('/api/user/:username/follow', auth, (req, res) => {
  const target = users[req.params.username];
  if (!target || target.username === req.user.username) return res.status(400).json({ error: 'Ошибка' });
  if (!req.user.following.includes(target.username)) {
    req.user.following.push(target.username);
    target.followers.push(req.user.username);
    sendNotif(target.username, req.user.username, 'follow');
  } else {
    req.user.following = req.user.following.filter(u => u !== target.username);
    target.followers = target.followers.filter(u => u !== req.user.username);
  }
  saveJSON(USERS_FILE, users);
  res.json({ ok: true, following: req.user.following.includes(target.username), count: target.followers.length });
});

app.get('/api/user/access-key', auth, (req, res) => res.json({ accessKey: req.user.accessKey || null }));
app.post('/api/user/access-key', auth, (req, res) => {
  req.user.accessKey = makeAccessKey();
  saveJSON(USERS_FILE, users);
  res.json({ ok: true, accessKey: req.user.accessKey });
});

// --- REPORTS ---
app.post('/api/reports', auth, (req, res) => {
  const { type, target, reason } = req.body;
  if (!type || !target || !reason) return res.status(400).json({ error: 'Заполните все поля' });
  reports.push({ id: crypto.randomBytes(4).toString('hex'), type, target, reason, reporter: req.user.username, date: Date.now(), status: 'pending' });
  saveJSON(REPORTS_FILE, reports);
  res.json({ ok: true });
});

app.get('/api/admin/reports', auth, requireRole('moderator'), (req, res) => res.json({ reports }));
app.post('/api/admin/reports/:id', auth, requireRole('moderator'), (req, res) => {
  const r = reports.find(x => x.id === req.params.id);
  if (r) { r.status = 'resolved'; saveJSON(REPORTS_FILE, reports); res.json({ ok: true }); } else res.status(404).json({ error: 'Нет' });
});

// --- ADMIN ---
app.get('/api/admin/stats', auth, requireRole('moderator'), (req, res) => {
  res.json({ users: Object.keys(users).length, posts: posts.length, reports: reports.filter(r => r.status === 'pending').length, online: Object.values(users).filter(u => Date.now() - u.lastSeen < 300000).length });
});

app.get('/api/admin/users', auth, requireRole('moderator'), (req, res) => res.json({ users: Object.values(users).map(publicUser) }));
app.post('/api/admin/ban', auth, requireRole('moderator'), (req, res) => {
  const t = users[req.body.username];
  if (!t || t.username === req.user.username || (ROLE_LEVELS[t.role] || 0) >= (ROLE_LEVELS[req.user.role] || 0)) return res.status(403).json({ error: 'Нет прав' });
  t.banned = true; t.banReason = req.body.reason; t.banUntil = req.body.duration === 'permanent' ? null : Date.now() + Number(req.body.duration) * 3600000;
  t.token = null; saveJSON(USERS_FILE, users); res.json({ ok: true });
});
app.post('/api/admin/unban', auth, requireRole('moderator'), (req, res) => { const t = users[req.body.username]; if (t) { t.banned = false; t.banUntil = null; saveJSON(USERS_FILE, users); } res.json({ ok: true }); });
app.post('/api/admin/set-role', auth, requireRole('admin'), (req, res) => {
  const t = users[req.body.username];
  if (!t || t.username === req.user.username || (ROLE_LEVELS[t.role] || 0) >= (ROLE_LEVELS[req.user.role] || 0)) return res.status(403).json({ error: 'Нет прав' });
  t.role = req.body.role; saveJSON(USERS_FILE, users); res.json({ ok: true });
});
app.post('/api/admin/toggle-premium', auth, requireRole('admin'), (req, res) => { const t = users[req.body.username]; if (t) { t.isPremium = !t.isPremium; saveJSON(USERS_FILE, users); } res.json({ ok: true }); });
app.post('/api/admin/toggle-verified', auth, requireRole('admin'), (req, res) => { const t = users[req.body.username]; if (t) { t.isVerified = !t.isVerified; saveJSON(USERS_FILE, users); } res.json({ ok: true }); });

// --- MESSENGER (Восстановлено) ---
app.get('/api/users', auth, (req, res) => {
  res.json({ users: Object.values(users).filter(u => u.username !== req.user.username).map(publicUser) });
});
app.get('/api/messages/:username', auth, (req, res) => {
  const other = req.params.username;
  if (!users[other] && other !== req.user.username) return res.status(404).json({ error: 'Нет юзера' });
  res.json({ messages: messages.filter(m => (m.from === req.user.username && m.to === other) || (m.from === other && m.to === req.user.username)).sort((a, b) => a.timestamp - b.timestamp) });
});
app.post('/api/messages', auth, (req, res) => {
  const { to, text } = req.body;
  if (!text || !users[to]) return res.status(400).json({ error: 'Ошибка' });
  const msg = { id: crypto.randomBytes(8).toString('hex'), from: req.user.username, to, text: text.slice(0, 1000), timestamp: Date.now() };
  messages.push(msg); saveJSON(MSGS_FILE, messages);
  sendNotif(to, req.user.username, 'message', null, text.slice(0, 30));
  res.json({ ok: true, msg });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log(`[caelo] Server on ${PORT}`));
