const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('caelo_token') || null;
let me = null;

// --- СМЕНА ТЕМЫ ---
function initTheme() {
  const savedTheme = localStorage.getItem('caelo_theme') || 'dark';
  document.documentElement.setAttribute('data-theme', savedTheme);
  
  document.querySelectorAll('#btnThemeToggle').forEach(btn => {
    btn.textContent = savedTheme === 'dark' ? '🌙' : '☀️';
    btn.onclick = () => {
      const current = document.documentElement.getAttribute('data-theme');
      const next = current === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('caelo_theme', next);
      
      document.querySelectorAll('#btnThemeToggle').forEach(b => {
        b.textContent = next === 'dark' ? '🌙' : '☀️';
      });
    };
  });
}

function showToast(message, isError = true) {
  let container = $('toast-container');
  if (!container) { container = document.createElement('div'); container.id = 'toast-container'; document.body.appendChild(container); }
  const toast = document.createElement('div'); toast.className = 'toast ' + (isError ? 'error' : 'success'); toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.classList.add('show'), 10);
  setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 300); }, 3500);
}

function showBanScreen(reason, banUntil) {
  const overlay = document.createElement('div');
  overlay.style = "position:fixed; inset:0; background:var(--bg); color:var(--text); z-index:99999; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; padding:20px;";
  let timeText = banUntil ? new Date(banUntil).toLocaleString() : "Навсегда";
  overlay.innerHTML = `
    <h1 style="color:var(--danger); font-size:32px; margin-bottom:10px;">Вы забанены</h1>
    <p style="font-size:18px; margin:5px 0;"><b>Причина:</b> ${reason}</p>
    <p style="font-size:16px; color:var(--muted); margin:5px 0;">Разблокировка: ${timeText}</p>
    <button onclick="localStorage.removeItem('caelo_token'); window.location.href='/'" style="margin-top:20px; padding:10px 20px; font-size:16px;">Выйти</button>
  `;
  document.body.appendChild(overlay);
}

async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (!(opts.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...opts, headers });
  let data = null; try { data = await res.json(); } catch {}
  
  if (res.status === 403 && data && data.banReason) { showBanScreen(data.banReason, data.banUntil); throw new Error('Banned'); }
  if (!res.ok) {
    if (res.status === 401) { token = null; localStorage.removeItem('caelo_token'); }
    throw new Error((data && data.error) || `Ошибка ${res.status}`);
  }
  return data;
}

function updateNav() {
  const loggedIn = !!me;
  // КЛЮЧЕВОЕ ИЗМЕНЕНИЕ: Если залогинен, скрываем кнопку "Войти", показываем меню.
  if ($('navAuth')) $('navAuth').style.display = loggedIn ? 'none' : 'flex';
  if ($('navUser')) $('navUser').style.display = loggedIn ? 'flex' : 'none';
  
  if (loggedIn) {
    if ($('navUsername')) {
      let html = '';
      if (me.avatar) html += `<img src="${me.avatar}" style="width:24px; height:24px; border-radius:50%; vertical-align:middle; margin-right:5px; object-fit:cover;">`;
      html += `<span style="color:${me.color}; font-weight:bold;">${me.username}</span>`;
      if (me.isVerified) html += ' <span class="verified-badge">✔</span>';
      if (me.isPremium) html += ' <span class="premium-crown">👑</span>';
      $('navUsername').innerHTML = html;
    }
    const roleLevels = { owner: 5, head_admin: 4, admin: 3, moderator: 2, event_moderator: 1, user: 0 };
    if ($('navAdmin') && roleLevels[me.role] >= 2) $('navAdmin').style.display = 'inline-block';
  }
}

async function loadMe() {
  if (!token) { updateNav(); return; }
  try { const data = await api('/api/me'); me = data.user; } catch (e) { console.log(e); }
  updateNav();
}

async function initApp() {
  initTheme();
  await loadMe(); 
  $('btnLogout')?.addEventListener('click', () => { token = null; localStorage.removeItem('caelo_token'); window.location.href = '/'; });

  if ($('loginForm')) initProfilePage();
  if ($('posts')) initFeedPage();
  if ($('chatHeader')) initMessagesPage();
  
  if ($('adminUsers')) {
    if (!me) window.location.href = '/profile'; 
    else if (({ owner: 5, head_admin: 4, admin: 3, moderator: 2 }[me.role] || 0) >= 2) loadAdminUsers();
    else $('adminUsers').innerHTML = '<p style="color:red; text-align:center;">Нет прав</p>';
  }
}

