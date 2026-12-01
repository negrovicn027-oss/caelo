const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('caelo_token') || null;
let me = null;
let notifInterval = null;

// Функция для защиты от XSS (экранирование HTML)
const escapeHTML = (str) => String(str).replace(/[&<>"']/g, function(m) {
  if (m === '&') return '&amp;'; if (m === '<') return '&lt;'; if (m === '>') return '&gt;'; if (m === '"') return '&quot;'; if (m === "'") return '&#039;'; return m;
});

const inlineArg = (value) => escapeHTML(JSON.stringify(String(value)).replace(/</g, '\\u003c'));
const safeColor = (value) => /^#[0-9a-fA-F]{6}$/.test(String(value || '')) ? value : '#e6edf3';
const safeUploadUrl = (value) => /^\/uploads\/[a-f0-9]{32}\.(jpg|png|gif|mp4|mp3)$/.test(String(value || '')) ? value : '';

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

let peopleSearchUsers = null;
let peopleSearchLoading = false;

function initPeopleSearch() {
  const input = $('searchInput');
  const results = $('searchResults');
  if (!input || !results) return;

  const hideResults = () => { results.style.display = 'none'; results.replaceChildren(); };
  const renderResults = (query) => {
    const q = query.trim().toLocaleLowerCase();
    results.replaceChildren();
    if (!q) return hideResults();
    const matches = (peopleSearchUsers || []).filter(u =>
      String(u.username || '').toLocaleLowerCase().includes(q)
    ).slice(0, 8);
    if (!matches.length) {
      const empty = document.createElement('div');
      empty.className = 'search-result';
      empty.textContent = 'Пользователи не найдены';
      results.appendChild(empty);
    } else {
      matches.forEach(u => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'search-result';
        item.textContent = u.username;
        item.addEventListener('click', () => {
          window.location.href = '/messages?user=' + encodeURIComponent(u.username);
        });
        results.appendChild(item);
      });
    }
    results.style.display = 'block';
  };

  input.addEventListener('input', async () => {
    if (!peopleSearchUsers && !peopleSearchLoading) {
      peopleSearchLoading = true;
      try {
        const data = await api('/api/users');
        peopleSearchUsers = data.users || [];
      } catch (e) {
        results.textContent = 'Не удалось загрузить пользователей';
        results.style.display = 'block';
      } finally {
        peopleSearchLoading = false;
      }
    }
    if (peopleSearchUsers) renderResults(input.value);
  });
  input.addEventListener('focus', () => {
    if (peopleSearchUsers && input.value.trim()) renderResults(input.value);
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('.search-box')) hideResults();
  });
}

