const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('caelo_token') || null;
let me = null;
let notifInterval = null;

function showToast(msg, isErr = true) {
  let c = $('toast-container') || document.body.appendChild(Object.assign(document.createElement('div'), {id: 'toast-container'}));
  const t = document.createElement('div'); t.className = 'toast ' + (isErr ? 'error' : 'success'); t.textContent = msg;
  c.appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 3500);
}

async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (!(opts.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...opts, headers });
  let data = null; try { data = await res.json(); } catch {}
  if (res.status === 403 && data && data.banReason) { alert('Вы забанены: ' + data.banReason); localStorage.removeItem('caelo_token'); window.location.href='/'; throw new Error('Banned'); }
  if (!res.ok) { if (res.status === 401) { token = null; localStorage.removeItem('caelo_token'); } throw new Error(data?.error || 'Ошибка'); }
  return data;
}

function initTheme() {
  const saved = localStorage.getItem('caelo_theme') || 'dark';
  document.querySelectorAll('#themeToggleCheckbox').forEach(cb => {
    cb.checked = (saved === 'light');
    cb.addEventListener('change', () => {
      const next = cb.checked ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('caelo_theme', next);
      document.querySelectorAll('#themeToggleCheckbox').forEach(c => c.checked = cb.checked);
    });
  });
}

function updateNav() {
  const logged = !!me;
  if ($('navAuth')) $('navAuth').style.display = logged ? 'none' : 'flex';
  if ($('navUser')) $('navUser').style.display = logged ? 'flex' : 'none';
  if (logged) {
    if ($('navUsername')) {
      let h = me.avatar ? `<img src="${me.avatar}" style="width:24px;height:24px;border-radius:50%;margin-right:5px;vertical-align:middle;">` : '';
      h += `<span style="color:${me.color};font-weight:bold;">${me.username}</span>`;
      if (me.isVerified) h += ' <span class="verified-badge">✔</span>';
      if (me.isPremium) h += ' <span class="premium-crown">👑</span>';
      $('navUsername').innerHTML = h;
    }
    if ($('navAdmin') && ({ owner: 5, head_admin: 4, admin: 3, moderator: 2 }[me.role] || 0) >= 2) $('navAdmin').style.display = 'inline-block';
    initNotifs();
    initSearch();
  }
}

async function loadMe() {
  if (!token) { updateNav(); return; }
  try { const d = await api('/api/me'); me = d.user; } catch { token = null; localStorage.removeItem('caelo_token'); }
  updateNav();
}

// --- УВЕДОМЛЕНИЯ ---
async function initNotifs() {
  if (!$('navNotif')) return;
  const load = async () => {
    try {
      const { notifications } = await api('/api/notifications');
      const unread = notifications.filter(n => !n.read).length;
      const badge = $('notifBadge');
      if (badge) { badge.style.display = unread > 0 ? 'flex' : 'none'; badge.textContent = unread; }
      $('notifList').innerHTML = notifications.map(n => `
        <div class="notif-item">
          <b style="color:var(--link)">${n.from}</b> 
          ${n.type === 'like' ? 'лайкнул ваш пост' : n.type === 'comment' ? 'оставил комментарий: ' + n.text : n.type === 'follow' ? 'подписался на вас' : 'написал: ' + n.text}
        </div>`).join('') || '<p style="color:var(--muted)">Пусто</p>';
    } catch {}
  };
  $('navNotif').onclick = () => { const p = $('notifPanel'); p.style.display = p.style.display === 'none' ? 'block' : 'none'; if(p.style.display === 'block') { load(); api('/api/notifications/read', { method: 'POST' }).then(() => { $('notifBadge').style.display = 'none'; }); } };
  await load();
  if (!notifInterval) notifInterval = setInterval(load, 10000);
}

// --- ПОИСК ---
function initSearch() {
  const inp = $('searchInput'), drop = $('searchResults');
  if (!inp) return;
  inp.oninput = async () => {
    if (inp.value.length < 2) return drop.style.display = 'none';
    try {
      const { users } = await api('/api/search?q=' + encodeURIComponent(inp.value));
      drop.innerHTML = users.map(u => `<div class="search-item" onclick="window.location.href='/profile?u=${u.username}'">${u.username} <span style="font-size:12px;color:var(--muted)">${u.role}</span></div>`).join('');
      drop.style.display = 'block';
    } catch {}
  };
}

async function initApp() {
  initTheme();
  await loadMe();
  $('btnLogout')?.addEventListener('click', () => { token = null; localStorage.removeItem('caelo_token'); window.location.href='/'; });

  if ($('loginForm')) initProfilePage();
  if ($('posts')) initFeedPage();
  if ($('chatHeader')) initMessagesPage();
  if ($('adminUsers')) initAdminPage();
}