// --- ПРОФИЛЬ ---
function initProfilePage() {
  $('linkToRegister')?.addEventListener('click', (e) => { e.preventDefault(); $('loginForm').style.display='none'; $('registerForm').style.display='block'; });
  $('linkToLogin')?.addEventListener('click', (e) => { e.preventDefault(); $('registerForm').style.display='none'; $('loginForm').style.display='block'; });

  $('btnRegister')?.addEventListener('click', async () => {
    const username = $('regUsername').value.trim(), password = $('regPassword').value;
    if (!username || !password) return showToast('Заполните поля');
    try {
      const data = await api('/api/register', { method: 'POST', body: JSON.stringify({ username, password }) });
      token = data.token; localStorage.setItem('caelo_token', token); window.location.href = '/'; 
    } catch(e) { showToast(e.message); }
  });

  $('btnLogin')?.addEventListener('click', async () => {
    const username = $('loginUsername').value.trim(), password = $('loginPassword').value;
    if (!username || !password) return showToast('Заполните поля');
    try {
      const data = await api('/api/login', { method: 'POST', body: JSON.stringify({ username, password }) });
      token = data.token; localStorage.setItem('caelo_token', token); window.location.reload(); 
    } catch(e) { showToast(e.message); }
  });

  if (me) {
    $('authSection').style.display = 'none';
    $('settingsSection').style.display = 'block';
    
    if ($('userAvatar')) {
      if (me.avatar) {
        $('userAvatar').src = me.avatar;
        $('userAvatar').onerror = () => { $('userAvatar').style.display = 'none'; };
      } else {
        $('userAvatar').style.display = 'none';
      }
    }

    $('avatarInput')?.addEventListener('change', async (e) => {
      const file = e.target.files[0]; if (!file) return;
      const formData = new FormData(); formData.append('avatar', file);
      try {
        const data = await api('/api/user/avatar', { method: 'POST', body: formData });
        me.avatar = data.avatar; updateNav(); $('userAvatar').src = me.avatar; $('userAvatar').style.display = 'block';
        showToast('Аватар обновлен!', false);
      } catch(e) { showToast(e.message); }
    });

    let status = me.role + (me.isPremium ? ' + Premium 👑' : '') + (me.isVerified ? ' + Галочка ✔' : '');
    if ($('statusText')) $('statusText').textContent = status;

    if (me.isPremium) {
      if($('premiumBox')) $('premiumBox').style.display = 'none';
      if($('colorBox')) { $('colorBox').style.display = 'block'; $('colorPicker').value = me.color; }
    }

    $('btnDeleteAccount')?.addEventListener('click', async () => {
      if (me.role === 'owner') return showToast('Нельзя удалить аккаунт создателя');
      if (!confirm('ВЫ УВЕРЕНЫ? Все ваши посты и сообщения будут удалены навсегда. Это действие необратимо.')) return;
      try {
        await api('/api/user/delete', { method: 'DELETE' });
        token = null; localStorage.removeItem('caelo_token'); window.location.href = '/';
      } catch(e) { showToast(e.message); }
    });
  }

  $('btnBuyPremium')?.addEventListener('click', async () => {
    try { await api('/api/premium/buy', { method: 'POST' }); showToast('Premium активирован!', false); setTimeout(() => window.location.reload(), 1000); } catch(e) { showToast(e.message); }
  });
  $('btnSaveColor')?.addEventListener('click', async () => {
    try { await api('/api/user/color', { method: 'POST', body: JSON.stringify({ color: $('colorPicker').value }) }); showToast('Цвет сохранен!', false); setTimeout(() => window.location.reload(), 1000); } catch(e) { showToast(e.message); }
  });
}

