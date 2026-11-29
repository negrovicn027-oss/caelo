const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const DATA_DIR = path.join(__dirname, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const POSTS_FILE = path.join(DATA_DIR, 'posts.json');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);

function loadJSON(file, fallback) {
  try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback; }
  catch { return fallback; }
}
function saveJSON(file, data) { fs.writeFileSync(file, JSON.stringify(data, null, 2)); }

let users = loadJSON(USERS_FILE, {});
let posts = loadJSON(POSTS_FILE, []);

// --- гарантируем существование owner ---
const OWNER_USER = process.env.OWNER_USER || 'owner';
const OWNER_PASS = process.env.OWNER_PASS || crypto.randomBytes(8).toString('hex');
if (!users[OWNER_USER]) {
  users[OWNER_USER] = {
    username: OWNER_USER,
    passwordHash: bcrypt.hashSync(OWNER_PASS, 10),
    role: 'owner',
    createdAt: Date.now(),
    banned: false
  };
  saveJSON(USERS_FILE, users);
  console.log(`[nbss] Owner создан: ${OWNER_USER} / ${OWNER_PASS}`);
}

const ROLE_LEVELS = { owner: 5, head_admin: 4, admin: 3, moderator: 2, event_moderator: 1, user: 0 };
const TOKEN_TTL = 7 * 24 * 60 * 60 * 1000;

const makeToken = () => crypto.randomBytes(32).toString('hex');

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

  if (user.banned && user.banUntil && user.banUntil > Date.now()) {
    return res.status(403).json({
      error: 'Вы забанены',
      banUntil: user.banUntil,
      reason: user.banReason || null
    });
  }
  if (user.banned && (!user.banUntil || user.banUntil <= Date.now())) {
    user.banned = false;
    user.banUntil = null;
    delete user.banReason;
    saveJSON(USERS_FILE, users);
  }
  req.user = user;
  next();
}

function requireRole(minRole) {
  return (req, res, next) => {
    const need = ROLE_LEVELS[minRole] ?? 99;
    const have = ROLE_LEVELS[req.user.role] ?? -1;
    if (have < need) return res.status(403).json({ error: 'Недостаточно прав' });
    next();
  };
}

function publicUser(u) {
  return {
    username: u.username,
    role: u.role,
    createdAt: u.createdAt,
    banned: !!u.banned,
    banUntil: u.banUntil || null
  };
}

// ---------- AUTH ----------
app.post('/api/register', async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Некорректные данные' });
  }
  const name = username.trim();
  if (name.length < 3 || name.length > 20) return res.status(400).json({ error: 'Имя 3–20 символов' });
  if (!/^[a-zA-Z0-9_.-]+$/.test(name)) return res.status(400).json({ error: 'Допустимы буквы, цифры, _ . -' });
  if (password.length < 6) return res.status(400).json({ error: 'Пароль минимум 6 символов' });
  if (users[name]) return res.status(400).json({ error: 'Пользователь уже существует' });

  const token = makeToken();
  users[name] = {
    username: name,
    passwordHash: await bcrypt.hash(password, 10),
    role: 'user',
    createdAt: Date.now(),
    banned: false,
    token,
    tokenExpiry: Date.now() + TOKEN_TTL
  };
  saveJSON(USERS_FILE, users);
  res.json({ token, user: publicUser(users[name]) });
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Некорректные данные' });
  }
  const u = users[username.trim()];
  if (!u || !(await bcrypt.compare(password, u.passwordHash))) {
    return res.status(400).json({ error: 'Неверный логин или пароль' });
  }
  if (u.banned && u.banUntil && u.banUntil > Date.now()) {
    return res.status(403).json({ error: 'Вы забанены', banUntil: u.banUntil, reason: u.banReason || null });
  }
  u.token = makeToken();
  u.tokenExpiry = Date.now() + TOKEN_TTL;
  saveJSON(USERS_FILE, users);
  res.json({ token: u.token, user: publicUser(u) });
});