function updateNav() {
  const logged = !!me;
  if ($('navAuth')) $('navAuth').style.display = logged ? 'none' : 'flex';
  if ($('navUser')) $('navUser').style.display = logged ? 'flex' : 'none';
  if (logged) {
    if ($('navUsername')) {
      const avatarUrl = safeUploadUrl(me.avatar);
      let h = avatarUrl ? `<img src="${escapeHTML(avatarUrl)}" style="width:24px;height:24px;border-radius:50%;margin-right:5px;vertical-align:middle;">` : '';
      h += `<span style="color:${safeColor(me.color)};font-weight:bold;">${escapeHTML(me.username)}</span>`;
      if (me.isVerified) h += ' <span class="verified-badge">✔</span>';
      if (me.isPremium) h += ' <span class="premium-crown">👑</span>';
      $('navUsername').innerHTML = h;
    }
    if ($('navAdmin') && ({ owner: 5, head_admin: 4, admin: 3, moderator: 2 }[me.role] || 0) >= 2) $('navAdmin').style.display = 'inline-block';
    initNotifs();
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
      if ($('notifBadge')) { $('notifBadge').style.display = unread > 0 ? 'flex' : 'none'; $('notifBadge').textContent = unread; }
      $('notifList').innerHTML = notifications.map(n => `
        <div class="notif-item">
          <b style="color:var(--link)">${escapeHTML(n.from)}</b> 
          ${n.type === 'like' ? 'лайкнул ваш пост' : n.type === 'comment' ? 'оставил комментарий: ' + escapeHTML(n.text) : n.type === 'follow' ? 'подписался' : 'написал: ' + escapeHTML(n.text)}
        </div>`).join('') || '<p style="color:var(--muted)">Пусто</p>';
    } catch {}
  };
  $('navNotif').onclick = () => { const p = $('notifPanel'); p.style.display = p.style.display === 'none' ? 'block' : 'none'; if(p.style.display === 'block') { load(); api('/api/notifications/read', { method: 'POST' }).then(() => { $('notifBadge').style.display = 'none'; }); } };
  await load();
  if (!notifInterval) notifInterval = setInterval(load, 10000);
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
        const mediaUrl = safeUploadUrl(p.mediaUrl);
        let media = mediaUrl ? (p.mediaType === 'image' ? `<img src="${escapeHTML(mediaUrl)}" class="post-media">` : `<video src="${escapeHTML(mediaUrl)}" controls class="post-media"></video>`) : '';
        return `
        <div class="post">
          <div class="post-layout">
            ${safeUploadUrl(p.avatar) ? `<img src="${escapeHTML(safeUploadUrl(p.avatar))}" class="post-avatar">` : `<div class="post-avatar placeholder">${escapeHTML((p.author || '?')[0])}</div>`}
            <div class="post-content">
              <div class="post-head" style="display:flex; justify-content:space-between;">
                <div><span class="post-author" style="color:${safeColor(p.authorColor)}">${escapeHTML(p.author)}</span> ${p.isVerified?'<span class="verified-badge">✔</span>':''} <span style="color:var(--muted);font-size:13px;">${new Date(p.createdAt).toLocaleString()}</span></div>
                ${canDel ? `<button class="post-delete-btn" onclick="deletePost(${inlineArg(p.id)})">🗑️</button>` : ''}
              </div>
              <div class="post-body">${escapeHTML(p.text)}</div>
              ${media}
              <div class="post-actions">
                <button class="post-action ${p.likedByMe?'liked':''}" onclick="toggleLike(${inlineArg(p.id)}, this)">${p.likedByMe?'❤️':'🤍'} ${p.likeCount}</button>
                <button class="post-action" onclick="toggleComments(${inlineArg(p.id)})">💬 ${p.commentCount}</button>
                <button class="post-action" onclick="repost(${inlineArg(p.id)}, this)">🔁 ${p.repostCount}</button>
                <button class="post-action" onclick="reportPost(${inlineArg(p.id)})">🚩</button>
              </div>
              <div class="comments-section" id="comments-${escapeHTML(p.id)}">
                <div id="comments-list-${escapeHTML(p.id)}"></div>
                <div class="comment-form"><input id="comment-input-${escapeHTML(p.id)}" placeholder="Комментарий..."><button onclick="postComment(${inlineArg(p.id)})">→</button></div>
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

window.deletePost = async (id) => { if(confirm('Удалить?')) { await api('/api/posts/'+id, { method: 'DELETE' }); window.location.reload(); } };
window.toggleLike = async (id, btn) => { const d = await api('/api/posts/'+id+'/like', { method: 'POST' }); btn.className = 'post-action ' + (d.liked?'liked':''); btn.innerHTML = (d.liked?'❤️':'🤍') + ' ' + d.count; };
window.repost = async (id, btn) => { const d = await api('/api/posts/'+id+'/repost', { method: 'POST' }); btn.innerHTML = '🔁 ' + d.count; };
window.toggleComments = async (id) => { const s = $('comments-'+id); s.classList.toggle('open'); if(s.classList.contains('open')) { const { comments } = await api('/api/posts/'+id+'/comments'); $('comments-list-'+id).innerHTML = comments.map(c => `<div class="comment"><span class="comment-author">${escapeHTML(c.author)}</span>: ${escapeHTML(c.text)}</div>`).join(''); } };
window.postComment = async (id) => { const inp = $('comment-input-'+id); if(!inp.value) return; await api('/api/posts/'+id+'/comments', { method: 'POST', body: JSON.stringify({ text: inp.value }) }); inp.value=''; toggleComments(id); toggleComments(id); };
window.reportPost = async (id) => { const reason = prompt('Причина жалобы:'); if(reason) { await api('/api/reports', { method: 'POST', body: JSON.stringify({ type: 'post', target: id, reason }) }); showToast('Жалоба отправлена', false); } };

// --- МЕССЕНДЖЕР ---
async function initMessagesPage() {
  if (!me) return window.location.href = '/profile';
  const { users } = await api('/api/users');
  $('usersList').innerHTML = users.map(u => `<div class="contact-item" onclick="window.openChat(${inlineArg(u.username)})"><b>${escapeHTML(u.username)}</b> <span style="font-size:10px;color:${Date.now()-u.lastSeen<300000?'#2ea043':'gray'}">●</span></div>`).join('');
  const requestedUser = new URLSearchParams(window.location.search).get('user');
  if (requestedUser && users.some(u => u.username === requestedUser)) await window.openChat(requestedUser);
  $('btnSendMsg')?.addEventListener('click', sendMessage);
  $('msgInput')?.addEventListener('keypress', (e) => { if(e.key==='Enter') sendMessage(); });
  $('btnClearChat')?.addEventListener('click', async () => {
    if (confirm('Очистить историю?')) { await api('/api/messages/' + window.currentChatUser, { method: 'DELETE' }); $('messagesBox').innerHTML = ''; }
  });
}

let currentChatUser = null;
window.openChat = async (username) => {
  currentChatUser = username; $('chatName').textContent = username; $('chatInputBox').style.display = 'flex'; $('btnClearChat').style.display = 'inline-block';
  const { users } = await api('/api/users'); const target = users.find(u => u.username === username);
  if (target) $('chatStatus').textContent = Date.now() - target.lastSeen < 300000 ? '(В сети)' : '(Был(а) недавно)';
  
  const load = async () => { const { messages } = await api('/api/messages/'+username); $('messagesBox').innerHTML = messages.map(m => `<div class="msg-bubble ${m.from===me.username?'msg-out':'msg-in'}">${escapeHTML(m.text)}</div>`).join(''); $('messagesBox').scrollTop = $('messagesBox').scrollHeight; };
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

  const data = await api('/api/admin/data');
  $('adminStats').innerHTML = `
    <div class="glass" style="padding:15px; flex:1; text-align:center;">Юзеры<br><b>${data.stats.users}</b></div>
    <div class="glass" style="padding:15px; flex:1; text-align:center;">Посты<br><b>${data.stats.posts}</b></div>
    <div class="glass" style="padding:15px; flex:1; text-align:center;">Жалобы<br><b style="color:var(--danger)">${data.stats.reports}</b></div>
    <div class="glass" style="padding:15px; flex:1; text-align:center;">Онлайн<br><b style="color:#2ea043">${data.stats.online}</b></div>
  `;

  $('adminReports').innerHTML = data.reports.map(r => `
    <div class="admin-row">
      <div>От <b>${escapeHTML(r.reporter)}</b> на ${escapeHTML(r.type)} <i>${escapeHTML(r.target)}</i><br><span style="color:var(--danger)">${escapeHTML(r.reason)}</span></div>
      <div class="admin-actions">
        ${r.type === 'post' ? `<button class="btn-sm" onclick="deletePost(${inlineArg(r.target)}); resolveReport(${inlineArg(r.id)})">Удалить пост</button>` : ''}
        <button class="btn-sm" onclick="resolveReport(${inlineArg(r.id)})">Решено</button>
      </div>
    </div>
  `).join('') || '<p style="color:var(--muted)">Жалоб нет</p>';

  $('adminUsers').innerHTML = data.users.map(u => `
    <div class="admin-row">
      <div><b>${escapeHTML(u.username)}</b> (${u.role}) ${u.banned?'<span style="color:red">[БАН]</span>':''}</div>
      <div class="admin-actions">
        <button class="btn-sm btn-premium" onclick="adminAction('toggle-premium',${inlineArg(u.username)})">Prem</button>
        <button class="btn-sm btn-verified" onclick="adminAction('toggle-verified',${inlineArg(u.username)})">Галка</button>
        ${u.banned ? `<button class="btn-sm" onclick="unban(${inlineArg(u.username)})">Разбан</button>` : `<button class="btn-sm" style="background:var(--danger)" onclick="openBan(${inlineArg(u.username)})">Бан</button>`}
        <select onchange="changeRole(${inlineArg(u.username)}, this.value)" class="btn-sm">
          <option value="user" ${u.role==='user'?'selected':''}>Юзер</option>
          <option value="moderator" ${u.role==='moderator'?'selected':''}>Модер</option>
          <option value="admin" ${u.role==='admin'?'selected':''}>Админ</option>
        </select>
      </div>
    </div>
  `).join('');

  $('adminLogs').innerHTML = data.logs.map(l => `
    <div style="font-size:12px; padding:8px 0; border-bottom:1px solid var(--border);">
      <b>${escapeHTML(l.admin)}</b> -> ${l.action} <i>${escapeHTML(l.target)}</i> <br> 
      <span style="color:var(--muted)">${escapeHTML(l.details)} (${new Date(l.date).toLocaleString()})</span>
    </div>
  `).join('') || '<p style="color:var(--muted)">Пусто</p>';
}

window.switchTab = (tab) => {
  document.querySelectorAll('.admin-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  event.target.classList.add('active');
  $(`tab-${tab}`).classList.add('active');
};

window.resolveReport = async (id) => { await api('/api/admin/reports/'+id, { method: 'POST' }); window.location.reload(); };
window.changeRole = async (u, r) => { await api('/api/admin/set-role', { method: 'POST', body: JSON.stringify({ username: u, role: r }) }); showToast('Роль обновлена', false); };
window.adminAction = async (act, u) => { await api('/api/admin/'+act, { method: 'POST', body: JSON.stringify({ username: u }) }); window.location.reload(); };
window.unban = async (u) => { await api('/api/admin/unban', { method: 'POST', body: JSON.stringify({ username: u }) }); window.location.reload(); };
window.openBan = (u) => { $('banTargetUsername').value = u; $('banTargetName').textContent = u; $('banModal').style.display = 'flex'; };

$('btnCancelBan')?.addEventListener('click', () => { $('banModal').style.display = 'none'; });
$('btnConfirmBan')?.addEventListener('click', async () => {
  const u = $('banTargetUsername').value; const r = $('banReasonInput').value || 'Без причины'; const d = $('banDurationSelect').value;
  await api('/api/admin/ban', { method: 'POST', body: JSON.stringify({ username: u, reason: r, duration: d }) });
  $('banModal').style.display = 'none'; window.location.reload();
});

async function initApp() {
  initTheme(); await loadMe();
  $('btnLogout')?.addEventListener('click', () => { token = null; localStorage.removeItem('caelo_token'); window.location.href='/'; });
  if ($('loginForm')) initProfilePage();
  if ($('posts')) initFeedPage();
  if ($('searchInput')) initPeopleSearch();
  if ($('chatHeader')) initMessagesPage();
  if ($('adminUsers')) initAdminPage();
}

// Запуск профиля и остального
function initProfilePage() {
  $('linkToRegister')?.addEventListener('click', (e) => { e.preventDefault(); $('loginForm').style.display='none'; $('registerForm').style.display='block'; });
  $('linkToLogin')?.addEventListener('click', (e) => { e.preventDefault(); $('registerForm').style.display='none'; $('loginForm').style.display='block'; });
  $('btnRegister')?.addEventListener('click', async () => { try { const d = await api('/api/register', { method: 'POST', body: JSON.stringify({ username: $('regUsername').value.trim(), password: $('regPassword').value }) }); token = d.token; localStorage.setItem('caelo_token', token); window.location.href='/'; } catch(e) { showToast(e.message); } });
  $('btnLogin')?.addEventListener('click', async () => { try { const d = await api('/api/login', { method: 'POST', body: JSON.stringify({ username: $('loginUsername').value.trim(), password: $('loginPassword').value }) }); token = d.token; localStorage.setItem('caelo_token', token); window.location.reload(); } catch(e) { showToast(e.message); } });

  if (me) {
    $('authSection').style.display = 'none'; $('settingsSection').style.display = 'block';
    $('profileName').innerHTML = `<span style="color:${safeColor(me.color)}">${escapeHTML(me.username)}</span>`;
    $('statusText').textContent = me.role; $('bioText').textContent = me.bio || 'Нет описания'; $('bioInput').value = me.bio || '';
    $('followersCount').textContent = me.followers.length; $('followingCount').textContent = me.following.length;
    if (safeUploadUrl(me.avatar)) { $('userAvatar').src = safeUploadUrl(me.avatar); $('userAvatar').style.display = 'block'; }
    if (safeUploadUrl(me.cover)) { $('userCover').src = safeUploadUrl(me.cover); $('userCover').style.display = 'block'; }
    
    const uploadField = async (inputId, fieldName) => { const file = $(inputId).files[0]; if (!file) return; const fd = new FormData(); fd.append(fieldName, file); try { const d = await api('/api/user/update', { method: 'POST', body: fd }); me = d.user; window.location.reload(); } catch(e) { showToast(e.message); } };
    $('avatarInput')?.addEventListener('change', () => uploadField('avatarInput', 'avatar'));
    $('coverInput')?.addEventListener('change', () => uploadField('coverInput', 'cover'));
    $('btnSaveBio')?.addEventListener('click', async () => { try { await api('/api/user/update', { method: 'POST', body: JSON.stringify({ bio: $('bioInput').value }) }); $('bioText').textContent = $('bioInput').value; showToast('Сохранено', false); } catch(e) { showToast(e.message); } });
  }
}

document.addEventListener('DOMContentLoaded', initApp);
