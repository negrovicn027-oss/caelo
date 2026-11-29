const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('caelo_token') || null;
let me = null;

function showToast(message, isError = true) {
  let container = $('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  toast.className = 'toast ' + (isError ? 'error' : 'success');
  toast.textContent = message;
  container.appendChild(toast);
  
  setTimeout(() => toast.classList.add('show'), 10);
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...opts, headers });
  let data = null; try { data = await res.json(); } catch {}
  
  if (!res.ok) {
    if (res.status === 401) {
      token = null;
      localStorage.removeItem('caelo_token');
    }
    throw new Error((data && data.error) || `Ошибка ${res.status}`);
  }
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
    const roleLevels = { owner: 5, head_admin: 4, admin: 3, moderator: 2, event_moderator: 1, user: 0 };
    if ($('navAdmin') && roleLevels[me.role] >= 2) {
      $('navAdmin').style.display = 'inline-block';
    }
  }
}

async function loadMe() {
  if (!token) { updateNav(); return; }
  try { 
    const data = await api('/api/me'); 
    me = data.user; 
  } catch (e) { 
    console.log("Ошибка авторизации:", e.message); 
  }
  updateNav();
}

async function initApp() {
  await loadMe(); 

  $('btnLogout')?.addEventListener('click', () => {
    token = null; localStorage.removeItem('caelo_token'); window.location.href = '/';
  });

  if ($('loginForm')) initProfilePage();
  if ($('posts')) initFeedPage();
  
  if ($('adminUsers')) {
    if (!me) {
      window.location.href = '/profile'; 
    } else {
      const roleLevels = { owner: 5, head_admin: 4, admin: 3, moderator: 2, event_moderator: 1, user: 0 };
      if (roleLevels[me.role] >= 2) {
        loadAdminUsers(); 
      } else {
        $('adminUsers').innerHTML = '<p style="color:red; text-align:center;">У вас нет прав для просмотра этой страницы.</p>';
      }
    }
  }
}

// --- ПРОФИЛЬ ---
function initProfilePage() {
  $('linkToRegister')?.addEventListener('click', (e) => {
    e.preventDefault(); $('loginForm').style.display = 'none'; $('registerForm').style.display = 'block';
  });
  $('linkToLogin')?.addEventListener('click', (e) => {
    e.preventDefault(); $('registerForm').style.display = 'none'; $('loginForm').style.display = 'block';
  });

  $('btnRegister')?.addEventListener('click', async () => {
    const username = $('regUsername').value.trim();
    const password = $('regPassword').value;
    if (!username || !password) return showToast('Заполните все поля');
    try {
      const data = await api('/api/register', { method: 'POST', body: JSON.stringify({ username, password }) });
      token = data.token; localStorage.setItem('caelo_token', token);
      window.location.href = '/'; 
    } catch(e) { showToast(e.message); }
  });

  $('btnLogin')?.addEventListener('click', async () => {
    const username = $('loginUsername').value.trim();
    const password = $('loginPassword').value;
    if (!username || !password) return showToast('Заполните все поля');
    try {
      const data = await api('/api/login', { method: 'POST', body: JSON.stringify({ username, password }) });
      token = data.token; localStorage.setItem('caelo_token', token); 
      window.location.reload(); 
    } catch(e) { showToast(e.message); }
  });

  if (me) {
    $('authSection').style.display = 'none';
    $('settingsSection').style.display = 'block';
    
    let status = me.role;
    if (me.isPremium) status += ' + Premium 👑';
    if (me.isVerified) status += ' + Галочка ✔';
    if ($('statusText')) $('statusText').textContent = status;

    if (me.isPremium) {
      if($('premiumBox')) $('premiumBox').style.display = 'none';
      if($('colorBox')) { $('colorBox').style.display = 'block'; $('colorPicker').value = me.color; }
    }
  }

  $('btnBuyPremium')?.addEventListener('click', async () => {
    try {
      await api('/api/premium/buy', { method: 'POST' });
      showToast('Premium успешно активирован!', false); 
      setTimeout(() => window.location.reload(), 1000);
    } catch(e) { showToast(e.message); }
  });

  $('btnSaveColor')?.addEventListener('click', async () => {
    try {
      await api('/api/user/color', { method: 'POST', body: JSON.stringify({ color: $('colorPicker').value }) });
      showToast('Цвет сохранен!', false); 
      setTimeout(() => window.location.reload(), 1000);
    } catch(e) { showToast(e.message); }
  });
}

// --- ЛЕНТА ---
function initFeedPage() {
  if (!me) {
    $('posts').innerHTML = '<p style="text-align:center; color:var(--muted); padding: 20px;">Пожалуйста, <a href="/profile" style="color:var(--link);">войдите</a>, чтобы видеть ленту.</p>';
    if ($('postText')) $('postText').style.display = 'none';
    if ($('btnPost')) $('btnPost').style.display = 'none';
    return;
  }

  api('/api/posts').then(({ posts }) => {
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
    if (!posts.length) box.innerHTML = '<p style="color:var(--muted); text-align:center;">Постов пока нет.</p>';
  }).catch(e => { $('posts').textContent = 'Ошибка загрузки ленты'; });

  $('btnPost')?.addEventListener('click', async () => {
    const text = $('postText').value.trim(); if(!text) return;
    try { 
      await api('/api/posts', {method:'POST', body: JSON.stringify({text})}); 
      $('postText').value=''; window.location.reload(); 
    } catch(e){ showToast(e.message); }
  });
}

// --- АДМИНКА ---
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

      let roleSelect = `<b>${u.username}</b>${badges} <span style="color:var(--muted);font-size:12px;">(${u.role})</span>`;
      if (canEdit && u.username !== me.username) {
        roleSelect += `
          <select onchange="changeRole('${u.username}', this.value)" style="margin-left:10px;">
            <option value="user" ${u.role==='user'?'selected':''}>Пользователь</option>
            <option value="event_moderator" ${u.role==='event_moderator'?'selected':''}>Ивент-модер</option>
            <option value="moderator" ${u.role==='moderator'?'selected':''}>Модератор</option>
            <option value="admin" ${u.role==='admin'?'selected':''}>Админ</option>
            <option value="head_admin" ${u.role==='head_admin'?'selected':''}>Гл. Админ</option>
          </select>`;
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
    showToast('Роль обновлена!', false); 
  } catch(e) { showToast(e.message); loadAdminUsers(); }
};

window.toggleAction = async (action, username) => {
  try { 
    await api('/api/admin/' + action, { method: 'POST', body: JSON.stringify({ username }) }); 
    loadAdminUsers(); 
  } catch(e) { showToast(e.message); }
};

document.addEventListener('DOMContentLoaded', initApp);