app.post('/api/logout', auth, (req, res) => {
  req.user.token = null;
  req.user.tokenExpiry = null;
  saveJSON(USERS_FILE, users);
  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

// ---------- POSTS ----------
app.get('/api/posts', auth, (req, res) => res.json({ posts }));

app.post('/api/posts', auth, (req, res) => {
  const { text } = req.body || {};
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'Пустой пост' });
  const p = {
    id: crypto.randomBytes(8).toString('hex'),
    author: req.user.username,
    text: text.trim().slice(0, 2000),
    createdAt: Date.now()
  };
  posts.unshift(p);
  saveJSON(POSTS_FILE, posts);
  res.json({ post: p });
});

app.delete('/api/posts/:id', auth, (req, res) => {
  const idx = posts.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Пост не найден' });
  const p = posts[idx];
  const isOwner = p.author === req.user.username;
  const isMod = (ROLE_LEVELS[req.user.role] || 0) >= ROLE_LEVELS.moderator;
  if (!isOwner && !isMod) return res.status(403).json({ error: 'Недостаточно прав' });
  posts.splice(idx, 1);
  saveJSON(POSTS_FILE, posts);
  res.json({ ok: true });
});

// ---------- STATS ----------
app.get('/api/stats', auth, (req, res) => {
  const all = Object.values(users);
  res.json({
    users: all.length,
    posts: posts.length,
    banned: all.filter(u => u.banned && u.banUntil && u.banUntil > Date.now()).length
  });
});

// ---------- ADMIN ----------
app.get('/api/admin/users', auth, requireRole('moderator'), (req, res) => {
  res.json({ users: Object.values(users).map(publicUser) });
});

app.post('/api/admin/ban-user', auth, requireRole('moderator'), (req, res) => {
  const { username, durationHours = 24, reason = '' } = req.body || {};
  const target = users[username];
  if (!target) return res.status(404).json({ error: 'Пользователь не найден' });
  if (target.username === req.user.username) return res.status(400).json({ error: 'Нельзя забанить себя' });

  const initLvl = ROLE_LEVELS[req.user.role] || 0;
  const targetLvl = ROLE_LEVELS[target.role] || 0;
  if (targetLvl >= initLvl) return res.status(403).json({ error: 'Нельзя банить равного или выше по рангу' });

  const hrs = Math.max(1, Math.min(24 * 365, Number(durationHours) || 24));
  target.banned = true;
  target.banUntil = Date.now() + hrs * 3600 * 1000;
  target.banReason = String(reason).slice(0, 200);
  target.token = null;
  target.tokenExpiry = null;
  saveJSON(USERS_FILE, users);
  res.json({ ok: true, user: publicUser(target) });
});

app.post('/api/admin/unban-user', auth, requireRole('moderator'), (req, res) => {
  const { username } = req.body || {};
  const target = users[username];
  if (!target) return res.status(404).json({ error: 'Пользователь не найден' });
  const initLvl = ROLE_LEVELS[req.user.role] || 0;
  const targetLvl = ROLE_LEVELS[target.role] || 0;
  if (targetLvl >= initLvl) return res.status(403).json({ error: 'Нельзя разбанить равного или выше' });
  target.banned = false;
  target.banUntil = null;
  delete target.banReason;
  saveJSON(USERS_FILE, users);
  res.json({ ok: true });
});

app.post('/api/admin/set-role', auth, requireRole('admin'), (req, res) => {
  const { username, role } = req.body || {};
  if (!(role in ROLE_LEVELS)) return res.status(400).json({ error: 'Неизвестная роль' });
  const target = users[username];
  if (!target) return res.status(404).json({ error: 'Пользователь не найден' });
  if (target.username === req.user.username) return res.status(400).json({ error: 'Нельзя менять свою роль' });

  const initLvl = ROLE_LEVELS[req.user.role] || 0;
  const targetLvl = ROLE_LEVELS[target.role] || 0;
  const newLvl = ROLE_LEVELS[role];
  if (targetLvl >= initLvl) return res.status(403).json({ error: 'Недостаточно прав' });
  if (newLvl >= initLvl) return res.status(403).json({ error: 'Нельзя выдать роль не ниже своей' });

  target.role = role;
  saveJSON(USERS_FILE, users);
  res.json({ ok: true, user: publicUser(target) });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`[nbss] http://localhost:${PORT}`));
