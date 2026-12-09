const ADMIN_TOKEN_KEY = 'silin_admin_token_v1';
const THEME_KEY = 'silin_rhine_theme';

const state = {
  token: sessionStorage.getItem(ADMIN_TOKEN_KEY) || '',
  roles: [],
  rooms: []
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  localStorage.setItem(THEME_KEY, next);
  $$('.js-theme-label').forEach((el) => {
    el.textContent = next === 'dark' ? 'NIGHT' : 'DAY';
  });
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', next === 'dark' ? '#0b0b0c' : '#e7e5e1');
}

function updateClockDisplays() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const sec = pad(now.getSeconds());
  const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const dateStr = `${days[now.getDay()]} · ${pad(now.getDate())} ${months[now.getMonth()]} ${now.getFullYear()}`;
  $$('.js-clock-hm').forEach((el) => { el.textContent = hm; });
  $$('.js-clock-sec').forEach((el) => { el.textContent = sec; });
  $$('.js-clock-date').forEach((el) => { el.textContent = dateStr; });
}

function showToast(message) {
  const container = $('#toast-container');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${escapeHtml(message)}</span>`;
  container.appendChild(el);
  setTimeout(() => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 260);
  }, 3200);
}

async function copyText(text, okMsg) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      showToast(okMsg);
      return;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const copied = document.execCommand('copy');
    ta.remove();
    if (copied) {
      showToast(okMsg);
      return;
    }
  } catch {}
  prompt('请手动复制：', text);
}

async function adminApi(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) headers['X-Admin-Token'] = state.token;
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.json);
    delete options.json;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/admin/login') {
    logoutAdmin(false);
    throw new Error(data.error || '管理员会话已失效，请重新输入管理员密钥');
  }
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

function showGate() {
  $('#admin-app').classList.add('hidden');
  $('#admin-gate').classList.remove('hidden');
  if (!window.matchMedia('(max-width: 760px), (pointer: coarse)').matches) {
    setTimeout(() => $('#admin-key-input').focus(), 30);
  }
}

function logoutAdmin(ask = true) {
  if (ask && !confirm('确定退出管理员控制台？')) return;
  state.token = '';
  sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  showGate();
}

async function loadOverview() {
  const data = await adminApi('/api/admin/overview');
  state.roles = data.roles || [];
  state.rooms = data.rooms || [];
  renderOverview();
}

function renderOverview() {
  const totalRooms = state.rooms.length;
  const totalMembers = state.rooms.reduce((sum, r) => sum + r.members.length, 0);
  const totalOnline = state.rooms.reduce((sum, r) => sum + r.members.filter((m) => m.online).length, 0);
  const totalActiveCards = state.rooms.reduce((sum, r) => sum + r.active_card_count, 0);

  $('#admin-summary').innerHTML = `
    <span>ROOMS: <b>${totalRooms}</b></span>
    <span>MEMBERS: <b>${totalMembers}</b></span>
    <span>ONLINE: <b>${totalOnline}</b></span>
    <span>ACTIVE TASKS: <b>${totalActiveCards}</b></span>
  `;

  const list = $('#admin-rooms-list');
  if (!state.rooms.length) {
    list.innerHTML = '<div class="admin-empty">还没有创建任何房间。请在上方填写房间名称并创建第一个协作房间。</div>';
    return;
  }

  const roleOptionsHtml = (selectedRole) =>
    state.roles
      .map((r) => `<option value="${r.id}" ${r.id === selectedRole ? 'selected' : ''}>${escapeHtml(r.label)}</option>`)
      .join('');

  list.innerHTML = state.rooms
    .map((room) => {
      const onlineCount = room.members.filter((m) => m.online).length;
      const roomUrl = `${window.location.origin}/?room=${encodeURIComponent(room.id)}`;

      const membersHtml = room.members.length
        ? `
          <table class="admin-member-table">
            <thead>
              <tr>
                <th>昵称</th>
                <th>职能</th>
                <th>状态</th>
                <th>今日在做</th>
                <th style="text-align:right;">操作</th>
              </tr>
            </thead>
            <tbody>
              ${room.members
                .map(
                  (m) => `
                <tr>
                  <td class="admin-member-name-cell">
                    <strong>${escapeHtml(m.name)}</strong>
                    <div class="muted-text" style="font-family:var(--mono);font-size:11px;">${escapeHtml(m.id)}</div>
                  </td>
                  <td data-label="职能">
                    <select class="member-role-select" data-member-role-select="${escapeHtml(m.id)}" aria-label="修改职能">
                      ${roleOptionsHtml(m.role)}
                    </select>
                  </td>
                  <td data-label="状态">
                    <span>
                      ${m.online ? '<span class="member-status-pill is-online">ONLINE</span>' : '<span class="member-status-pill">OFFLINE</span>'}
                      ${m.has_password ? '' : ' <span class="member-status-pill is-warn">待设密码</span>'}
                    </span>
                  </td>
                  <td class="muted-text admin-member-focus-cell" data-label="今日在做">${escapeHtml(m.today_focus || '—')}</td>
                  <td class="admin-member-actions-cell">
                    <div class="member-actions">
                      <button type="button" class="btn-secondary btn-sm" data-reset-pwd="${escapeHtml(m.id)}" data-member-name="${escapeHtml(m.name)}">重置密码</button>
                      <button type="button" class="btn-danger-outline" data-del-member="${escapeHtml(m.id)}" data-member-name="${escapeHtml(m.name)}">删除</button>
                    </div>
                  </td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        `
        : '<div class="muted-text">该房间暂无已注册成员，发送直达链接与口令给队友即可加入。</div>';

      return `
        <article class="room-card" data-room-card="${escapeHtml(room.id)}">
          <div class="room-card-head">
            <div class="room-title-group">
              <h3 class="room-name">${escapeHtml(room.name)}</h3>
              <span class="room-id-chip">${escapeHtml(room.id)}</span>
              <span class="room-stats">成员 ${room.members.length} · 在线 ${onlineCount} · 进行中 ${room.active_card_count}/${room.card_count} · 聊天 ${room.chat_count}</span>
            </div>
            <div class="room-head-actions">
              <button type="button" class="btn-secondary btn-sm" data-copy-link="${escapeHtml(roomUrl)}">复制直达链接</button>
              <button type="button" class="btn-secondary btn-sm" data-rename-room="${escapeHtml(room.id)}" data-room-name="${escapeHtml(room.name)}">重命名</button>
              <button type="button" class="btn-danger-outline" data-del-room="${escapeHtml(room.id)}" data-room-name="${escapeHtml(room.name)}">删除房间</button>
            </div>
          </div>

          <div class="room-passcode-bar">
            <div class="passcode-display">
              <span class="passcode-label">ROOM PASSCODE //</span>
              <code class="passcode-code">${escapeHtml(room.passcode)}</code>
              <button type="button" class="btn-secondary btn-sm" data-copy-pass="${escapeHtml(room.passcode)}">复制口令</button>
            </div>
            <div class="passcode-edit-row">
              <input type="text" maxlength="64" placeholder="输入新口令（≥4位）" data-new-pass-input="${escapeHtml(room.id)}" />
              <button type="button" class="btn-secondary btn-sm" data-save-pass="${escapeHtml(room.id)}">修改口令</button>
              <button type="button" class="btn-secondary btn-sm" data-regen-pass="${escapeHtml(room.id)}">随机重置</button>
            </div>
          </div>

          <div class="room-members-wrap">
            <div class="room-members-head">MEMBERS (${room.members.length})</div>
            ${membersHtml}
          </div>
        </article>
      `;
    })
    .join('');

  bindRoomCardActions();
}

