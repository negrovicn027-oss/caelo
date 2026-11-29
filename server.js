const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const multer = require('multer');

const app = express();
app.use(cors());
app.use(express.json());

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

function loadJSON(file, fallback) {
  try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback; }
  catch { return fallback; }
}
function saveJSON(file, data) { fs.writeFileSync(file, JSON.stringify(data, null, 2)); }

let users = loadJSON(USERS_FILE, {});
let posts = loadJSON(POSTS_FILE, []);
let messages = loadJSON(MSGS_FILE, []);

// Миграция старых постов
posts = posts.map(p => ({ ...p, likes: p.likes || [], reposts: p.reposts || [], comments: p.comments || [] }));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + path.extname(file.originalname))
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } });

const OWNER_USER = process.env.OWNER_USER || 'owner';
const OWNER_PASS = process.env.OWNER_PASS || crypto.randomBytes(8).toString('hex');
users[OWNER_USER] = {
  username: OWNER_USER, passwordHash: bcrypt.hashSync(OWNER_PASS, 10),
  role: 'owner', createdAt: users[OWNER_USER] ? users[OWNER_USER].createdAt : Date.now(),
  banned: false, color: '#f85149', isPremium: true, isVerified: true,
  avatar: users[OWNER_USER] ? users[OWNER_USER].avatar : null,
  accessKey: users[OWNER_USER] ? users[OWNER_USER].accessKey : null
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
  if (user.banned) {
    if (user.banUntil === null || user.banUntil > Date.now()) {
      return res.status(403).json({ error: 'Вы забанены', banReason: user.banReason || 'Причина не указана', banUntil: user.banUntil });
    } else {
      user.banned = false; user.banUntil = null; user.banReason = null;
      saveJSON(USERS_FILE, users);
    }
  }
  req.user = user;
  next();
}

function requireRole(minRole) {
  return (req, res, next) => {
    if ((ROLE_LEVELS[req.user.role] || 0) < (ROLE_LEVELS[minRole] || 99)) return res.status(403).json({ error: 'Недостаточно прав' });
    next();
  };
}

function publicUser(u) {
  return { 
    username: u.username, role: u.role, createdAt: u.createdAt, 
    banned: !!u.banned, color: u.color || '#e6edf3', 
    isPremium: !!u.isPremium, isVerified: !!u.isVerified,
    avatar: u.avatar || null, banUntil: u.banUntil, banReason: u.banReason
  };
}

