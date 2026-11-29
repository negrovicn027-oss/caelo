const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('caelo_token') || null;
let me = null;

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...opts, headers });
  let data = null; try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
  return data;
}

function updateNav() {
  const loggedIn = !!me;
  if ($('navUser')) $('navUser').style.display = loggedIn ? 'flex' : 'none';
  if ($('navAuth')) $('navAuth').style.display = loggedIn ? 'none' : 'flex';
  if (loggedIn && $('navUsername')) {
    $('navUsername').innerHTML = `<span style="color:${me.color}; font-weight:bold;">${me.username}</span>`;
    if (me.isVerified) $('navUsername').innerHTML += ' <span class="verified-badge">✔</span>';
    if (me.isPremium) $('navUsername').innerHTML += ' <span class="premium-crown">👑</span>';
  }
}

async function loadMe() {
  if (!token) return;
  try { const data = await api('/api/me'); me = data.user; } 
  catch { token = null; localStorage.removeItem('caelo_token'); }
  updateNav();
}

function initAuth() {
  $('btnLogin')?.addEventListener('click', async () => {
    try {
      const data = await api('/api/login', { method:'POST', body: JSON.stringify({ username: $('loginUsername').value, password: $('loginPassword').value }) });
      token = data.token; localStorage.setItem('caelo_token', token); window.location.reload();
    } catch(e) { alert(e.message); }
  });
  $('btnLogout')?.addEventListener('click', () => {
    token = null; localStorage.removeItem('caelo_token'); window.location.href = '/';
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  await loadMe();
  initAuth();
  // Если мы на главной странице — грузим ленту
  if ($('posts')) {
    try {
      const { posts } = await api('/api/posts');
      const box = $('posts'); box.innerHTML = '';
      posts.forEach(p => {
        const el = document.createElement('div'); el.className = 'post';
        let badges = '';
        if (p.isVerified) badges += ' <span class="verified-badge">✔</span>';
        if (p.isPremium) badges += ' <span class="premium-crown">👑</span>';
        el.innerHTML = `
          <div class="post-head">
            <span class="post-author" style="color:${p.authorColor};">${p.author}</span>${badges}
            <span style="color: var(--muted); font-size: 13px;">— ${new Date(p.createdAt).toLocaleString()}</span>
          </div>
          <div class="post-body">${p.text}</div>
        `;
        box.appendChild(el);
      });
    } catch(e) { if ($('posts')) $('posts').textContent = 'Ошибка загрузки'; }
  }
});
