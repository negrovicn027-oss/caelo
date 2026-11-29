const $ = (id) => document.getElementById(id);

let token = localStorage.getItem('nbss_token') || null;
let me = null;

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...opts, headers });
  let data = null;
  try { data = await res.json(); } catch {}
  if (res.status === 403 && data && data.banUntil) {
    showBanScreen(data);
    throw new Error('Banned');
  }
  if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
  return data;
}

function setMsg(text) {
  const el = $('authMsg');
  if (el) el.textContent = text || '';
}

function showBanScreen(info) {
  const s = $('banScreen');
  if (!s) return;
  s.style.display = 'flex';
  const r = $('banReason');
  if (r) r.textContent = info.reason ? 'Причина: ' + info.reason : '';
  const u = $('banUntil');
  if (u) u.textContent = info.banUntil
    ? 'До: ' + new Date(info.banUntil).toLocaleString()
    : '';
}

function hideBanScreen() {
  const s = $('banScreen');
  if (s) s.style.display = 'none';
}

function updateUIForAuth() {
  const loggedIn = !!me;
  const navGuest = $('navGuest');
  const navUser = $('navUser');
  const authSection = $('authSection');
  const feedSection = $('feedSection');
  const adminSection = $('adminSection');
  const navUsername = $('navUsername');
  const navRole = $('navRole');
  const btnShowAdmin = $('btnShowAdmin');

  if (navGuest) navGuest.style.display = loggedIn ? 'none' : 'flex';
  if (navUser) navUser.style.display = loggedIn ? 'flex' : 'none';
  if (authSection) authSection.style.display = loggedIn ? 'none' : 'block';
  if (feedSection) feedSection.style.display = loggedIn ? 'block' : 'none';
  if (navUsername) navUsername.textContent = me ? me.username : '';
  if (navRole) navRole.textContent = me ? `(${me.role})` : '';

  const canModerate = me && ['moderator', 'admin', 'head_admin', 'owner'].includes(me.role);
  if (btnShowAdmin) btnShowAdmin.style.display = canModerate ? 'inline-block' : 'none';
  if (!canModerate && adminSection) adminSection.style.display = 'none';
}

async function loadMe() {
  if (!token) { me = null; updateUIForAuth(); return; }
  try {
    const { user } = await api('/api/me');
    me = user;
  } catch {
    token = null;
    localStorage.removeItem('nbss_token');
    me = null;
  }
  updateUIForAuth();
}

async function loadPosts() {
  const box = $('posts');
  if (!box) return;
  try {
    const { posts } = await api('/api/posts');
    box.innerHTML = '';
    posts.forEach(p => {
      const el = document.createElement('div');
      el.className = 'post';

      const head = document.createElement('div');
      head.className = 'post-head';
      const author = document.createElement('b');
      author.textContent = p.author;
      head.appendChild(author);
      head.appendChild(document.createTextNode(' — ' + new Date(p.createdAt).toLocaleString()));

      const body = document.createElement('div');
      body.className = 'post-body';
      body.textContent = p.text;

      const del = document.createElement('button');
      del.className = 'post-delete';
      del.textContent = 'Удалить';
      del.onclick = async () => {
        if (!confirm('Удалить пост?')) return;
        try {
          await api('/api/posts/' + p.id, { method: 'DELETE' });
          loadPosts();
        } catch (e) { alert(e.message); }
      };

      el.append(head, body, del);
      box.appendChild(el);
    });
    if (!posts.length) box.textContent = 'Постов пока нет.';
  } catch (e) {
    box.textContent = 'Ошибка загрузки: ' + e.message;
  }
}

