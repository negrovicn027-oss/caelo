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

// Rate Limit
const rateLimits = {};
app.use((req, res, next) => {
  const ip = req.ip; const now = Date.now();
  if (!rateLimits[ip]) rateLimits[ip] = [];
  rateLimits[ip] = rateLimits[ip].filter(t => now - t < 60000);
  if (rateLimits[ip].length > 150) return res.status(429).json({ error: 'Слишком много запросов' });
  rateLimits[ip].push(now); next();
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
const LOGS_FILE = path.join(DATA_DIR, 'logs.json'); // История действий

const loadJSON = (f, def) => { try { return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : def; } catch { return def; } };
const saveJSON = (f, d) => fs.writeFileSync(f, JSON.stringify(d, null, 2));

let users = loadJSON(USERS_FILE, {});
let posts = loadJSON(POSTS_FILE, []).map(p => ({ ...p, likes: p.likes || [], reposts: p.reposts || [], comments: p.comments || [], pinned: p.pinned || false }));
let messages = loadJSON(MSGS_FILE, []);
let notifications = loadJSON(NOTIFS_FILE, {});
let reports = loadJSON(REPORTS_FILE, []);
let logs = loadJSON(LOGS_FILE, []);

const MIME_EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'audio/mpeg': '.mp3'
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  // Не используем расширение, переданное пользователем.
  filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + (MIME_EXTENSIONS[file.mimetype] || '.bin'))
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024, files: 2, fields: 10, fieldSize: 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (MIME_EXTENSIONS[file.mimetype]) cb(null, true);
    else cb(new Error('Недопустимый тип файла'));
  }
});

// MIME-заголовок присылает клиент, поэтому дополнительно проверяем сигнатуру содержимого.
function hasValidFileSignature(file) {
  const fd = fs.openSync(file.path, 'r');
  const header = Buffer.alloc(16);
  let bytesRead;
  try { bytesRead = fs.readSync(fd, header, 0, header.length, 0); }
  finally { fs.closeSync(fd); }
  const b = header.subarray(0, bytesRead);
  switch (file.mimetype) {
    case 'image/jpeg': return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'image/png': return b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/gif': return b.length >= 6 && (b.subarray(0, 6).toString('ascii') === 'GIF87a' || b.subarray(0, 6).toString('ascii') === 'GIF89a');
    case 'video/mp4': return b.length >= 8 && b.subarray(4, 8).toString('ascii') === 'ftyp';
    case 'audio/mpeg': return b.length >= 3 && (b.subarray(0, 3).toString('ascii') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0));
    default: return false;
  }
}

function validateUploadedFiles(req, res, next) {
  const files = [
    ...(req.file ? [req.file] : []),
    ...Object.values(req.files || {}).flat()
  ];
  for (const file of files) {
    if (!hasValidFileSignature(file)) {
      for (const uploaded of files) {
        try { fs.unlinkSync(uploaded.path); } catch {}
      }
      return res.status(400).json({ error: 'Содержимое файла не соответствует заявленному типу' });
    }
  }
  next();
}

const OWNER_USER = process.env.OWNER_USER || 'owner';
const OWNER_PASS = process.env.OWNER_PASS || crypto.randomBytes(8).toString('hex');
if (!users[OWNER_USER]) {
  users[OWNER_USER] = {
    username: OWNER_USER, passwordHash: bcrypt.hashSync(OWNER_PASS, 10),
    role: 'owner', createdAt: Date.now(),
    banned: false, color: '#f85149', isPremium: true, isVerified: true, avatar: null, cover: null, bio: 'Создатель Caelo', lastSeen: Date.now(),
    followers: [], following: [], isPrivate: false, accessKey: null
  };
  saveJSON(USERS_FILE, users);
}

const ROLE_LEVELS = { owner: 5, head_admin: 4, admin: 3, moderator: 2, event_moderator: 1, user: 0 };
const TOKEN_TTL = 7 * 24 * 60 * 60 * 1000;
const makeToken = () => crypto.randomBytes(32).toString('hex');
const makeAccessKey = () => 'caelo_' + crypto.randomBytes(24).toString('hex');

// Запись логов
const addLog = (admin, action, target, details) => {
  logs.unshift({ id: crypto.randomBytes(4).toString('hex'), admin, action, target, details, date: Date.now() });
  if (logs.length > 100) logs.pop();
  saveJSON(LOGS_FILE, logs);
};

