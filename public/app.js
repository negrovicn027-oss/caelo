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
  if ($('navAuth')) $('navAuth').style.display = loggedIn ? 'flex' : 'none';
  
  if (loggedIn) {
    if ($('navUsername')) {
      let html = `<span style="color:${me.color}; font-weight:bold;">${me.username}</span>`;
      if (me.isVerified) html += ' <span class="verified-badge">✔</span>';
      if (me.isPremium) html += ' <span class="premium-crown">👑</span>';
      $('navUsername').innerHTML = html;
    }
    // Показываем кнопку Админки, если роль >= модератора (2)
    const roleLevels = { owner: 5, head_admin: 4, admin: 3, moderator: 2, event_moderator: 1, user: 0 };
    if ($('navAdmin') && roleLevels[me.role] >= 2) {
      $('navAdmin').style.display = 'inline-block';
    }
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

// --- ЛОГИКА АДМИНКИ ---
async function loadAdminUsers() {
  const box = $('adminUsers'); if (!box) return;
  try {
    const { users } = await api('/api/admin/users');
    box.innerHTML = '';
    
    users.forEach(u => {
      const row = document.createElement('div'); row.className = 'admin-row';
      
      let badges = '';
      if (u.isVerified) badges += ' ✔';
      if (u.isPremium) badges += ' 👑';

      const canEdit = me.role === 'owner' || (['head_admin', 'admin'].includes(me.role) && u.role !== 'owner');
      const canToggleSub = ['owner', 'head_admin', 'admin'].includes(me.role);

      // Формируем селект для смены роли
      let roleSelect = `<b>${u.username}</b>${badges} <span style="color:var(--muted);font-size:12px;">(${u.role})</span>`;
      
      if (canEdit && u.username !== me.username) {
        roleSelect += `
          <select onchange="changeRole('${u.username}', this.value)" style="margin-left:10px;">
            <option value="user" ${u.role==='user'?'selected':''}>Пользователь</option>
            <option value="event_moderator" ${u.role==='event_moderator'?'selected':''}>Ивент-модер</option>
            <option value="moderator" ${u.role==='moderator'?'selected':''}>Модератор</option>
            <option value="admin" ${u.role==='admin'?'selected':''}>Админ</option>
            <option value="head_admin" ${u.role==='head_admin'?'selected':''}>Гл. Админ</option>
          </select>
        `;
      }

      row.innerHTML = `<div>${roleSelect}</div>`;

      if (canToggleSub && u.username !== me.username) {
        const actions = document.createElement('div'); actions.className = 'admin-actions';
        
        const premBtn = document.createElement('button');
        premBtn.className = 'btn-sm btn-premium';
        premBtn.textContent = u.isPremium ? 'Снять Premium' : 'Выдать Premium';
        premBtn.onclick = () => toggleAction('toggle-premium', u.username);
        
        const verBtn = document.createElement('button');
        verBtn.className = 'btn-sm btn-verified';
        verBtn.textContent = u.isVerified ? 'Снять Галочку' : 'Выдать Галочку';
        verBtn.onclick = () => toggleAction('toggle-verified', u.username);

        actions.append(premBtn, verBtn);
        row.appendChild(actions);
      }
      
      box.appendChild(row);
    });
  } catch(e) { box.textContent = 'Ошибка доступа'; }
}

window.changeRole = async (username, role) => {
  try {
    await api('/api/admin/set-role', { method: 'POST', body: JSON.stringify({ username, role }) });
    alert('Роль обновлена!');
  } catch(e) { alert(e.message); loadAdminUsers(); }
};

window.toggleAction = async (action, username) => {
  try {
    await api('/api/admin/' + action, { method: 'POST', body: JSON.stringify({ username }) });
    loadAdminUsers();
  } catch(e) { alert(e.message); }
};

document.addEventListener('DOMContentLoaded', async () => {
  await loadMe();
  initAuth();

  if ($('posts') && me) {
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
    } catch(e) {}
  }

  // Если мы на странице админки — грузим юзеров
  if ($('adminUsers')) {
    loadAdminUsers();
  }
});