async function loadAdminUsers() {
  const box = $('adminUsers');
  if (!box) return;
  try {
    const { users } = await api('/api/admin/users');
    box.innerHTML = '';
    users.forEach(u => {
      const row = document.createElement('div');
      row.className = 'admin-user';

      const label = document.createElement('div');
      label.className = 'admin-user-label';
      const name = document.createElement('b');
      name.textContent = u.username;
      label.appendChild(name);
      const role = document.createElement('span');
      role.className = 'muted';
      role.textContent = ' [' + u.role + ']';
      label.appendChild(role);
      if (u.banned) {
        const b = document.createElement('span');
        b.className = 'banned';
        b.textContent = ' (забанен)';
        label.appendChild(b);
      }
      row.appendChild(label);

      if (me && u.username !== me.username) {
        const btn = document.createElement('button');
        if (!u.banned) {
          btn.textContent = 'Забанить на 24ч';
          btn.onclick = async () => {
            try {
              await api('/api/admin/ban-user', {
                method: 'POST',
                body: JSON.stringify({ username: u.username, durationHours: 24 })
              });
              loadAdminUsers();
            } catch (e) { alert(e.message); }
          };
        } else {
          btn.textContent = 'Разбанить';
          btn.onclick = async () => {
            try {
              await api('/api/admin/unban-user', {
                method: 'POST',
                body: JSON.stringify({ username: u.username })
              });
              loadAdminUsers();
            } catch (e) { alert(e.message); }
          };
        }
        row.appendChild(btn);
      }
      box.appendChild(row);
    });
  } catch (e) {
    box.textContent = 'Ошибка: ' + e.message;
  }
}

function init() {
  const loginBox = $('loginBox');
  const registerBox = $('registerBox');

  const btnShowLogin = $('btnShowLogin');
  if (btnShowLogin) btnShowLogin.addEventListener('click', () => {
    if (loginBox) loginBox.style.display = 'block';
    if (registerBox) registerBox.style.display = 'none';
  });

  const btnShowRegister = $('btnShowRegister');
  if (btnShowRegister) btnShowRegister.addEventListener('click', () => {
    if (loginBox) loginBox.style.display = 'none';
    if (registerBox) registerBox.style.display = 'block';
  });

  const btnLogin = $('btnLogin');
  if (btnLogin) btnLogin.addEventListener('click', async () => {
    setMsg('');
    try {
      const data = await api('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          username: ($('loginUsername')?.value || '').trim(),
          password: $('loginPassword')?.value || ''
        })
      });
      token = data.token;
      localStorage.setItem('nbss_token', token);
      me = data.user;
      updateUIForAuth();
      loadPosts();
    } catch (e) { setMsg(e.message); }
  });

  const btnRegister = $('btnRegister');
  if (btnRegister) btnRegister.addEventListener('click', async () => {
    setMsg('');
    try {
      const data = await api('/api/register', {
        method: 'POST',
        body: JSON.stringify({
          username: ($('regUsername')?.value || '').trim(),
          password: $('regPassword')?.value || ''
        })
      });
      token = data.token;
      localStorage.setItem('nbss_token', token);
      me = data.user;
      updateUIForAuth();
      loadPosts();
    } catch (e) { setMsg(e.message); }
  });

  const btnLogout = $('btnLogout');
  if (btnLogout) btnLogout.addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST' }); } catch {}
    token = null;
    localStorage.removeItem('nbss_token');
    me = null;
    updateUIForAuth();
  });

  const btnPost = $('btnPost');
  if (btnPost) btnPost.addEventListener('click', async () => {
    const t = $('postText');
    if (!t) return;
    const text = t.value.trim();
    if (!text) return;
    try {
      await api('/api/posts', { method: 'POST', body: JSON.stringify({ text }) });
      t.value = '';
      loadPosts();
    } catch (e) { alert(e.message); }
  });

  const btnShowAdmin = $('btnShowAdmin');
  if (btnShowAdmin) btnShowAdmin.addEventListener('click', () => {
    const s = $('adminSection');
    if (!s) return;
    s.style.display = s.style.display === 'none' ? 'block' : 'none';
    if (s.style.display === 'block') loadAdminUsers();
  });

  const btnBanLogout = $('btnBanLogout');
  if (btnBanLogout) btnBanLogout.addEventListener('click', () => {
    token = null;
    localStorage.removeItem('nbss_token');
    me = null;
    hideBanScreen();
    updateUIForAuth();
  });

  (async () => {
    await loadMe();
    if (me) loadPosts();
  })();
}

document.addEventListener('DOMContentLoaded', init);