// --- ПРОФИЛЬ ---
function initProfilePage() {
  $('linkToRegister')?.addEventListener('click', (e) => { e.preventDefault(); $('loginForm').style.display='none'; $('registerForm').style.display='block'; });
  $('linkToLogin')?.addEventListener('click', (e) => { e.preventDefault(); $('registerForm').style.display='none'; $('loginForm').style.display='block'; });

  $('btnRegister')?.addEventListener('click', async () => { try { const d = await api('/api/register', { method: 'POST', body: JSON.stringify({ username: $('regUsername').value.trim(), password: $('regPassword').value }) }); token = d.token; localStorage.setItem('caelo_token', token); window.location.href='/'; } catch(e) { showToast(e.message); } });
  $('btnLogin')?.addEventListener('click', async () => { try { const d = await api('/api/login', { method: 'POST', body: JSON.stringify({ username: $('loginUsername').value.trim(), password: $('loginPassword').value }) }); token = d.token; localStorage.setItem('caelo_token', token); window.location.reload(); } catch(e) { showToast(e.message); } });

  if (me) {
    $('authSection').style.display = 'none'; $('settingsSection').style.display = 'block';
    $('profileName').innerHTML = `<span style="color:${me.color}">${me.username}</span> ${me.isVerified?'<span class="verified-badge">✔</span>':''} ${me.isPremium?'<span class="premium-crown">👑</span>':''}`;
    $('statusText').textContent = me.role;
    $('bioText').textContent = me.bio || 'Нет описания';
    $('bioInput').value = me.bio || '';
    $('followersCount').textContent = me.followers.length;
    $('followingCount').textContent = me.following.length;
    if (me.avatar) { $('userAvatar').src = me.avatar; $('userAvatar').style.display = 'block'; }
    if (me.cover) { $('userCover').src = me.cover; $('userCover').style.display = 'block'; }

    // Загрузка аватара и обложки
    const uploadField = async (inputId, fieldName) => {
      const file = $(inputId).files[0]; if (!file) return;
      const fd = new FormData(); fd.append(fieldName, file);
      try { const d = await api('/api/user/update', { method: 'POST', body: fd }); me = d.user; window.location.reload(); } catch(e) { showToast(e.message); }
    };
    $('avatarInput')?.addEventListener('change', () => uploadField('avatarInput', 'avatar'));
    $('coverInput')?.addEventListener('change', () => uploadField('coverInput', 'cover'));

    $('btnSaveBio')?.addEventListener('click', async () => {
      try { await api('/api/user/update', { method: 'POST', body: JSON.stringify({ bio: $('bioInput').value }) }); showToast('Сохранено', false); $('bioText').textContent = $('bioInput').value; } catch(e) { showToast(e.message); }
    });

    $('btnBuyPremium')?.addEventListener('click', async () => { try { await api('/api/premium/buy', { method: 'POST' }); window.location.reload(); } catch(e) { showToast(e.message); } });
    $('btnSaveColor')?.addEventListener('click', async () => { try { await api('/api/user/color', { method: 'POST', body: JSON.stringify({ color: $('colorPicker').value }) }); window.location.reload(); } catch(e) { showToast(e.message); } });
    $('btnSavePrivacy')?.addEventListener('click', async () => { try { await api('/api/user/update', { method: 'POST', body: JSON.stringify({ isPrivate: $('privacyCheck').checked }) }); showToast('Сохранено', false); } catch(e) { showToast(e.message); } });
    $('btnDeleteAccount')?.addEventListener('click', async () => { if(confirm('Удалить аккаунт?')) { await api('/api/user/delete', { method: 'DELETE' }); localStorage.removeItem('caelo_token'); window.location.href='/'; } });
  }
}