// --- ЛЕНТА ---
function initFeedPage() {
  if (!me) {
    $('posts').innerHTML = '<p style="text-align:center; color:var(--muted); padding: 20px;">Пожалуйста, <a href="/profile" style="color:var(--link);">войдите</a>.</p>';
    if ($('postText')) $('postText').style.display = 'none'; if ($('btnPost')) $('btnPost').style.display = 'none'; if ($('mediaInput')) $('mediaInput').style.display = 'none';
    return;
  }

  const loadFeed = async () => {
    try {
      const { posts } = await api('/api/posts');
      const box = $('posts'); box.innerHTML = '';
      const roleLevels = { owner: 5, head_admin: 4, admin: 3, moderator: 2, event_moderator: 1, user: 0 };
      const myLevel = roleLevels[me.role] || 0;

      posts.forEach(p => {
        const el = document.createElement('div'); el.className = 'post';
        let badges = (p.isVerified ? ' <span class="verified-badge">✔</span>' : '') + (p.isPremium ? ' <span class="premium-crown">👑</span>' : '');
        let avatarHtml = p.avatar ? `<img src="${p.avatar}" class="post-avatar">` : `<div class="post-avatar placeholder">${p.author[0]}</div>`;
        
        let mediaHtml = '';
        if (p.mediaUrl) {
          if (p.mediaType === 'image') mediaHtml = `<img src="${p.mediaUrl}" class="post-media">`;
          else if (p.mediaType === 'video') mediaHtml = `<video src="${p.mediaUrl}" controls class="post-media"></video>`;
          else if (p.mediaType === 'audio') mediaHtml = `<audio src="${p.mediaUrl}" controls style="width:100%; margin-top:10px;"></audio>`;
        }

        const canDelete = (p.author === me.username) || (myLevel >= 2);
        const deleteBtn = canDelete ? `<button class="post-delete-btn" onclick="deletePost('${p.id}')" title="Удалить пост">🗑️</button>` : '';

        el.innerHTML = `
          <div class="post-layout">
            ${avatarHtml}
            <div class="post-content">
              <div class="post-head" style="display:flex; justify-content:space-between; align-items:start;">
                <div>
                  <span class="post-author" style="color:${p.authorColor};">${p.author}</span>${badges}
                  <span style="color: var(--muted); font-size: 13px;">— ${new Date(p.createdAt).toLocaleString()}</span>
                </div>
                ${deleteBtn}
              </div>
              ${p.text ? `<div class="post-body">${p.text}</div>` : ''}
              ${mediaHtml}
            </div>
          </div>
        `;
        box.appendChild(el);
      });
      if (!posts.length) box.innerHTML = '<p style="color:var(--muted); text-align:center;">Постов пока нет.</p>';
    } catch(e) { $('posts').textContent = 'Ошибка загрузки ленты'; }
  };

  loadFeed();

  $('btnPost')?.addEventListener('click', async () => {
    const text = $('postText').value.trim();
    const file = $('mediaInput')?.files[0];
    if (!text && !file) return;
    const formData = new FormData();
    if (text) formData.append('text', text);
    if (file) formData.append('media', file);

    try { 
      await api('/api/posts', {method:'POST', body: formData}); 
      $('postText').value=''; if($('mediaInput')) $('mediaInput').value=''; 
      loadFeed(); 
    } catch(e){ showToast(e.message); }
  });
}

window.deletePost = async (id) => {
  if (!confirm('Вы уверены, что хотите удалить этот пост?')) return;
  try {
    await api('/api/posts/' + id, { method: 'DELETE' });
    showToast('Пост успешно удален', false);
    window.location.reload(); 
  } catch(e) { showToast(e.message); }
};

// --- МЕССЕНДЖЕР ---
let currentChatUser = null;
let chatInterval = null;

async function initMessagesPage() {
  if (!me) return window.location.href = '/profile';
  
  try {
    const { users } = await api('/api/users');
    const list = $('usersList');
    list.innerHTML = '';
    users.forEach(u => {
      const div = document.createElement('div');
      div.className = 'contact-item';
      let av = u.avatar ? `<img src="${u.avatar}" class="post-avatar" style="width:30px;height:30px;">` : `<div class="post-avatar placeholder" style="width:30px;height:30px;font-size:12px;">${u.username[0]}</div>`;
      div.innerHTML = `${av} <span style="color:${u.color}; font-weight:bold; margin-left:10px;">${u.username}</span>`;
      div.onclick = () => openChat(u.username);
      list.appendChild(div);
    });
  } catch(e) { showToast('Ошибка контактов'); }

  $('btnSendMsg')?.addEventListener('click', sendMessage);
  $('msgInput')?.addEventListener('keypress', (e) => { if(e.key === 'Enter') sendMessage(); });
}

async function openChat(username) {
  currentChatUser = username;
  $('chatHeader').textContent = username;
  $('chatInputBox').style.display = 'flex';
  $('messagesBox').innerHTML = '';
  
  const loadMsgs = async () => {
    try {
      const { messages } = await api('/api/messages/' + username);
      const box = $('messagesBox');
      box.innerHTML = '';
      messages.forEach(m => {
        const el = document.createElement('div');
        el.className = 'msg-bubble ' + (m.from === me.username ? 'msg-out' : 'msg-in');
        el.textContent = m.text;
        box.appendChild(el);
      });
      box.scrollTop = box.scrollHeight;
    } catch(e) {}
  };

  await loadMsgs();
  if (chatInterval) clearInterval(chatInterval);
  chatInterval = setInterval(loadMsgs, 3000); 
}