app.post('/api/register', async (req, res) => {
  const { username, password } = req.body || {};
  const name = username ? username.trim() : '';
  if (name.length < 3 || name.length > 20) return res.status(400).json({ error: 'Имя 3–20 символов' });
  if (!/^[a-zA-Z0-9_.-]+$/.test(name)) return res.status(400).json({ error: 'Только буквы, цифры, _ . -' });
  if (password.length < 6) return res.status(400).json({ error: 'Пароль минимум 6 символов' });
  if (users[name]) return res.status(400).json({ error: 'Пользователь уже существует' });

  const token = makeToken();
  users[name] = { 
    username: name, passwordHash: await bcrypt.hash(password, 10), role: 'user', 
    createdAt: Date.now(), banned: false, color: '#e6edf3', isPremium: false, isVerified: false,
    avatar: null, token, tokenExpiry: Date.now() + TOKEN_TTL,
    accessKey: null
  };
  saveJSON(USERS_FILE, users);
  res.json({ token, user: publicUser(users[name]) });
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body || {};
  const u = users[username ? username.trim() : ''];
  if (!u || !(await bcrypt.compare(password, u.passwordHash))) return res.status(400).json({ error: 'Неверный логин или пароль' });
  if (u.banned) {
    if (u.banUntil === null || u.banUntil > Date.now()) return res.status(403).json({ error: 'Вы забанены', banReason: u.banReason, banUntil: u.banUntil });
    else { u.banned = false; u.banUntil = null; u.banReason = null; }
  }
  u.token = makeToken();
  u.tokenExpiry = Date.now() + TOKEN_TTL;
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

// POSTS с лайками, репостами, комментами
app.get('/api/posts', auth, (req, res) => {
  const enrichedPosts = posts.map(p => {
    const author = users[p.author] || {};
    return { 
      ...p, 
      authorColor: author.color || '#e6edf3', 
      isVerified: !!author.isVerified, 
      isPremium: !!author.isPremium, 
      avatar: author.avatar || null,
      likedByMe: p.likes.includes(req.user.username),
      repostedByMe: p.reposts.includes(req.user.username),
      likeCount: p.likes.length,
      repostCount: p.reposts.length,
      commentCount: p.comments.length
    };
  });
  res.json({ posts: enrichedPosts });
});

app.post('/api/posts', auth, upload.single('media'), (req, res) => {
  const { text } = req.body || {};
  if ((!text || !text.trim()) && !req.file) return res.status(400).json({ error: 'Пустой пост' });
  const p = { 
    id: crypto.randomBytes(8).toString('hex'), author: req.user.username, 
    text: text ? text.trim().slice(0, 2000) : '', 
    mediaUrl: req.file ? '/uploads/' + req.file.filename : null,
    mediaType: req.file ? req.file.mimetype.split('/')[0] : null, 
    createdAt: Date.now(),
    likes: [], reposts: [], comments: []
  };
  posts.unshift(p);
  saveJSON(POSTS_FILE, posts);
  res.json({ post: p });
});

app.delete('/api/posts/:id', auth, (req, res) => {
  const postIndex = posts.findIndex(p => p.id === req.params.id);
  if (postIndex === -1) return res.status(404).json({ error: 'Пост не найден' });
  const post = posts[postIndex];
  const isAuthor = post.author === req.user.username;
  const isMod = (ROLE_LEVELS[req.user.role] || 0) >= ROLE_LEVELS.moderator;
  if (!isAuthor && !isMod) return res.status(403).json({ error: 'Вы можете удалять только свои посты' });
  posts.splice(postIndex, 1);
  saveJSON(POSTS_FILE, posts);
  res.json({ ok: true });
});

// ЛАЙК
app.post('/api/posts/:id/like', auth, (req, res) => {
  const post = posts.find(p => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Пост не найден' });
  const idx = post.likes.indexOf(req.user.username);
  if (idx === -1) post.likes.push(req.user.username);
  else post.likes.splice(idx, 1);
  saveJSON(POSTS_FILE, posts);
  res.json({ ok: true, liked: idx === -1, count: post.likes.length });
});

// РЕПОСТ
app.post('/api/posts/:id/repost', auth, (req, res) => {
  const post = posts.find(p => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Пост не найден' });
  const idx = post.reposts.indexOf(req.user.username);
  if (idx === -1) post.reposts.push(req.user.username);
  else post.reposts.splice(idx, 1);
  saveJSON(POSTS_FILE, posts);
  res.json({ ok: true, reposted: idx === -1, count: post.reposts.length });
});

// КОММЕНТАРИИ
app.get('/api/posts/:id/comments', auth, (req, res) => {
  const post = posts.find(p => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Пост не найден' });
  const enriched = post.comments.map(c => {
    const a = users[c.author] || {};
    return { ...c, authorColor: a.color || '#e6edf3', avatar: a.avatar || null, isVerified: !!a.isVerified };
  });
  res.json({ comments: enriched });
});

app.post('/api/posts/:id/comments', auth, (req, res) => {
  const post = posts.find(p => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Пост не найден' });
  const { text } = req.body;
  if (!text || !text.trim()) return res.status(400).json({ error: 'Пустой комментарий' });
  const c = {
    id: crypto.randomBytes(8).toString('hex'),
    author: req.user.username,
    text: text.trim().slice(0, 500),
    createdAt: Date.now()
  };
  post.comments.push(c);
  saveJSON(POSTS_FILE, posts);
  res.json({ ok: true, comment: c });
});

// ПРОФИЛЬ
app.post('/api/user/avatar', auth, upload.single('avatar'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Файл не загружен' });
  req.user.avatar = '/uploads/' + req.file.filename;
  saveJSON(USERS_FILE, users);
  res.json({ ok: true, avatar: req.user.avatar });
});

app.post('/api/premium/buy', auth, (req, res) => {
  req.user.isPremium = true; saveJSON(USERS_FILE, users); res.json({ ok: true, user: publicUser(req.user) });
});

app.post('/api/user/color', auth, (req, res) => {
  if (!req.user.isPremium) return res.status(403).json({ error: 'Только Premium' });
  req.user.color = req.body.color; saveJSON(USERS_FILE, users); res.json({ ok: true });
});

// КЛЮЧИ ДОСТУПА (API)
app.get('/api/user/access-key', auth, (req, res) => {
  res.json({ accessKey: req.user.accessKey || null });
});

app.post('/api/user/access-key', auth, (req, res) => {
  req.user.accessKey = makeAccessKey();
  saveJSON(USERS_FILE, users);
  res.json({ ok: true, accessKey: req.user.accessKey });
});

// MESSENGER
app.get('/api/users', auth, (req, res) => {
  res.json({ users: Object.values(users).filter(u => u.username !== req.user.username).map(publicUser) });
});
app.get('/api/messages/:username', auth, (req, res) => {
  const other = req.params.username;
  res.json({ messages: messages.filter(m => (m.from === req.user.username && m.to === other) || (m.from === other && m.to === req.user.username)).sort((a, b) => a.timestamp - b.timestamp) });
});
app.post('/api/messages', auth, (req, res) => {
  const { to, text } = req.body;
  if (!text || !text.trim()) return res.status(400).json({ error: 'Пустое сообщение' });
  const msg = { id: crypto.randomBytes(8).toString('hex'), from: req.user.username, to, text: text.trim().slice(0, 1000), timestamp: Date.now() };
  messages.push(msg); saveJSON(MSGS_FILE, messages); res.json({ ok: true, msg });
});

// ADMIN
app.get('/api/admin/users', auth, requireRole('moderator'), (req, res) => {
  res.json({ users: Object.values(users).map(publicUser) });
});
app.post('/api/admin/ban', auth, requireRole('moderator'), (req, res) => {
  const { username, reason, duration } = req.body;
  const target = users[username];
  if (!target || target.username === req.user.username) return res.status(400).json({ error: 'Ошибка' });
  const initLvl = ROLE_LEVELS[req.user.role] || 0;
  const targetLvl = ROLE_LEVELS[target.role] || 0;
  if (targetLvl >= initLvl) return res.status(403).json({ error: 'Нельзя банить равного или выше' });
  target.banned = true;
  target.banReason = reason || 'Без причины';
  target.banUntil = duration === 'permanent' ? null : Date.now() + (Number(duration) * 3600 * 1000);
  target.token = null; target.tokenExpiry = null;
  saveJSON(USERS_FILE, users);
  res.json({ ok: true });
});
app.post('/api/admin/unban', auth, requireRole('moderator'), (req, res) => {
  const target = users[req.body.username];
  if (target) { target.banned = false; target.banUntil = null; target.banReason = null; saveJSON(USERS_FILE, users); }
  res.json({ ok: true });
});
app.post('/api/admin/set-role', auth, requireRole('admin'), (req, res) => {
  const target = users[req.body.username];
  if (!target || target.username === req.user.username) return res.status(400).json({ error: 'Ошибка' });
  if (ROLE_LEVELS[target.role] >= ROLE_LEVELS[req.user.role] || ROLE_LEVELS[req.body.role] >= ROLE_LEVELS[req.user.role]) return res.status(403).json({ error: 'Нет прав' });
  target.role = req.body.role; saveJSON(USERS_FILE, users); res.json({ ok: true });
});
app.post('/api/admin/toggle-premium', auth, requireRole('admin'), (req, res) => {
  const t = users[req.body.username]; if(t) { t.isPremium = !t.isPremium; saveJSON(USERS_FILE, users); } res.json({ ok: true });
});
app.post('/api/admin/toggle-verified', auth, requireRole('admin'), (req, res) => {
  const t = users[req.body.username]; if(t) { t.isVerified = !t.isVerified; saveJSON(USERS_FILE, users); } res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log(`[caelo] Server listening on ${PORT}`));