// --- ЛЕНТА ---
function initFeedPage() {
  if (!me) { $('feedSection').innerHTML = '<p style="text-align:center;padding:20px;">Войдите, чтобы видеть ленту.</p>'; return; }

  $('mediaInput')?.addEventListener('change', (e) => { document.querySelector('.file-name').textContent = e.target.files[0] ? '✓ Файл' : 'Файл'; });

  const loadFeed = async () => {
    try {
      const { posts } = await api('/api/posts');
      $('posts').innerHTML = posts.map(p => {
        const canDel = p.author === me.username || ({ owner: 5, head_admin: 4, admin: 3, moderator: 2 }[me.role] || 0) >= 2;
        const canPin = ({ owner: 5, head_admin: 4, admin: 3, moderator: 2 }[me.role] || 0) >= 2;
        let media = p.mediaUrl ? (p.mediaType === 'image' ? `<img src="${p.mediaUrl}" class="post-media">` : `<video src="${p.mediaUrl}" controls class="post-media"></video>`) : '';
        return `
        <div class="post">
          ${p.pinned ? '<div style="color:var(--link);font-size:12px;margin-bottom:5px;">📌 Закреплено</div>' : ''}
          <div class="post-layout">
            ${p.avatar ? `<img src="${p.avatar}" class="post-avatar">` : `<div class="post-avatar placeholder">${p.author[0]}</div>`}
            <div class="post-content">
              <div class="post-head" style="display:flex; justify-content:space-between;">
                <div><span class="post-author" style="color:${p.authorColor}">${p.author}</span> ${p.isVerified?'<span class="verified-badge">✔</span>':''} <span style="color:var(--muted);font-size:13px;">${new Date(p.createdAt).toLocaleString()}</span></div>
                <div>
                  ${canPin ? `<button class="post-delete-btn" onclick="pinPost('${p.id}')" title="Закрепить">📌</button>` : ''}
                  ${canDel ? `<button class="post-delete-btn" onclick="deletePost('${p.id}')" title="Удалить">🗑️</button>` : ''}
                </div>
              </div>
              <div class="post-body">${p.text}</div>
              ${media}
              <div class="post-actions">
                <button class="post-action ${p.likedByMe?'liked':''}" onclick="toggleLike('${p.id}', this)">${p.likedByMe?'❤️':'🤍'} ${p.likeCount}</button>
                <button class="post-action" onclick="toggleComments('${p.id}')">💬 ${p.commentCount}</button>
                <button class="post-action" onclick="repost('${p.id}', this)">🔁 ${p.repostCount}</button>
                <button class="post-action" onclick="reportPost('${p.id}')">🚩</button>
              </div>
              <div class="comments-section" id="comments-${p.id}">
                <div id="comments-list-${p.id}"></div>
                <div class="comment-form"><input id="comment-input-${p.id}" placeholder="Комментарий..."><button onclick="postComment('${p.id}')">→</button></div>
              </div>
            </div>
          </div>
        </div>`;
      }).join('');
    } catch(e) { $('posts').textContent = 'Ошибка ленты'; }
  };
  loadFeed();

  $('btnPost')?.addEventListener('click', async () => {
    const fd = new FormData(); if ($('postText').value) fd.append('text', $('postText').value); if ($('mediaInput').files[0]) fd.append('media', $('mediaInput').files[0]);
    if (!fd.has('text') && !fd.has('media')) return;
    try { await api('/api/posts', { method: 'POST', body: fd }); $('postText').value=''; loadFeed(); } catch(e) { showToast(e.message); }
  });
}

window.pinPost = async (id) => { try { await api('/api/posts/'+id+'/pin', { method: 'POST' }); window.location.reload(); } catch(e){ showToast(e.message); } };
window.deletePost = async (id) => { if(confirm('Удалить?')) { await api('/api/posts/'+id, { method: 'DELETE' }); window.location.reload(); } };
window.toggleLike = async (id, btn) => { const d = await api('/api/posts/'+id+'/like', { method: 'POST' }); btn.className = 'post-action ' + (d.liked?'liked':''); btn.innerHTML = (d.liked?'❤️':'🤍') + ' ' + d.count; };
window.repost = async (id, btn) => { const d = await api('/api/posts/'+id+'/repost', { method: 'POST' }); btn.innerHTML = '🔁 ' + d.count; };
window.toggleComments = async (id) => { const s = $('comments-'+id); s.classList.toggle('open'); if(s.classList.contains('open')) { const { comments } = await api('/api/posts/'+id+'/comments'); $('comments-list-'+id).innerHTML = comments.map(c => `<div class="comment"><div class="comment-body"><span class="comment-author">${c.author}</span>: ${c.text}</div></div>`).join(''); } };
window.postComment = async (id) => { const inp = $('comment-input-'+id); if(!inp.value) return; await api('/api/posts/'+id+'/comments', { method: 'POST', body: JSON.stringify({ text: inp.value }) }); inp.value=''; toggleComments(id); toggleComments(id); };
window.reportPost = async (id) => { const reason = prompt('Причина жалобы:'); if(reason) { await api('/api/reports', { method: 'POST', body: JSON.stringify({ type: 'post', target: id, reason }) }); showToast('Жалоба отправлена', false); } };

// --- МЕССЕНДЖЕР ---
async function initMessagesPage() {
  if (!me) return window.location.href = '/profile';
  const { users } = await api('/api/users'); // На бэке это список всех юзеров, но нам нужны те, с кем есть диалог, либо все
  $('usersList').innerHTML = users.map(u => `<div class="contact-item" onclick="window.openChat('${u.username}')"><b>${u.username}</b> <span style="font-size:10px;color:${Date.now()-u.lastSeen<300000?'#2ea043':'gray'}">●</span></div>`).join('');

  $('btnSendMsg')?.addEventListener('click', sendMessage);
  $('msgInput')?.addEventListener('keypress', (e) => { if(e.key==='Enter') sendMessage(); });
}