function findUserByToken(token) {
  if (!token) return null;
  const now = Date.now();
  for (const name in users) {
    const u = users[name];
    if (u.token === token) {
      if (!u.tokenExpiry || u.tokenExpiry < now) return null;
      u.lastSeen = Date.now();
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
  req.user = user; next();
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
  if (u.banned) {
    if (u.banUntil === null || u.banUntil === undefined || u.banUntil > Date.now()) {
      return res.status(403).json({ error: 'Забанен', banReason: u.banReason, banUntil: u.banUntil });
    }
    // Срок временной блокировки истёк — снимаем её при следующем входе.
    u.banned = false;
    u.banUntil = null;
    u.banReason = null;
  }
  u.token = makeToken(); u.tokenExpiry = Date.now() + TOKEN_TTL; u.lastSeen = Date.now();
  saveJSON(USERS_FILE, users);
  res.json({ token: u.token, user: publicUser(u) });
});

app.get('/api/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

// --- POSTS ---
app.get('/api/posts', auth, (req, res) => {
  const enriched = posts.map(p => {
    const a = users[p.author] || {};
    return { ...p, authorColor: a.color, isVerified: a.isVerified, isPremium: a.isPremium, avatar: a.avatar, likedByMe: p.likes.includes(req.user.username), repostedByMe: p.reposts.includes(req.user.username), likeCount: p.likes.length, repostCount: p.reposts.length, commentCount: p.comments.length };
  }).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.createdAt - a.createdAt);
  res.json({ posts: enriched });
});

app.post('/api/posts', auth, upload.single('media'), validateUploadedFiles, (req, res) => {
  const { text } = req.body;
  if (!text && !req.file) return res.status(400).json({ error: 'Пусто' });
  const p = { id: crypto.randomBytes(8).toString('hex'), author: req.user.username, text: text || '', mediaUrl: req.file ? '/uploads/' + req.file.filename : null, mediaType: req.file ? req.file.mimetype.split('/')[0] : null, createdAt: Date.now(), likes: [], reposts: [], comments: [], pinned: false };
  posts.unshift(p); saveJSON(POSTS_FILE, posts); res.json({ post: p });
});

app.delete('/api/posts/:id', auth, (req, res) => {
  const idx = posts.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Нет поста' });
  const isAuthor = posts[idx].author === req.user.username;
  const isMod = (ROLE_LEVELS[req.user.role] || 0) >= 2;
  if (!isAuthor && !isMod) return res.status(403).json({ error: 'Нет прав' });
  if (!isAuthor && isMod) addLog(req.user.username, 'DELETE_POST', posts[idx].author, `Удален пост ID: ${req.params.id}`);
  posts.splice(idx, 1); saveJSON(POSTS_FILE, posts); res.json({ ok: true });
});

// --- PROFILE & MESSENGER ---
app.post('/api/user/update', auth, upload.fields([{ name: 'avatar', maxCount: 1 }, { name: 'cover', maxCount: 1 }]), validateUploadedFiles, (req, res) => {
  if (req.files['avatar']) req.user.avatar = '/uploads/' + req.files['avatar'][0].filename;
  if (req.files['cover']) req.user.cover = '/uploads/' + req.files['cover'][0].filename;
  if (req.body.bio !== undefined) req.user.bio = req.body.bio.slice(0, 200);
  if (req.body.isPrivate !== undefined) req.user.isPrivate = req.body.isPrivate === 'true';
  saveJSON(USERS_FILE, users);
  res.json({ ok: true, user: publicUser(req.user) });
});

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

app.delete('/api/messages/:username', auth, (req, res) => {
  const other = req.params.username;
  messages = messages.filter(m => !((m.from === req.user.username && m.to === other) || (m.from === other && m.to === req.user.username)));
  saveJSON(MSGS_FILE, messages);
  res.json({ ok: true });
});

// --- REPORTS & ADMIN ---
app.post('/api/reports', auth, (req, res) => {
  const { type, target, reason } = req.body;
  if (!type || !target || !reason) return res.status(400).json({ error: 'Заполните все поля' });
  reports.push({ id: crypto.randomBytes(4).toString('hex'), type, target, reason, reporter: req.user.username, date: Date.now(), status: 'pending' });
  saveJSON(REPORTS_FILE, reports); res.json({ ok: true });
});

app.get('/api/admin/data', auth, requireRole('moderator'), (req, res) => {
  const online = Object.values(users).filter(u => Date.now() - u.lastSeen < 300000).length;
  res.json({ 
    stats: { users: Object.keys(users).length, posts: posts.length, reports: reports.filter(r => r.status === 'pending').length, online },
    reports: reports.filter(r => r.status === 'pending'),
    users: Object.values(users).map(publicUser),
    logs: logs
  });
});

app.post('/api/admin/reports/:id', auth, requireRole('moderator'), (req, res) => {
  const r = reports.find(x => x.id === req.params.id);
  if (r) { r.status = 'resolved'; saveJSON(REPORTS_FILE, reports); addLog(req.user.username, 'RESOLVE_REPORT', r.target, `Жалоба на ${r.type} решена`); res.json({ ok: true }); } 
  else res.status(404).json({ error: 'Нет' });
});

app.post('/api/admin/ban', auth, requireRole('moderator'), (req, res) => {
  const t = users[req.body.username];
  if (!t || t.username === req.user.username || t.username === OWNER_USER) return res.status(403).json({ error: 'Нельзя забанить этого пользователя' });
  if ((ROLE_LEVELS[t.role] || 0) >= (ROLE_LEVELS[req.user.role] || 0)) return res.status(403).json({ error: 'Нельзя банить равного или выше' });
  
  t.banned = true; t.banReason = req.body.reason; t.banUntil = req.body.duration === 'permanent' ? null : Date.now() + Number(req.body.duration) * 3600000;
  t.token = null; saveJSON(USERS_FILE, users);
  addLog(req.user.username, 'BAN', t.username, `Причина: ${req.body.reason}`);
  res.json({ ok: true });
});

app.post('/api/admin/unban', auth, requireRole('moderator'), (req, res) => {
  const t = users[req.body.username];
  if (!t) return res.status(404).json({ error: 'Пользователь не найден' });
  if (t.username === OWNER_USER || t.username === req.user.username ||
      (ROLE_LEVELS[t.role] || 0) >= (ROLE_LEVELS[req.user.role] || 0)) {
    return res.status(403).json({ error: 'Нельзя снять блокировку с этого пользователя' });
  }
  t.banned = false;
  t.banUntil = null;
  t.banReason = null;
  saveJSON(USERS_FILE, users);
  addLog(req.user.username, 'UNBAN', t.username, 'Разбанен');
  res.json({ ok: true });
});

app.post('/api/admin/set-role', auth, requireRole('admin'), (req, res) => {
  const t = users[req.body.username];
  const allowedRoles = ['user', 'moderator', 'admin'];
  if (!t || t.username === req.user.username || t.username === OWNER_USER) return res.status(403).json({ error: 'Нельзя изменить роль' });
  if (!allowedRoles.includes(req.body.role)) return res.status(400).json({ error: 'Недопустимая роль' });
  if ((ROLE_LEVELS[t.role] || 0) >= (ROLE_LEVELS[req.user.role] || 0) || (ROLE_LEVELS[req.body.role] || 0) >= (ROLE_LEVELS[req.user.role] || 0)) return res.status(403).json({ error: 'Нет прав' });
  addLog(req.user.username, 'SET_ROLE', t.username, `Выдана роль: ${req.body.role}`);
  t.role = req.body.role; saveJSON(USERS_FILE, users); res.json({ ok: true });
});

function canManageAccount(actor, target) {
  return !!target && target.username !== actor.username &&
    target.username !== OWNER_USER &&
    (ROLE_LEVELS[target.role] || 0) < (ROLE_LEVELS[actor.role] || 0);
}

app.post('/api/admin/toggle-premium', auth, requireRole('admin'), (req, res) => {
  const t = users[req.body.username];
  if (!t) return res.status(404).json({ error: 'Пользователь не найден' });
  if (!canManageAccount(req.user, t)) return res.status(403).json({ error: 'Недостаточно прав для изменения этого аккаунта' });
  t.isPremium = !t.isPremium;
  saveJSON(USERS_FILE, users);
  addLog(req.user.username, 'TOGGLE_PREMIUM', t.username, t.isPremium ? 'Выдан' : 'Снят');
  res.json({ ok: true, isPremium: t.isPremium });
});

app.post('/api/admin/toggle-verified', auth, requireRole('admin'), (req, res) => {
  const t = users[req.body.username];
  if (!t) return res.status(404).json({ error: 'Пользователь не найден' });
  if (!canManageAccount(req.user, t)) return res.status(403).json({ error: 'Недостаточно прав для изменения этого аккаунта' });
  t.isVerified = !t.isVerified;
  saveJSON(USERS_FILE, users);
  addLog(req.user.username, 'TOGGLE_VERIFIED', t.username, t.isVerified ? 'Выдана' : 'Снята');
  res.json({ ok: true, isVerified: t.isVerified });
});

// Дополнительные роуты для лайков и комментов (сокращены для читаемости, но они есть)
app.post('/api/posts/:id/like', auth, (req, res) => { const p = posts.find(p => p.id === req.params.id); if(p){ const i=p.likes.indexOf(req.user.username); if(i===-1)p.likes.push(req.user.username); else p.likes.splice(i,1); saveJSON(POSTS_FILE,posts); res.json({liked:i===-1,count:p.likes.length}); }});
app.post('/api/posts/:id/comments', auth, (req, res) => { const p = posts.find(p => p.id === req.params.id); if(p&&req.body.text){ const c={id:crypto.randomBytes(4).toString('hex'),author:req.user.username,text:req.body.text,createdAt:Date.now()}; p.comments.push(c); saveJSON(POSTS_FILE,posts); res.json({comment:c}); }});
app.get('/api/posts/:id/comments', auth, (req, res) => { const p = posts.find(p => p.id === req.params.id); if(p) res.json({comments:p.comments}); else res.status(404).json({error:'Нет'}); });
app.post('/api/posts/:id/repost', auth, (req, res) => { const p = posts.find(p => p.id === req.params.id); if(p){ const i=p.reposts.indexOf(req.user.username); if(i===-1)p.reposts.push(req.user.username); else p.reposts.splice(i,1); saveJSON(POSTS_FILE,posts); res.json({reposted:i===-1,count:p.reposts.length}); }});

// Единый обработчик ошибок Multer и неожиданных ошибок API.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({ error: status === 413 ? 'Файл слишком большой (максимум 15 MB)' : 'Ошибка загрузки файла' });
  }
  if (err) return res.status(400).json({ error: err.message || 'Некорректный запрос' });
  next();
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log(`[caelo] Server on ${PORT}`));