async function sendMessage() {
  const input = $('msgInput');
  const text = input.value.trim();
  if (!text || !currentChatUser) return;
  input.value = '';
  try {
    await api('/api/messages', { method: 'POST', body: JSON.stringify({ to: currentChatUser, text }) });
    const box = $('messagesBox');
    const el = document.createElement('div');
    el.className = 'msg-bubble msg-out';
    el.textContent = text;
    box.appendChild(el);
    box.scrollTop = box.scrollHeight;
  } catch(e) { showToast(e.message); }
}

// --- АДМИНКА ---
async function loadAdminUsers() {
  const box = $('adminUsers'); if (!box) return;
  try {
    const { users } = await api('/api/admin/users');
    box.innerHTML = '';
    users.forEach(u => {
      const row = document.createElement('div'); row.className = 'admin-row';
      let badges = (u.isVerified ? ' ✔' : '') + (u.isPremium ? ' 👑' : '');
      if (u.banned) badges += ' <span style="color:var(--danger); font-weight:bold;">[БАН]</span>';

      const canEdit = me.role === 'owner' || (['head_admin', 'admin'].includes(me.role) && u.role !== 'owner');
      const canToggle = ['owner', 'head_admin', 'admin'].includes(me.role);

      let roleSelect = `<b>${u.username}</b>${badges} <span style="color:var(--muted);font-size:12px;">(${u.role})</span>`;
      if (canEdit && u.username !== me.username) {
        roleSelect += `<select onchange="changeRole('${u.username}', this.value)" style="margin-left:10px;">
            <option value="user" ${u.role==='user'?'selected':''}>Юзер</option>
            <option value="event_moderator" ${u.role==='event_moderator'?'selected':''}>Ивент</option>
            <option value="moderator" ${u.role==='moderator'?'selected':''}>Модер</option>
            <option value="admin" ${u.role==='admin'?'selected':''}>Админ</option>
            <option value="head_admin" ${u.role==='head_admin'?'selected':''}>Гл. Админ</option>
        </select>`;
      }
      row.innerHTML = `<div>${roleSelect}</div>`;
      
      if (canToggle && u.username !== me.username) {
        const actions = document.createElement('div'); actions.className = 'admin-actions';
        actions.innerHTML = `
          <button class="btn-sm btn-premium" onclick="toggleAction('toggle-premium', '${u.username}')">${u.isPremium?'Снять Prem':'Выдать Prem'}</button>
          <button class="btn-sm btn-verified" onclick="toggleAction('toggle-verified', '${u.username}')">${u.isVerified?'Снять Галку':'Выдать Галку'}</button>
        `;
        if (u.banned) {
          actions.innerHTML += `<button class="btn-sm" style="background:var(--accent);" onclick="unbanUser('${u.username}')">Разбанить</button>`;
        } else {
          actions.innerHTML += `<button class="btn-sm" style="background:var(--danger);" onclick="openBanModal('${u.username}')">Забанить</button>`;
        }
        row.appendChild(actions);
      }
      box.appendChild(row);
    });
  } catch(e) { box.textContent = 'Ошибка'; }
}

window.openBanModal = (username) => {
  $('banTargetUsername').value = username;
  $('banTargetName').textContent = username;
  $('banReasonInput').value = '';
  $('banModal').style.display = 'flex';
};

$('btnCancelBan')?.addEventListener('click', () => { $('banModal').style.display = 'none'; });

$('btnConfirmBan')?.addEventListener('click', async () => {
  const username = $('banTargetUsername').value;
  const reason = $('banReasonInput').value.trim() || 'Без причины';
  const duration = $('banDurationSelect').value;
  try {
    await api('/api/admin/ban', { method: 'POST', body: JSON.stringify({ username, reason, duration }) });
    $('banModal').style.display = 'none';
    loadAdminUsers();
    showToast('Пользователь забанен', false);
  } catch(e) { showToast(e.message); }
});

window.unbanUser = async (username) => {
  if(!confirm(`Разбанить ${username}?`)) return;
  try { await api('/api/admin/unban', { method: 'POST', body: JSON.stringify({ username }) }); loadAdminUsers(); showToast('Пользователь разбанен', false); } catch(e) { showToast(e.message); }
};

window.changeRole = async (username, role) => {
  try { await api('/api/admin/set-role', { method: 'POST', body: JSON.stringify({ username, role }) }); showToast('Роль обновлена', false); } catch(e) { showToast(e.message); loadAdminUsers(); }
};

window.toggleAction = async (action, username) => {
  try { await api('/api/admin/' + action, { method: 'POST', body: JSON.stringify({ username }) }); loadAdminUsers(); } catch(e) { showToast(e.message); }
};

document.addEventListener('DOMContentLoaded', initApp);