function bindRoomCardActions() {
  $$('[data-copy-link]').forEach((btn) => {
    btn.addEventListener('click', () => copyText(btn.dataset.copyLink, '已复制房间直达链接'));
  });

  $$('[data-copy-pass]').forEach((btn) => {
    btn.addEventListener('click', () => copyText(btn.dataset.copyPass, '已复制房间口令'));
  });

  $$('[data-rename-room]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.renameRoom;
      const next = prompt('请输入新的房间名称：', btn.dataset.roomName);
      if (!next || !next.trim() || next.trim() === btn.dataset.roomName) return;
      try {
        const res = await adminApi(`/api/admin/rooms/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          json: { name: next.trim() }
        });
        state.rooms = res.rooms;
        renderOverview();
        showToast('房间名称已更新');
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $$('[data-save-pass]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.savePass;
      const input = document.querySelector(`[data-new-pass-input="${CSS.escape(id)}"]`);
      const passcode = input?.value.trim() || '';
      if (passcode.length < 4) {
        showToast('新口令长度至少 4 位');
        return;
      }
      try {
        const res = await adminApi(`/api/admin/rooms/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          json: { passcode }
        });
        state.rooms = res.rooms;
        renderOverview();
        showToast('房间口令已修改');
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $$('[data-regen-pass]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.regenPass;
      if (!confirm('确认随机重置该房间的加入口令？（不影响已注册老成员用个人密码登录）')) return;
      try {
        const res = await adminApi(`/api/admin/rooms/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          json: { regenerate_passcode: true }
        });
        state.rooms = res.rooms;
        renderOverview();
        showToast(`新口令已生成：${res.room.passcode}`);
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $$('[data-del-room]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delRoom;
      const name = btn.dataset.roomName;
      if (!confirm(`高危操作：确定删除房间「${name}」？\n该房间内的所有成员、任务、聊天记录和附件将被永久清除！`)) return;
      try {
        const res = await adminApi(`/api/admin/rooms/${encodeURIComponent(id)}`, { method: 'DELETE' });
        state.rooms = res.rooms;
        renderOverview();
        showToast(`已删除房间「${name}」`);
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $$('[data-member-role-select]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const memberId = sel.dataset.memberRoleSelect;
      try {
        const res = await adminApi(`/api/admin/members/${encodeURIComponent(memberId)}`, {
          method: 'PATCH',
          json: { role: sel.value }
        });
        state.rooms = res.rooms;
        renderOverview();
        showToast('成员职能已更新');
      } catch (err) {
        showToast(err.message);
        loadOverview().catch(() => {});
      }
    });
  });

  $$('[data-reset-pwd]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.resetPwd;
      const name = btn.dataset.memberName;
      if (!confirm(`重置「${name}」的登录密码？重置后该成员下次登录需凭房间口令重新设置个人密码。`)) return;
      try {
        const res = await adminApi(`/api/admin/members/${encodeURIComponent(id)}/reset-password`, { method: 'POST' });
        state.rooms = res.rooms;
        renderOverview();
        showToast(`已重置「${name}」的密码`);
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $$('[data-del-member]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delMember;
      const name = btn.dataset.memberName;
      if (!confirm(`确定删除成员「${name}」？（其未完成任务会自动退回到所在职能组待认领池）`)) return;
      try {
        const res = await adminApi(`/api/admin/members/${encodeURIComponent(id)}`, { method: 'DELETE' });
        state.rooms = res.rooms;
        renderOverview();
        showToast(`已删除成员「${name}」`);
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

function bindEvents() {
  $$('.js-theme-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cur = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
      applyTheme(cur === 'dark' ? 'light' : 'dark');
    });
  });

  $('#admin-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#admin-login-error');
    errEl.classList.add('hidden');
    try {
      const data = await adminApi('/api/admin/login', {
        method: 'POST',
        json: { admin_key: $('#admin-key-input').value }
      });
      state.token = data.token;
      sessionStorage.setItem(ADMIN_TOKEN_KEY, data.token);
      $('#admin-key-input').value = '';
      $('#admin-gate').classList.add('hidden');
      $('#admin-app').classList.remove('hidden');
      await loadOverview();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  $('#create-room-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#room-name-input').value.trim();
    const passcode = $('#room-passcode-input').value.trim();
    if (!name) return;
    try {
      const res = await adminApi('/api/admin/rooms', {
        method: 'POST',
        json: { name, passcode }
      });
      $('#room-name-input').value = '';
      $('#room-passcode-input').value = '';
      state.rooms = res.rooms;
      renderOverview();
      showToast(`已创建房间「${res.room.name}」，口令：${res.room.passcode}`);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('#btn-admin-refresh').addEventListener('click', () => {
    loadOverview().then(() => showToast('已刷新')).catch((e) => showToast(e.message));
  });

  $('#btn-admin-logout').addEventListener('click', () => logoutAdmin(true));
}

async function init() {
  applyTheme(localStorage.getItem(THEME_KEY) || 'light');
  updateClockDisplays();
  setInterval(updateClockDisplays, 1000);
  bindEvents();

  if (state.token) {
    try {
      await loadOverview();
      $('#admin-app').classList.remove('hidden');
      return;
    } catch {
      state.token = '';
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    }
  }
  showGate();
}

init();