let currentChatUser = null;
window.openChat = async (username) => {
  currentChatUser = username; $('chatHeader').textContent = username; $('chatInputBox').style.display = 'flex';
  const load = async () => { const { messages } = await api('/api/messages/'+username); $('messagesBox').innerHTML = messages.map(m => `<div class="msg-bubble ${m.from===me.username?'msg-out':'msg-in'}">${m.text}</div>`).join(''); $('messagesBox').scrollTop = $('messagesBox').scrollHeight; };
  await load(); setInterval(load, 3000);
};
async function sendMessage() {
  const t = $('msgInput').value.trim(); if (!t || !currentChatUser) return;
  $('msgInput').value = '';
  await api('/api/messages', { method: 'POST', body: JSON.stringify({ to: currentChatUser, text: t }) });
  const d = document.createElement('div'); d.className = 'msg-bubble msg-out'; d.textContent = t; $('messagesBox').appendChild(d); $('messagesBox').scrollTop = $('messagesBox').scrollHeight;
}

// --- АДМИНКА ---
async function initAdminPage() {
  if (!me || ({ owner: 5, head_admin: 4, admin: 3, moderator: 2 }[me.role] || 0) < 2) return window.location.href = '/';

  const stats = await api('/api/admin/stats');
  $('adminStats').innerHTML = `
    <div class="glass" style="padding:10px; flex:1; text-align:center;">Юзеры<br><b>${stats.users}</b></div>
    <div class="glass" style="padding:10px; flex:1; text-align:center;">Посты<br><b>${stats.posts}</b></div>
    <div class="glass" style="padding:10px; flex:1; text-align:center;">Жалобы<br><b style="color:var(--danger)">${stats.reports}</b></div>
    <div class="glass" style="padding:10px; flex:1; text-align:center;">Онлайн<br><b style="color:#2ea043">${stats.online}</b></div>
  `;

  const { reports } = await api('/api/admin/reports');
  $('adminReports').innerHTML = reports.filter(r => r.status === 'pending').map(r => `
    <div class="admin-row">
      <div>Жалоба от <b>${r.reporter}</b> на ${r.type} <i>${r.target}</i><br><span style="color:var(--danger)">${r.reason}</span></div>
      <button class="btn-sm" onclick="resolveReport('${r.id}')">Решено</button>
    </div>
  `).join('') || '<p style="color:var(--muted)">Жалоб нет</p>';

  const { users } = await api('/api/admin/users');
  $('adminUsers').innerHTML = users.map(u => `
    <div class="admin-row">
      <div><b>${u.username}</b> (${u.role}) ${u.banned?'<span style="color:red">[БАН]</span>':''}</div>
      <div class="admin-actions">
        <button class="btn-sm btn-premium" onclick="adminAction('toggle-premium','${u.username}')">Prem</button>
        <button class="btn-sm btn-verified" onclick="adminAction('toggle-verified','${u.username}')">Галка</button>
        ${u.banned ? `<button class="btn-sm" onclick="unban('${u.username}')">Разбан</button>` : `<button class="btn-sm" style="background:var(--danger)" onclick="openBan('${u.username}')">Бан</button>`}
        <select onchange="changeRole('${u.username}', this.value)" class="btn-sm">
          <option value="user" ${u.role==='user'?'selected':''}>Юзер</option>
          <option value="moderator" ${u.role==='moderator'?'selected':''}>Модер</option>
          <option value="admin" ${u.role==='admin'?'selected':''}>Админ</option>
        </select>
      </div>
    </div>
  `).join('');

  window.resolveReport = async (id) => { await api('/api/admin/reports/'+id, { method: 'POST' }); window.location.reload(); };
  window.changeRole = async (u, r) => { await api('/api/admin/set-role', { method: 'POST', body: JSON.stringify({ username: u, role: r }) }); showToast('Роль обновлена', false); };
  window.adminAction = async (act, u) => { await api('/api/admin/'+act, { method: 'POST', body: JSON.stringify({ username: u }) }); window.location.reload(); };
  window.unban = async (u) => { await api('/api/admin/unban', { method: 'POST', body: JSON.stringify({ username: u }) }); window.location.reload(); };
  window.openBan = (u) => { $('banTargetUsername').value = u; $('banTargetName').textContent = u; $('banModal').style.display = 'flex'; };
}

$('btnCancelBan')?.addEventListener('click', () => { $('banModal').style.display = 'none'; });
$('btnConfirmBan')?.addEventListener('click', async () => {
  const u = $('banTargetUsername').value; const r = $('banReasonInput').value || 'Без причины'; const d = $('banDurationSelect').value;
  await api('/api/admin/ban', { method: 'POST', body: JSON.stringify({ username: u, reason: r, duration: d }) });
  $('banModal').style.display = 'none'; window.location.reload();
});

document.addEventListener('DOMContentLoaded', initApp);
