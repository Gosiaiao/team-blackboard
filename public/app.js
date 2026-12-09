const TOKEN_KEY = 'silin_blackboard_token_v3';

const ROLE_COLORS = {
  planner: '#ff7b00',
  coder: '#1877d2',
  artist: '#d9385a',
  writer: '#248f5c'
};

const ROLE_CODES = {
  planner: 'PLN',
  coder: 'DEV',
  artist: 'ART',
  writer: 'WRT'
};

const THEME_KEY = 'silin_rhine_theme';

const SHORT_STATUS = {
  todo: '待接取',
  in_progress: '进行中',
  review: '待验收',
  done: '已完成'
};

const PRIORITY_WEIGHT = { urgent: 0, high: 1, normal: 2 };
const STATUS_WEIGHT = { review: 0, todo: 1, in_progress: 2, done: 3 };

const state = {
  meta: null,
  token: localStorage.getItem(TOKEN_KEY) || '',
  room: null, // { id, name }
  user: null, // { id, room_id, role, name }
  members: [],
  cards: [],
  activities: [],
  notifications: { last_read_activity_id: 0, unread_count: 0, unread_items: [] },
  chatUnread: { byChannel: {}, total: 0 },
  onlineMembers: {},

  activePage: 'mine', // 'mine' | 'team' | 'chat'
  activeTeamMobileRole: null,
  activeChatChannel: 'group',
  chatMessagesByChannel: {},
  pendingChatImageUrl: null,
  showDoneInMine: false,
  showDoneInTeam: false,

  selectedAuthRoomId: new URLSearchParams(window.location.search).get('room') || localStorage.getItem('silin_last_room') || '',
  selectedAuthRole: localStorage.getItem('silin_last_role') || 'planner',
  activityHighlightBeforeId: 0,

  activeCard: null,
  pendingCommentImageUrl: null,
  activityTab: 'mentions',
  sse: null,
  sseWasDisconnected: false,
  draggingCardId: null
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function isTouchOrMobile() {
  return window.matchMedia('(max-width: 760px), (pointer: coarse)').matches;
}

function isCoarsePointer() {
  return window.matchMedia('(pointer: coarse)').matches;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatMentionsHtml(text) {
  const escaped = escapeHtml(text);
  const tokens = ['全体', '所有人', '策划', '程序', '美术', '文案'];
  for (const m of state.members) {
    if (m.name && !tokens.includes(m.name)) tokens.push(m.name);
  }
  tokens.sort((a, b) => b.length - a.length);
  const re = new RegExp(`@(${tokens.map((t) => escapeRegex(escapeHtml(t))).join('|')})`, 'g');
  return escaped.replace(re, '<span class="mention-highlight">@$1</span>');
}

function formatTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileExtTag(filename) {
  const m = String(filename || '').match(/\.([a-zA-Z0-9]+)$/);
  return m ? m[1].toUpperCase().slice(0, 6) : 'FILE';
}

function getRole(roleId) {
  const found = state.meta?.roles.find((r) => r.id === roleId);
  return {
    id: roleId,
    label: found?.label || roleId,
    code: ROLE_CODES[roleId] || String(roleId || 'OPS').slice(0, 3).toUpperCase(),
    color: ROLE_COLORS[roleId] || '#75726c'
  };
}

function padId(id) {
  return `#${String(id ?? 0).padStart(3, '0')}`;
}

function getInitial(name) {
  const s = String(name || '?').trim();
  if (!s) return '?';
  const chars = [...s];
  if (chars.length === 2 && ['小', '老', '阿', '大'].includes(chars[0])) {
    return chars[1];
  }
  return chars[0].toUpperCase();
}

function renderAvatar(name, color, sizeClass = '', isOnline = false) {
  const sz = sizeClass === 'avatar-sm' ? 'op-avatar-sm' : sizeClass;
  const cls = ['op-avatar', sz, isOnline ? 'is-online' : ''].filter(Boolean).join(' ');
  return `<span class="${cls}" style="--role-color:${color}">${escapeHtml(getInitial(name))}</span>`;
}

function iconSvg(id, cls = 'i') {
  return `<svg class="${cls}" aria-hidden="true"><use href="#${id}" /></svg>`;
}

function applyTheme(theme) {
  const isDark = theme === 'dark';
  if (isDark) {
    document.documentElement.dataset.theme = 'dark';
  } else {
    delete document.documentElement.dataset.theme;
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', isDark ? '#0b0b0c' : '#e7e5e1');
  $$('.js-theme-label').forEach((el) => {
    el.textContent = isDark ? 'LOCKDOWN' : 'DAY';
  });
  localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light');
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

function startClock() {
  updateClockDisplays();
  setInterval(updateClockDisplays, 1000);
}

function getMember(memberId) {
  return state.members.find((m) => m.id === memberId) || null;
}

function formatMemberLabel(member) {
  if (!member) return '';
  const roleLabel = getRole(member.role).label;
  return member.name === roleLabel ? member.name : `${member.name} · ${roleLabel}`;
}

function getStatusLabel(statusId) {
  return SHORT_STATUS[statusId] || statusId;
}

function getPriorityLabel(priority) {
  return { urgent: '紧急', high: '重要', normal: '常规' }[priority] || '常规';
}

function getMemberStateLabel(stateId) {
  return {
    working: '正常推进',
    waiting: '等对接',
    blocked: '卡住',
    away: '暂离'
  }[stateId] || '正常推进';
}

function sortActionableCards(cards) {
  return [...cards].sort((a, b) => {
    if (a.is_blocked !== b.is_blocked) return a.is_blocked ? -1 : 1;
    const pa = PRIORITY_WEIGHT[a.priority] ?? 2;
    const pb = PRIORITY_WEIGHT[b.priority] ?? 2;
    if (pa !== pb) return pa - pb;
    const sa = STATUS_WEIGHT[a.status] ?? 2;
    const sb = STATUS_WEIGHT[b.status] ?? 2;
    if (sa !== sb) return sa - sb;
    return (b.updated_at || 0) - (a.updated_at || 0);
  });
}

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) headers['X-Board-Token'] = state.token;
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.json);
    delete options.json;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/auth/enter') {
    logout(false);
    throw new Error(data.error || '登录失效，请重新进入');
  }
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

function showToast(message, actionText = '', onAction = null) {
  const container = $('#toast-container');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${escapeHtml(message)}</span>`;
  const dismiss = () => {
    if (el.classList.contains('is-leaving')) return;
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 260);
  };
  if (actionText && onAction) {
    const btn = document.createElement('button');
    btn.className = 'btn-secondary btn-sm';
    btn.textContent = actionText;
    btn.addEventListener('click', () => {
      el.remove();
      onAction();
    });
    el.appendChild(btn);
  }
  container.appendChild(el);
  setTimeout(dismiss, 3950);
}

// ========== Auth ==========
function getSelectedAuthRoom() {
  const rooms = state.meta?.rooms || [];
  if (!rooms.length) return null;
  const found = rooms.find((r) => r.id === state.selectedAuthRoomId);
  return found || rooms[0];
}

function isFirstTimeAuth() {
  const room = getSelectedAuthRoom();
  const roleLabel = getRole(state.selectedAuthRole).label;
  const effectiveName = ($('#auth-nickname').value.trim() || roleLabel).toLowerCase();
  const existing = (room?.members || []).find((m) => m.name.toLowerCase() === effectiveName);
  return !existing || !existing.has_password;
}

function updateAuthFirstTimeRow() {
  const hasRooms = (state.meta?.rooms || []).length > 0;
  const firstTime = hasRooms && isFirstTimeAuth();
  const row = $('#auth-first-row');
  row.classList.toggle('hidden', !firstTime);
  $('#auth-password-confirm').required = firstTime;
  $('#auth-passcode').required = firstTime;
  $('#auth-password-label').textContent = firstTime ? '设置密码 // SET KEY' : '密码 // ACCESS KEY';
  $('#auth-password').placeholder = firstTime ? '设置你的密码（至少4位）' : '输入你的密码';
  $('#auth-submit-btn').disabled = !hasRooms;
  const submitLabel = $('#auth-submit-btn .submit-label') || $('#auth-submit-btn');
  submitLabel.textContent = !hasRooms ? '暂无可用房间' : (firstTime ? '首次进入' : '进入');
}

function renderAuthGate() {
  const rooms = state.meta?.rooms || [];
  const roomSelect = $('#auth-room');
  const noRoomsHint = $('#auth-no-rooms-hint');

  if (!rooms.length) {
    state.selectedAuthRoomId = '';
    roomSelect.innerHTML = '<option value="">（尚未创建房间）</option>';
    roomSelect.disabled = true;
    noRoomsHint.classList.remove('hidden');
  } else {
    roomSelect.disabled = false;
    noRoomsHint.classList.add('hidden');
    if (!rooms.some((r) => r.id === state.selectedAuthRoomId)) {
      state.selectedAuthRoomId = rooms[0].id;
    }
    roomSelect.innerHTML = rooms
      .map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)} (${r.member_count}人)</option>`)
      .join('');
    roomSelect.value = state.selectedAuthRoomId;
  }

  const roleGrid = $('#auth-role-grid');
  roleGrid.innerHTML = state.meta.roles
    .map((r) => {
      const color = ROLE_COLORS[r.id] || '#75726c';
      const code = ROLE_CODES[r.id] || r.id.slice(0, 3).toUpperCase();
      return `
        <button type="button" class="role-pick-btn ${state.selectedAuthRole === r.id ? 'selected' : ''}"
          data-role="${r.id}" style="--role-color:${color}">
          <span class="role-pick-code">${escapeHtml(code)}</span>
          <span class="role-pick-label">${escapeHtml(r.label)}</span>
        </button>
      `;
    })
    .join('');

  roleGrid.querySelectorAll('[data-role]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedAuthRole = btn.dataset.role;
      renderAuthGate();
    });
  });

  // Autocomplete suggestions for existing members in the chosen room & role
  const currentRoom = getSelectedAuthRoom();
  const roleMembers = (currentRoom?.members || []).filter((m) => m.role === state.selectedAuthRole);
  $('#auth-name-list').innerHTML = roleMembers
    .map((m) => `<option value="${escapeHtml(m.name)}"></option>`)
    .join('');

  updateAuthFirstTimeRow();
}

async function showAuthGate() {
  $('#app').classList.add('hidden');
  $('#auth-gate').classList.remove('hidden');
  try {
    state.meta = await api('/api/meta');
  } catch {}
  const lastName = localStorage.getItem('silin_last_name') || '';
  if (lastName && !$('#auth-nickname').value) {
    $('#auth-nickname').value = lastName;
  }
  $('#auth-password').value = '';
  $('#auth-password-confirm').value = '';
  renderAuthGate();
}

function logout(askConfirm = true) {
  if (askConfirm && !confirm('切换成员或退出当前房间？')) return;
  if (state.sse) {
    state.sse.close();
    state.sse = null;
  }
  state.token = '';
  state.room = null;
  state.user = null;
  state.chatMessagesByChannel = {};
  state.chatUnread = { byChannel: {}, total: 0 };
  state.activeTeamMobileRole = null;
  state.activeChatChannel = 'group';
  state.pendingChatImageUrl = null;
  localStorage.removeItem(TOKEN_KEY);
  closeDetailDrawer();
  closeActivityDrawer();
  showAuthGate();
}

// ========== Data & SSE ==========
async function loadState() {
  const data = await api('/api/state');
  state.room = data.room || null;
  state.user = data.user;
  state.members = data.members;
  state.cards = data.cards;
  state.activities = data.activities;
  state.notifications = data.notifications;
  state.chatUnread = data.chatUnread || { byChannel: {}, total: 0 };
  state.onlineMembers = data.onlineMembers || {};
  populateSelects();
  renderAll();
  if (state.activePage === 'chat') {
    loadChatChannel(state.activeChatChannel, false).catch(() => {});
  }
}

function connectSSE() {
  if (state.sse) state.sse.close();
  const es = new EventSource(`/api/events?token=${encodeURIComponent(state.token)}`);
  state.sse = es;

  es.addEventListener('open', () => {
    if (state.sseWasDisconnected) {
      state.sseWasDisconnected = false;
      loadState().catch(() => {});
    }
  });

  es.addEventListener('error', () => {
    state.sseWasDisconnected = true;
  });

  es.addEventListener('presence', (e) => {
    try {
      state.onlineMembers = JSON.parse(e.data).onlineMembers || {};
      if (state.activePage === 'team') renderTeamPage();
      if (state.activePage === 'chat') renderChatSidebar();
    } catch {}
  });

  es.addEventListener('chat_message', (e) => {
    try {
      handleIncomingChatMessage(JSON.parse(e.data));
    } catch (err) {
      console.error('SSE chat error', err);
    }
  });

  es.addEventListener('board_update', (e) => {
    try {
      const payload = JSON.parse(e.data);
      if (payload.room) state.room = payload.room;
      if (payload.members) {
        state.members = payload.members;
        populateTargetSelects();
      }
      if (payload.cards) state.cards = payload.cards;
      if (payload.activity) {
        state.activities = [payload.activity, ...state.activities.filter((a) => a.id !== payload.activity.id)].slice(0, 60);
        handleIncomingActivity(payload.activity);
      }

      if (payload.type === 'card_deleted' && state.activeCard && state.activeCard.id === payload.deletedId) {
        closeDetailDrawer();
        showToast('该任务已被撤回或删除');
      } else if (payload.card && state.activeCard && state.activeCard.id === payload.card.id) {
        syncOpenDetailDrawer(payload.card);
      }

      renderAll();
      if (!$('#activity-backdrop').classList.contains('hidden')) {
        renderActivityList();
      }
    } catch (err) {
      console.error('SSE update error', err);
    }
  });
}

function handleIncomingActivity(act) {
  if (!state.user) return;
  if (act.actor_id !== state.user.id && Array.isArray(act.target_member_ids) && act.target_member_ids.includes(state.user.id)) {
    state.notifications.unread_count += 1;
    state.notifications.unread_items = [act, ...state.notifications.unread_items];
    showToast(act.summary, act.card_id ? '查看' : '', act.card_id ? () => openCardDetail(act.card_id) : null);
  }
}

// ========== Selects (Role Pool + Specific Members) ==========
function buildTargetOptionsHtml() {
  const poolOpts = state.meta.roles
    .map((r) => `<option value="pool:${r.id}">${escapeHtml(r.label)}组（待认领）</option>`)
    .join('');

  const memberOpts = state.members
    .map((m) => {
      const roleLabel = getRole(m.role).label;
      const label = m.name === roleLabel ? m.name : `${m.name}（${roleLabel}）`;
      return `<option value="member:${escapeHtml(m.id)}">${escapeHtml(label)}</option>`;
    })
    .join('');

  return `
    <optgroup label="派给职能组（组内先接先得）">${poolOpts}</optgroup>
    <optgroup label="指派给具体成员">${memberOpts}</optgroup>
  `;
}

function populateTargetSelects() {
  const html = buildTargetOptionsHtml();
  for (const id of ['#new-assignee', '#handoff-to-role']) {
    const el = $(id);
    if (!el) continue;
    const prev = el.value;
    el.innerHTML = html;
    if (prev && el.querySelector(`option[value="${CSS.escape(prev)}"]`)) {
      el.value = prev;
    }
  }
}

function populateSelects() {
  populateTargetSelects();
  const memberStateOptions = state.meta.memberStates
    .map((s) => `<option value="${s.id}">${escapeHtml(s.label)}</option>`)
    .join('');
  $('#inline-my-state').innerHTML = memberStateOptions;
}

function parseTargetValue(val) {
  if (String(val || '').startsWith('member:')) {
    return { memberId: val.slice('member:'.length), role: null };
  }
  if (String(val || '').startsWith('pool:')) {
    return { memberId: null, role: val.slice('pool:'.length) };
  }
  return { memberId: null, role: state.user?.role || 'planner' };
}

// ========== Permissions & Actionability ==========
function canWorkOnCard(card) {
  return Boolean(card && state.user && card.assignee_id === state.user.id && card.status === 'in_progress');
}

function canEditSpec(card) {
  return Boolean(canWorkOnCard(card) && card.creator_id === state.user.id);
}

function canAcceptCard(card) {
  if (!card || !state.user || card.status !== 'todo') return false;
  if (card.assignee_id) return card.assignee_id === state.user.id;
  return card.assignee_role === state.user.role;
}

function canReviewCard(card) {
  return Boolean(card && state.user && card.creator_id === state.user.id && card.status === 'review');
}

function canReopenCard(card) {
  return Boolean(card && state.user && card.creator_id === state.user.id && card.status === 'done');
}

function canDeleteOrWithdraw(card) {
  if (!card || !state.user) return false;
  if (card.creator_id === state.user.id && card.status === 'todo') return true;
  if (card.creator_id === state.user.id && card.assignee_id === state.user.id && card.status !== 'done') return true;
  return false;
}

function canDragCard(card) {
  return Boolean(card && state.user && card.assignee_id === state.user.id && (card.status === 'todo' || card.status === 'in_progress'));
}

function isActionableByMe(card, me) {
  if (!card || !me || card.status === 'done') return false;
  if (card.status === 'review') return card.creator_id === me.id;
  if (card.status === 'todo') {
    return card.assignee_id ? card.assignee_id === me.id : card.assignee_role === me.role;
  }
  return card.assignee_id === me.id;
}

// ========== Rendering: Header & Page 1 (需要我处理) ==========
function renderHeader() {
  if (!state.user) return;
  const roomCodeEl = $('#header-room-code');
  if (roomCodeEl) {
    roomCodeEl.textContent = state.room?.name ? `ROOM // ${state.room.name}` : 'BLACKBOARD // OS';
  }
  const role = getRole(state.user.role);
  const meDot = $('#me-dot');
  meDot.style.setProperty('--role-color', role.color);
  meDot.textContent = role.code;
  $('#me-name').textContent = state.user.name;

  const myOpenCount = state.cards.filter((c) => isActionableByMe(c, state.user)).length;
  $('#mine-count').textContent = String(myOpenCount).padStart(2, '0');

  const badge = $('#unread-badge');
  const unread = state.notifications?.unread_count || 0;
  badge.textContent = unread > 99 ? '99+' : String(unread);
  badge.classList.toggle('hidden', unread === 0);

  const chatBadge = $('#chat-unread-badge');
  const chatTotal = state.chatUnread?.total || 0;
  chatBadge.textContent = chatTotal > 99 ? '99+' : String(chatTotal);
  chatBadge.classList.toggle('hidden', chatTotal === 0);
}

function renderMyStatusBar() {
  if (!state.user) return;
  const me = getMember(state.user.id);
  if (!me) return;
  if (document.activeElement !== $('#inline-my-state')) {
    $('#inline-my-state').value = me.state || 'working';
  }
  if (document.activeElement !== $('#inline-my-focus')) {
    $('#inline-my-focus').value = me.today_focus || '';
  }
}

function renderMinePage() {
  if (!state.user) return;
  const me = state.user;

  renderMyStatusBar();

  // 1. 需要我处理（待验收 + 职能组待认领 + 直接派给我 + 我进行中）
  const actionable = sortActionableCards(
    state.cards.filter((c) => isActionableByMe(c, me))
  );
  $('#assigned-heading').innerHTML = `<i class="sq-sm"></i>需要我处理 <span class="sec-en">QUEUE</span> <span class="section-count">${String(actionable.length).padStart(2, '0')}</span>`;

  const assignedList = $('#assigned-list');
  if (!actionable.length) {
    assignedList.innerHTML = `<div class="empty-box">当前没有需要你处理的事项</div>`;
  } else {
    assignedList.innerHTML = actionable
      .map((c) => {
        const assigneeRoleLabel = getRole(c.assignee_role).label;
        let sourceText = '';
        let actionBtns = '';
        let statusText = getStatusLabel(c.status);
        let statusTagClass = '';

        if (c.status === 'review' && c.creator_id === me.id) {
          sourceText = `${c.assignee_name || assigneeRoleLabel} 已交付，等你验收`;
          statusTagClass = 'tag-accent tag-dot';
          actionBtns = `<button class="btn-primary btn-sm" data-quick-action="approve" data-id="${c.id}">${iconSvg('i-check')}确认完成</button>`;
        } else if (c.status === 'todo' && !c.assignee_id) {
          sourceText = `${c.creator_name} 派给${assigneeRoleLabel}组`;
          statusText = '待认领';
          statusTagClass = 'tag-warn tag-dot';
          actionBtns = `<button class="btn-primary btn-sm" data-quick-action="accept" data-id="${c.id}">确认接取</button>`;
        } else if (c.status === 'todo') {
          sourceText = c.creator_id === me.id ? '自建' : `${c.creator_name} 派发给你`;
          statusTagClass = 'tag-warn tag-dot';
          actionBtns = `<button class="btn-primary btn-sm" data-quick-action="accept" data-id="${c.id}">确认接取</button>`;
        } else {
          sourceText = c.creator_id === me.id ? '自建' : `${c.creator_name} 派发`;
          statusTagClass = 'tag-ok tag-dot';
          const deliverLabel = c.creator_id === me.id ? '标记完成' : `交付给${c.creator_name}`;
          actionBtns = `<button class="btn-secondary btn-sm" data-quick-action="deliver" data-id="${c.id}">${escapeHtml(deliverLabel)}</button>`;
        }

        const rowClass = c.is_blocked
          ? 'is-blocked'
          : c.priority === 'urgent'
            ? 'is-urgent'
            : c.status === 'in_progress'
              ? 'is-in-progress'
              : '';

        return `
          <article class="issue-row ${rowClass}" data-open-card="${c.id}">
            <div class="issue-main">
              <div class="issue-top">
                <span class="issue-id">${padId(c.id)}</span>
                <h3 class="issue-title">${escapeHtml(c.title)}</h3>
                ${c.is_blocked ? '<span class="tag tag-danger">卡点</span>' : ''}
                ${c.priority === 'urgent' ? '<span class="tag tag-danger">紧急</span>' : ''}
                ${c.priority === 'high' ? '<span class="tag tag-warn">重要</span>' : ''}
                <span class="tag ${statusTagClass}">${escapeHtml(statusText)}</span>
              </div>
              ${c.is_blocked && c.blocker_note ? `<div class="issue-blocker">${iconSvg('i-alert')}<span>卡点：${escapeHtml(c.blocker_note)}</span></div>` : ''}
              ${c.description ? `<p class="issue-desc">${formatMentionsHtml(c.description)}</p>` : ''}
              <div class="issue-meta">
                <span class="meta-source">${escapeHtml(sourceText)}</span>
                ${c.comment_count ? `<span class="meta-item">${iconSvg('i-msg')}${c.comment_count}</span>` : ''}
                ${c.attachment_count ? `<span class="meta-item">${iconSvg('i-clip')}${c.attachment_count}</span>` : ''}
                <span class="meta-item">${iconSvg('i-clock')}${formatTime(c.updated_at)}</span>
              </div>
            </div>
            <div class="issue-actions">
              ${actionBtns}
            </div>
          </article>
        `;
      })
      .join('');
  }

  // 2. 提到了我
  const mentioned = sortActionableCards(
    state.cards.filter(
      (c) =>
        !isActionableByMe(c, me) &&
        c.status !== 'done' &&
        Array.isArray(c.mentioned_member_ids) &&
        c.mentioned_member_ids.includes(me.id)
    )
  );
  $('#mentioned-section').classList.toggle('hidden', mentioned.length === 0);
  $('#mentioned-list').innerHTML = mentioned
    .map((c) => {
      const ownerRole = getRole(c.assignee_role);
      const ownerLabel = c.assignee_name || `${ownerRole.label}组`;
      return `
        <div class="compact-row" data-open-card="${c.id}">
          <div class="compact-left">
            <span class="role-dot" style="--role-color:${ownerRole.color}"></span>
            <span class="compact-title">${escapeHtml(c.title)}</span>
          </div>
          <div class="compact-right">
            <span>${escapeHtml(ownerLabel)} · ${escapeHtml(getStatusLabel(c.status))}</span>
            <span>讨论 ${c.comment_count || 0}</span>
          </div>
        </div>
      `;
    })
    .join('');

  // 3. 我在等别人
  const waiting = sortActionableCards(
    state.cards.filter((c) => {
      if (c.status === 'done') return false;
      const waitingOnAssignee = c.creator_id === me.id && c.assignee_id !== me.id && (c.status === 'todo' || c.status === 'in_progress') && !isActionableByMe(c, me);
      const waitingOnReviewer = c.assignee_id === me.id && c.creator_id !== me.id && c.status === 'review';
      return waitingOnAssignee || waitingOnReviewer;
    })
  );
  $('#waiting-section').classList.toggle('hidden', waiting.length === 0);
  $('#waiting-list').innerHTML = waiting
    .map((c) => {
      const isWaitingReview = c.status === 'review' && c.assignee_id === me.id;
      const dotColor = isWaitingReview ? getRole(c.creator_role).color : getRole(c.assignee_role).color;
      const assigneeLabel = c.assignee_name || `${getRole(c.assignee_role).label}组`;
      const waitText = isWaitingReview
        ? `已交付 · 等 ${c.creator_name} 验收`
        : `等 ${assigneeLabel} · ${c.assignee_id ? getStatusLabel(c.status) : '待认领'}`;
      return `
        <div class="compact-row" data-open-card="${c.id}">
          <div class="compact-left">
            <span class="role-dot" style="--role-color:${dotColor}"></span>
            <span class="compact-title">${escapeHtml(c.title)}</span>
            ${c.is_blocked ? '<span class="tag tag-danger">卡点</span>' : ''}
          </div>
          <div class="compact-right">
            <span>${escapeHtml(waitText)}</span>
            <span>${formatTime(c.updated_at)}</span>
          </div>
        </div>
      `;
    })
    .join('');

  // 4. 已完成（折叠）
  const done = state.cards.filter(
    (c) => c.status === 'done' && (c.assignee_id === me.id || c.creator_id === me.id)
  );
  $('#done-section').classList.toggle('hidden', done.length === 0);
  $('#done-count').textContent = String(done.length);
  $('#done-list').classList.toggle('hidden', !state.showDoneInMine);
  $('#done-list').innerHTML = done
    .map(
      (c) => `
      <div class="compact-row" data-open-card="${c.id}">
        <div class="compact-left">
          <span class="done-check">${iconSvg('i-check')}</span>
          <span class="compact-title">${escapeHtml(c.title)}</span>
        </div>
        <div class="compact-right">
          <span>${escapeHtml(c.creator_name)} → ${escapeHtml(c.assignee_name || getRole(c.assignee_role).label)}</span>
          <span>${formatTime(c.updated_at)}</span>
        </div>
      </div>
    `
    )
    .join('');

  // 莱茵档案页眉与计数条
  const meRole = getRole(me.role);
  const blockedCount = actionable.filter((c) => c.is_blocked).length;
  const reviewCount = actionable.filter((c) => c.status === 'review' && c.creator_id === me.id).length;
  const greetEl = $('#hero-greet');
  greetEl.style.setProperty('--role-color', meRole.color);
  greetEl.textContent = `${me.name} · ${meRole.label}`;
  if (!actionable.length) {
    $('#hero-sub').textContent = '队列已清空 · 可切换至「全队进度」查看队友进展';
  } else {
    const extra = blockedCount
      ? `，其中 <b>${blockedCount}</b> 项卡点需优先解除`
      : reviewCount
        ? `，含 <b>${reviewCount}</b> 项待验收交付`
        : '，已按卡点与优先级排好序';
    $('#hero-sub').innerHTML = `当前轮到你处理 <b>${actionable.length}</b> 项${extra}`;
  }
  const pad2 = (n) => String(n).padStart(2, '0');
  $('#hero-stats').innerHTML = `
    <span class="tele-chip ${blockedCount ? 'is-hot' : ''}"><span>待处理</span><b>${pad2(actionable.length)}</b></span>
    ${blockedCount ? `<span class="tele-chip is-hot"><span>卡点</span><b>${pad2(blockedCount)}</b></span>` : ''}
    <span class="tele-chip"><span>等别人</span><b>${pad2(waiting.length)}</b></span>
    <span class="tele-chip"><span>已完成</span><b>${pad2(done.length)}</b></span>
  `;

  $$('#page-mine [data-open-card]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-quick-action]')) return;
      openCardDetail(Number(el.dataset.openCard));
    });
  });

  $$('#page-mine [data-quick-action]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = Number(btn.dataset.id);
      const action = btn.dataset.quickAction;
      try {
        if (action === 'accept') {
          await api(`/api/cards/${id}/accept`, { method: 'POST' });
          showToast('已确认接取，任务进入进行中');
        } else if (action === 'deliver') {
          await api(`/api/cards/${id}/deliver`, { method: 'POST', json: {} });
          showToast('已交付给需求发起人验收');
        } else if (action === 'approve') {
          await api(`/api/cards/${id}/review`, { method: 'POST', json: { decision: 'approve' } });
          showToast('已确认完成');
        }
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

// ========== Page 2: 全队进度（4列职能，支持每列多成员） ==========
function updateTeamMobileTabActive(roleId) {
  $$('#team-mobile-tabs .team-mobile-tab').forEach((btn) => {
    const active = btn.dataset.teamTab === roleId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
}

function scrollTeamColumnIntoView(roleId, behavior = 'smooth') {
  const container = $('#team-columns');
  if (!container) return;
  const colEl = container.querySelector(`[data-col-role="${CSS.escape(roleId)}"]`);
  if (!colEl) return;
  container.scrollTo({
    left: Math.max(0, colEl.offsetLeft - container.offsetLeft),
    behavior
  });
}

function renderTeamPage() {
  const container = $('#team-columns');
  const mobileTabsEl = $('#team-mobile-tabs');
  const roleCountMap = {};
  const allowDrag = !isTouchOrMobile();

  if (!state.activeTeamMobileRole && state.meta?.roles?.length) {
    state.activeTeamMobileRole = state.user?.role || state.meta.roles[0].id;
  }

  container.innerHTML = state.meta.roles
    .map((roleDef) => {
      const role = getRole(roleDef.id);
      const roleMembers = state.members.filter((m) => m.role === role.id);
      const cards = sortActionableCards(
        state.cards.filter((c) => c.assignee_role === role.id && (state.showDoneInTeam || c.status !== 'done'))
      );
      roleCountMap[role.id] = cards.length;

      const memberRowsHtml = roleMembers
        .map((m) => {
          const isMe = state.user && m.id === state.user.id;
          const isOnline = Boolean(state.onlineMembers[m.id]);
          const stateKey = m.state || 'working';
          return `
            <div class="team-member-row">
              ${renderAvatar(m.name, role.color, '', isOnline)}
              <div class="team-member-info">
                <div class="team-member-top">
                  <div class="team-member-name">
                    <span>${escapeHtml(m.name)}</span>
                    ${isMe ? '<span class="tag tag-accent">我</span>' : ''}
                  </div>
                  <div class="team-member-side">
                    ${!isMe ? `<button class="dm-link-btn" data-dm-member="${escapeHtml(m.id)}" type="button">私聊</button>` : ''}
                    <span class="state-pill state-${escapeHtml(stateKey)}">${escapeHtml(getMemberStateLabel(stateKey))}</span>
                  </div>
                </div>
                <div class="team-col-focus" title="${escapeHtml(m.today_focus || '')}">
                  ${escapeHtml(m.today_focus || '暂未填写今日在做')}
                </div>
              </div>
            </div>
          `;
        })
        .join('');

      return `
        <div class="team-col" data-col-role="${role.id}" style="--role-color:${role.color}">
          <div class="team-col-head">
            <div class="team-col-top">
              <div class="team-col-who">
                <span class="team-col-code">${escapeHtml(role.code)}</span>
                <span>${escapeHtml(role.label)}</span>
                <span class="team-col-head-meta">${roleMembers.length}人</span>
              </div>
              <span class="team-col-count">${String(cards.length).padStart(2, '0')}</span>
            </div>
            <div class="team-col-members">
              ${memberRowsHtml || '<div class="muted-text" style="padding:10px 12px;">暂无成员</div>'}
            </div>
          </div>
          <div class="team-col-body">
            ${
              cards.length
                ? cards
                    .map((c) => {
                      const unclaimed = !c.assignee_id && c.status === 'todo';
                      const statusTagCls =
                        c.status === 'in_progress'
                          ? 'tag-ok tag-dot'
                          : c.status === 'review'
                            ? 'tag-accent tag-dot'
                            : c.status === 'todo'
                              ? 'tag-warn tag-dot'
                              : c.status === 'done'
                                ? 'tag-ok'
                                : '';
                      const ownerAndStatus = unclaimed
                        ? '<span class="tag tag-warn tag-dot">待认领</span>'
                        : `${c.assignee_name ? `<span class="tag">${escapeHtml(c.assignee_name)}</span>` : ''}<span class="tag ${statusTagCls}">${escapeHtml(getStatusLabel(c.status))}</span>`;
                      return `
                        <article class="team-card ${c.is_blocked ? 'is-blocked' : ''} ${c.status === 'done' ? 'is-done' : ''}"
                          draggable="${allowDrag && canDragCard(c) ? 'true' : 'false'}" data-card-id="${c.id}" style="--role-color:${role.color}">
                          <h4 class="team-card-title">${escapeHtml(c.title)}</h4>
                          ${c.is_blocked && c.blocker_note ? `<div class="team-card-blocker">${iconSvg('i-alert')}<span>卡点：${escapeHtml(c.blocker_note)}</span></div>` : ''}
                          <div class="team-card-meta">
                            <div class="team-card-meta-left">
                              ${ownerAndStatus}
                              ${c.priority === 'urgent' ? '<span class="tag tag-danger">紧急</span>' : ''}
                              ${c.priority === 'high' ? '<span class="tag tag-warn">重要</span>' : ''}
                              ${c.comment_count ? `<span class="meta-item">${iconSvg('i-msg')}${c.comment_count}</span>` : ''}
                              ${c.attachment_count ? `<span class="meta-item">${iconSvg('i-clip')}${c.attachment_count}</span>` : ''}
                            </div>
                            <span class="team-card-time">${formatTime(c.updated_at)}</span>
                          </div>
                        </article>
                      `;
                    })
                    .join('')
                : '<div class="team-empty">暂无待办</div>'
            }
          </div>
        </div>
      `;
    })
    .join('');

  if (mobileTabsEl) {
    mobileTabsEl.innerHTML = state.meta.roles
      .map((roleDef) => {
        const role = getRole(roleDef.id);
        const count = roleCountMap[role.id] || 0;
        const active = state.activeTeamMobileRole === role.id;
        return `
          <button type="button" class="team-mobile-tab ${active ? 'active' : ''}" role="tab"
            aria-selected="${active ? 'true' : 'false'}"
            data-team-tab="${escapeHtml(role.id)}" style="--role-color:${role.color}">
            <span>${escapeHtml(role.label)}</span>
            <span class="team-mobile-tab-count">${String(count).padStart(2, '0')}</span>
          </button>
        `;
      })
      .join('');

    mobileTabsEl.querySelectorAll('[data-team-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const roleId = btn.dataset.teamTab;
        state.activeTeamMobileRole = roleId;
        updateTeamMobileTabActive(roleId);
        scrollTeamColumnIntoView(roleId, 'smooth');
      });
    });

    if (window.matchMedia('(max-width: 760px)').matches && state.activeTeamMobileRole) {
      requestAnimationFrame(() => scrollTeamColumnIntoView(state.activeTeamMobileRole, 'auto'));
    }
  }

  container.querySelectorAll('[data-dm-member]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openChatChannel(getDmChannel(state.user.id, btn.dataset.dmMember));
    });
  });

  container.querySelectorAll('.team-card').forEach((cardEl) => {
    const id = Number(cardEl.dataset.cardId);
    const card = state.cards.find((c) => c.id === id);
    cardEl.addEventListener('click', () => openCardDetail(id));
    if (!allowDrag || !canDragCard(card)) return;

    cardEl.addEventListener('dragstart', (e) => {
      state.draggingCardId = id;
      cardEl.classList.add('dragging');
      e.dataTransfer.setData('text/plain', String(id));
    });
    cardEl.addEventListener('dragend', () => {
      state.draggingCardId = null;
      cardEl.classList.remove('dragging');
      $$('.team-col.drag-over').forEach((c) => c.classList.remove('drag-over'));
    });
  });

  container.querySelectorAll('.team-col').forEach((colEl) => {
    colEl.addEventListener('dragover', (e) => {
      if (!state.draggingCardId) return;
      e.preventDefault();
      colEl.classList.add('drag-over');
    });
    colEl.addEventListener('dragleave', (e) => {
      if (!colEl.contains(e.relatedTarget)) colEl.classList.remove('drag-over');
    });
    colEl.addEventListener('drop', async (e) => {
      e.preventDefault();
      colEl.classList.remove('drag-over');
      const cardId = state.draggingCardId || Number(e.dataTransfer.getData('text/plain'));
      const targetRole = colEl.dataset.colRole;
      const card = state.cards.find((c) => c.id === cardId);
      if (!card || !canDragCard(card) || !targetRole || card.assignee_role === targetRole) return;
      try {
        await api(`/api/cards/${cardId}/handoff`, { method: 'POST', json: { to_role: targetRole } });
        showToast(`已转派给 ${getRole(targetRole).label}组（待认领）`);
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

// ========== Page 3: Team Group Chat & Per-Member Private DM ==========
function getDmChannel(memberIdA, memberIdB) {
  const sorted = [memberIdA, memberIdB].sort();
  return `dm:${sorted[0]}:${sorted[1]}`;
}

function getPeerMemberIdFromChannel(channel) {
  if (!state.user || !channel || channel === 'group') return null;
  const parts = channel.split(':');
  if (parts.length !== 3 || parts[0] !== 'dm') return null;
  return parts[1] === state.user.id ? parts[2] : parts[1];
}

function openChatChannel(channel) {
  state.activeChatChannel = channel || 'group';
  state.activePage = 'chat';
  renderAll();
  loadChatChannel(state.activeChatChannel, true);
}

async function loadChatChannel(channel, shouldFocus = false) {
  try {
    const data = await api(`/api/chat/messages?channel=${encodeURIComponent(channel)}`);
    state.chatMessagesByChannel[data.channel] = data.messages || [];
    if (data.chatUnread) state.chatUnread = data.chatUnread;
    renderHeader();
    if (state.activePage === 'chat' && state.activeChatChannel === data.channel) {
      renderChatPage(true);
      if (shouldFocus && !isTouchOrMobile()) setTimeout(() => $('#chat-input').focus(), 20);
    }
  } catch (err) {
    showToast(err.message);
  }
}

function handleIncomingChatMessage({ channel, kind, message }) {
  if (!state.user || !message) return;
  const list = state.chatMessagesByChannel[channel] || [];
  if (!list.some((m) => m.id === message.id)) {
    state.chatMessagesByChannel[channel] = [...list, message];
  }

  const viewingThis = state.activePage === 'chat' && state.activeChatChannel === channel;
  if (viewingThis) {
    renderChatMessages(false);
    if (message.sender_id !== state.user.id) {
      api('/api/chat/read', { method: 'POST', json: { channel } })
        .then((res) => {
          if (res.chatUnread) {
            state.chatUnread = res.chatUnread;
            renderHeader();
            renderChatSidebar();
          }
        })
        .catch(() => {});
    }
    return;
  }

  if (message.sender_id !== state.user.id) {
    const prev = Number(state.chatUnread?.byChannel?.[channel] || 0);
    state.chatUnread = {
      byChannel: { ...(state.chatUnread?.byChannel || {}), [channel]: prev + 1 },
      total: Number(state.chatUnread?.total || 0) + 1
    };
    renderHeader();
    if (state.activePage === 'chat') renderChatSidebar();

    const myRoleLabel = getRole(state.user.role).label;
    const mentionedMe =
      kind === 'group' &&
      (message.content.includes(`@${state.user.name}`) ||
        message.content.includes(`@${myRoleLabel}`) ||
        message.content.includes('@全体') ||
        message.content.includes('@所有人'));
    if (kind === 'dm' || mentionedMe) {
      const preview = (message.content || '[图片]').slice(0, 36);
      const prefix = kind === 'dm' ? `${message.sender_name} 私聊了你` : `全队大群 · ${message.sender_name}`;
      showToast(`${prefix}：${preview}`, '查看', () => openChatChannel(channel));
    }
  }
}

function renderChatSidebar() {
  if (!state.user) return;
  const byChannel = state.chatUnread?.byChannel || {};
  const onlineCount = Object.keys(state.onlineMembers || {}).length;

  const groupUnread = Number(byChannel.group || 0);
  $('#chat-group-list').innerHTML = `
    <button type="button" class="chat-channel-btn ${state.activeChatChannel === 'group' ? 'active' : ''}" data-channel="group">
      <span class="chat-channel-left">
        <span class="group-avatar">${iconSvg('i-users')}</span>
        <span class="chat-channel-name">全队大群</span>
      </span>
      ${groupUnread ? `<span class="badge">${groupUnread > 99 ? '99+' : groupUnread}</span>` : `<span class="muted-text">${onlineCount}在线</span>`}
    </button>
  `;

  const others = state.members.filter((m) => m.id !== state.user.id);
  $('#chat-dm-list').innerHTML = others
    .map((m) => {
      const role = getRole(m.role);
      const ch = getDmChannel(state.user.id, m.id);
      const unread = Number(byChannel[ch] || 0);
      const isOnline = Boolean(state.onlineMembers[m.id]);
      return `
        <button type="button" class="chat-channel-btn ${state.activeChatChannel === ch ? 'active' : ''}" data-channel="${escapeHtml(ch)}">
          <span class="chat-channel-left">
            ${renderAvatar(m.name, role.color, 'avatar-sm', isOnline)}
            <span class="chat-channel-name">${escapeHtml(formatMemberLabel(m))}</span>
          </span>
          ${unread ? `<span class="badge">${unread > 99 ? '99+' : unread}</span>` : ''}
        </button>
      `;
    })
    .join('');

  $$('#page-chat [data-channel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ch = btn.dataset.channel;
      if (ch === state.activeChatChannel && state.chatMessagesByChannel[ch]) {
        if (!isTouchOrMobile()) $('#chat-input').focus();
        return;
      }
      state.activeChatChannel = ch;
      renderChatPage(true);
      loadChatChannel(ch, true);
    });
  });
}

function renderChatMessages(forceScrollBottom = false) {
  const ch = state.activeChatChannel;
  const messages = state.chatMessagesByChannel[ch] || [];
  const box = $('#chat-messages');
  const wasNearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;

  if (!messages.length) {
    box.innerHTML = `<div class="chat-empty">${ch === 'group' ? '全队大群暂无消息，发一句打个招呼吧' : '暂无私聊记录，只有你和对方能看到这里的消息'}</div>`;
    return;
  }

  box.innerHTML = messages
    .map((m) => {
      const senderColor = getRole(m.sender_role).color;
      const isMine = state.user && m.sender_id === state.user.id;
      return `
        <div class="chat-row ${isMine ? 'is-mine' : ''}" style="--author-color:${senderColor}">
          ${renderAvatar(m.sender_name, senderColor, 'avatar-sm')}
          <div class="chat-bubble-wrap">
            <div class="chat-msg-head">
              <span class="chat-msg-author">${escapeHtml(m.sender_name)}</span>
              <span class="chat-msg-time">${formatTime(m.created_at)}</span>
            </div>
            <div class="chat-msg ${isMine ? 'is-mine' : ''}">
              ${m.content ? `<div class="chat-msg-body">${formatMentionsHtml(m.content)}</div>` : ''}
              ${
                m.image_url
                  ? `<img class="comment-img" src="${escapeHtml(m.image_url)}" alt="聊天图片"
                      data-lightbox-url="${escapeHtml(m.image_url)}"
                      data-lightbox-caption="${escapeHtml(m.sender_name)}" />`
                  : ''
              }
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  box.querySelectorAll('[data-lightbox-url]').forEach((img) => {
    img.addEventListener('click', () => openLightbox(img.dataset.lightboxUrl, img.dataset.lightboxCaption));
  });

  if (forceScrollBottom || wasNearBottom) {
    requestAnimationFrame(() => {
      box.scrollTop = box.scrollHeight;
    });
  }
}

function renderChatPage(forceScrollBottom = false) {
  renderChatSidebar();
  const ch = state.activeChatChannel;
  const peerId = getPeerMemberIdFromChannel(ch);

  if (peerId) {
    const peerMember = getMember(peerId);
    const peerColor = peerMember ? getRole(peerMember.role).color : '#9ba8a3';
    const peerLabel = peerMember ? formatMemberLabel(peerMember) : peerId;
    const isOnline = Boolean(state.onlineMembers[peerId]);
    $('#chat-head-title').innerHTML = `${renderAvatar(peerMember?.name || peerId, peerColor, 'avatar-sm', isOnline)}<span>与 ${escapeHtml(peerLabel)} 私聊</span>`;
    $('#chat-head-sub').textContent = `${isOnline ? '对方在线 · ' : ''}仅你与对方可见`;
    $('#chat-mention-bar').classList.add('hidden');
  } else {
    $('#chat-head-title').innerHTML = `<span class="group-avatar">${iconSvg('i-users')}</span><span>全队大群</span>`;
    $('#chat-head-sub').textContent = `全队 ${state.members.length} 人可见`;
    $('#chat-mention-bar').classList.remove('hidden');
  }

  renderChatMessages(forceScrollBottom);
}

function renderAll() {
  renderHeader();
  $('#page-mine').classList.toggle('hidden', state.activePage !== 'mine');
  $('#page-team').classList.toggle('hidden', state.activePage !== 'team');
  $('#page-chat').classList.toggle('hidden', state.activePage !== 'chat');
  $$('.nav-tab').forEach((t) => t.classList.toggle('active', t.dataset.page === state.activePage));

  if (state.activePage === 'mine') {
    renderMinePage();
  } else if (state.activePage === 'team') {
    renderTeamPage();
  } else {
    renderChatPage(false);
  }
}

// ========== Detail Drawer ==========
async function openCardDetail(cardId) {
  try {
    const { card } = await api(`/api/cards/${cardId}`);
    state.activeCard = card;
    state.pendingCommentImageUrl = null;
    $('#comment-paste-preview').classList.add('hidden');
    renderDetailDrawer(card, true);
    $('#detail-backdrop').classList.remove('hidden');
  } catch (err) {
    showToast(err.message);
  }
}

function closeDetailDrawer() {
  state.activeCard = null;
  state.pendingCommentImageUrl = null;
  $('#detail-backdrop').classList.add('hidden');
}

function syncOpenDetailDrawer(updatedCard) {
  state.activeCard = updatedCard;
  const activeId = document.activeElement?.id;
  const isEditing = ['detail-title', 'detail-desc', 'detail-blocker-note', 'assignee-blocker-note'].includes(activeId);
  renderDetailDrawer(updatedCard, !isEditing);
}

function renderDetailDrawer(card, updateFormFields = true) {
  const assigneeRole = getRole(card.assignee_role);
  const assigneeLabel = card.assignee_name || `${assigneeRole.label}组（待认领）`;
  const working = canWorkOnCard(card);
  const editableSpec = canEditSpec(card);
  const acceptable = canAcceptCard(card);
  const reviewable = canReviewCard(card);
  const reopenable = canReopenCard(card);
  const deletable = canDeleteOrWithdraw(card);
  const isSelfTask = card.creator_id === card.assignee_id;

  $('#detail-id-tag').textContent = padId(card.id);
  const roTag = $('#detail-readonly-tag');
  let isHighlightedTag = true;
  if (working) {
    roTag.textContent = '进行中';
  } else if (acceptable) {
    roTag.textContent = card.assignee_id ? '待接取' : '待认领';
  } else if (reviewable) {
    roTag.textContent = '待你验收';
  } else if (card.status === 'review' && card.assignee_id === state.user?.id) {
    roTag.textContent = `等 ${card.creator_name} 验收`;
  } else {
    roTag.textContent = '只读';
    isHighlightedTag = false;
  }
  roTag.classList.toggle('meta-chip-accent', isHighlightedTag);
  roTag.classList.remove('hidden');
  $('#detail-flow-tag').textContent = `${card.creator_name} 发起 → ${assigneeLabel}`;

  // Workflow action bars
  $('#detail-accept-bar').classList.toggle('hidden', !acceptable);
  if (acceptable) {
    $('#accept-bar-text').textContent = card.assignee_id
      ? `${card.creator_name} 派发给你，确认接取后进入「进行中」`
      : `${card.creator_name} 派发给${assigneeRole.label}组，确认接取后归你负责`;
  }

  $('#detail-deliver-bar').classList.toggle('hidden', !working);
  if (working) {
    $('#deliver-bar-title').textContent = isSelfTask
      ? '完成后标记为已完成'
      : `完成后交付给 ${card.creator_name} 验收`;
    $('#btn-deliver-card').textContent = isSelfTask ? '标记完成' : `交付给 ${card.creator_name}`;
  }

  $('#detail-review-bar').classList.toggle('hidden', !reviewable);
  if (reviewable) {
    $('#review-bar-title').textContent = `${card.assignee_name || assigneeRole.label} 已交付此任务，请决定是否完成`;
  }

  $('#detail-reopen-bar').classList.toggle('hidden', !reopenable);

  const delBtn = $('#btn-delete-card');
  delBtn.classList.toggle('hidden', !deletable);
  delBtn.textContent = card.status === 'todo' && !isSelfTask ? '撤回' : '删除';

  $('#detail-edit-section').classList.toggle('hidden', !editableSpec);
  $('#detail-readonly-section').classList.toggle('hidden', editableSpec);
  $('#detail-blocker-section').classList.toggle('hidden', !(working && !editableSpec));
  $('#detail-handoff-section').classList.toggle('hidden', !working);
  $('#btn-upload-attachment').classList.toggle('hidden', !working);

  if (editableSpec) {
    $('#detail-updated-at').textContent = `更新于 ${formatTime(card.updated_at)}`;
    if (updateFormFields) {
      $('#detail-title').value = card.title;
      $('#detail-priority').value = card.priority;
      $('#detail-desc').value = card.description || '';
      $('#detail-blocked').checked = Boolean(card.is_blocked);
      $('#detail-blocker-note').value = card.blocker_note || '';
      $('#detail-blocker-note').classList.toggle('hidden', !card.is_blocked);
    }
  } else {
    $('#ro-title').textContent = card.title;
    const priorityTagClass = card.priority === 'urgent' ? 'tag-danger' : card.priority === 'high' ? 'tag-warn' : '';
    const roStatusCls =
      card.status === 'in_progress' || card.status === 'done'
        ? 'tag-ok tag-dot'
        : card.status === 'review'
          ? 'tag-accent tag-dot'
          : 'tag-warn tag-dot';
    $('#ro-meta').innerHTML = `
      <span class="tag ${roStatusCls}">${escapeHtml(card.assignee_id ? getStatusLabel(card.status) : '待认领')}</span>
      <span class="tag">负责：${escapeHtml(assigneeLabel)}</span>
      <span class="tag ${priorityTagClass}">优先级：${escapeHtml(getPriorityLabel(card.priority))}</span>
      ${card.is_blocked ? '<span class="tag tag-danger">卡点</span>' : ''}
    `;
    const roBlocker = $('#ro-blocker');
    if (card.is_blocked) {
      roBlocker.innerHTML = `${iconSvg('i-alert')}<span>卡点说明：${escapeHtml(card.blocker_note || '需协助确认')}</span>`;
      roBlocker.classList.remove('hidden');
    } else {
      roBlocker.classList.add('hidden');
    }
    $('#ro-desc').innerHTML = card.description
      ? formatMentionsHtml(card.description)
      : '<span class="muted-text">暂无详细说明</span>';
    $('#ro-updated-at').textContent = `更新于 ${formatTime(card.updated_at)}`;

    if (working && updateFormFields) {
      $('#assignee-blocked').checked = Boolean(card.is_blocked);
      $('#assignee-blocker-note').value = card.blocker_note || '';
      $('#assignee-blocker-note').classList.toggle('hidden', !card.is_blocked);
    }
  }

  if (working && updateFormFields) {
    const otherMember = state.members.find((m) => m.id !== state.user.id);
    if (otherMember) {
      $('#handoff-to-role').value = `member:${otherMember.id}`;
    }
  }

  // Attachments
  const attEmpty = $('#attachments-empty');
  const attGrid = $('#attachments-grid');
  const attFiles = $('#attachments-files');
  const attachments = card.attachments || [];
  const imageAtts = attachments.filter((a) => a.is_image || /^image\/(png|jpeg|webp|gif)$/.test(a.mime_type || ''));
  const fileAtts = attachments.filter((a) => !imageAtts.includes(a));

  $('#dropzone').classList.toggle('hidden', !working && attachments.length === 0);
  attEmpty.classList.toggle('hidden', attachments.length > 0);

  attGrid.classList.toggle('hidden', imageAtts.length === 0);
  attGrid.innerHTML = imageAtts
    .map(
      (a) => `
      <div class="att-item">
        <img src="${escapeHtml(a.url)}" alt="${escapeHtml(a.filename)}"
          data-lightbox-url="${escapeHtml(a.url)}"
          data-lightbox-caption="${escapeHtml(`${a.filename} · ${a.uploader_name}`)}" />
        <div class="att-meta">
          <span class="att-name" title="${escapeHtml(a.filename)}">${escapeHtml(a.filename)}</span>
          ${working ? `<button class="att-del" data-del-att="${a.id}" title="删除">×</button>` : ''}
        </div>
      </div>
    `
    )
    .join('');

  attFiles.classList.toggle('hidden', fileAtts.length === 0);
  attFiles.innerHTML = fileAtts
    .map(
      (a) => `
      <div class="file-row">
        <div class="file-row-left">
          <span class="file-ext">${escapeHtml(getFileExtTag(a.filename))}</span>
          <span class="file-name" title="${escapeHtml(a.filename)}">${escapeHtml(a.filename)}</span>
        </div>
        <div class="file-row-right">
          <span>${formatBytes(a.size)}</span>
          <span>${escapeHtml(a.uploader_name)}</span>
          <a class="btn-secondary btn-sm" href="${escapeHtml(a.url)}?download=1" download="${escapeHtml(a.filename)}">下载</a>
          ${working ? `<button class="att-del" data-del-att="${a.id}" title="删除">×</button>` : ''}
        </div>
      </div>
    `
    )
    .join('');

  attGrid.querySelectorAll('[data-lightbox-url]').forEach((img) => {
    img.addEventListener('click', () => openLightbox(img.dataset.lightboxUrl, img.dataset.lightboxCaption));
  });
  $('#dropzone').querySelectorAll('[data-del-att]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('删除这个附件？')) return;
      try {
        await api(`/api/attachments/${btn.dataset.delAtt}`, { method: 'DELETE' });
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  // Comments
  const comments = card.comments || [];
  $('#comment-count-label').textContent = `${comments.length} 条`;
  const list = $('#comments-list');
  const prevCount = Number(list.dataset.count || 0);
  const wasNearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
  const shouldScrollBottom = updateFormFields || comments.length > prevCount || wasNearBottom;
  list.dataset.count = String(comments.length);

  list.innerHTML = comments.length
    ? comments
        .map((c) => {
          const author = getRole(c.author_role);
          const isSystem = c.kind === 'handoff' || c.kind === 'system';
          const kindBadge =
            c.kind === 'handoff'
              ? '<span class="comment-kind">流转</span>'
              : c.kind === 'system'
                ? '<span class="comment-kind">状态</span>'
                : '';
          return `
            <div class="comment-row ${isSystem ? 'is-system' : ''}" style="--author-color:${author.color}">
              ${renderAvatar(c.author_name, author.color, 'avatar-sm')}
              <div class="comment-item">
                <div class="comment-head">
                  <span class="comment-author">${escapeHtml(c.author_name)}${kindBadge}</span>
                  <span class="comment-time">${formatTime(c.created_at)}</span>
                </div>
                <div class="comment-body">${formatMentionsHtml(c.content)}</div>
                ${
                  c.image_url
                    ? `<img class="comment-img" src="${escapeHtml(c.image_url)}" alt="附图"
                        data-lightbox-url="${escapeHtml(c.image_url)}"
                        data-lightbox-caption="${escapeHtml(c.author_name)}" />`
                    : ''
                }
              </div>
            </div>
          `;
        })
        .join('')
    : '<div class="comments-empty">暂无讨论，发一条消息同步进展吧</div>';

  list.querySelectorAll('[data-lightbox-url]').forEach((img) => {
    img.addEventListener('click', () => openLightbox(img.dataset.lightboxUrl, img.dataset.lightboxCaption));
  });

  if (shouldScrollBottom) {
    requestAnimationFrame(() => {
      list.scrollTop = list.scrollHeight;
    });
  }
}

// ========== Uploads ==========
async function uploadFile(file, cardId = null) {
  if (!file) throw new Error('请选择文件');
  if (cardId === null && !file.type.startsWith('image/')) {
    throw new Error('讨论区与聊天仅支持 PNG / JPG / WEBP / GIF 图片');
  }
  const headers = {
    'Content-Type': file.type || 'application/octet-stream',
    'X-Filename': encodeURIComponent(file.name || `file-${Date.now()}.png`)
  };
  if (cardId !== null) headers['X-Card-Id'] = String(cardId);
  return api('/api/uploads', { method: 'POST', headers, body: file });
}

async function handleAttachmentUpload(files) {
  if (!state.activeCard || !files?.length) return;
  for (const file of files) {
    try {
      showToast(`正在上传 ${file.name || '文件'}...`);
      await uploadFile(file, state.activeCard.id);
      showToast(`已上传 ${file.name || '文件'}`);
    } catch (err) {
      showToast(err.message);
    }
  }
}

// ========== Activity Drawer (click to open & mark all read immediately) ==========
function openActivityDrawer() {
  state.activityHighlightBeforeId = state.notifications?.last_read_activity_id || 0;
  renderActivityList();
  $('#activity-backdrop').classList.remove('hidden');

  if ((state.notifications?.unread_count || 0) > 0) {
    state.notifications.unread_count = 0;
    state.notifications.unread_items = [];
    renderHeader();
    api('/api/notifications/read', { method: 'POST' })
      .then((res) => {
        state.notifications.last_read_activity_id = res.last_read_activity_id;
      })
      .catch(() => {});
  }
}

function closeActivityDrawer() {
  $('#activity-backdrop').classList.add('hidden');
}

function renderActivityList() {
  const list = $('#activity-list');
  const highlightThreshold = state.activityHighlightBeforeId;
  const items = state.activityTab === 'mentions'
    ? state.activities.filter(
        (a) => a.actor_id !== state.user.id && Array.isArray(a.target_member_ids) && a.target_member_ids.includes(state.user.id)
      )
    : state.activities;

  if (!items.length) {
    list.innerHTML = '<div class="activity-empty">暂无相关动态</div>';
    return;
  }

  list.innerHTML = items
    .map((a) => {
      const isUnread = a.id > highlightThreshold && a.actor_id !== state.user.id && a.target_member_ids.includes(state.user.id);
      const actorRole = getRole(a.actor_role);
      return `
        <div class="activity-item ${isUnread ? 'unread' : ''}" data-act-card="${a.card_id || ''}">
          ${renderAvatar(a.actor_name || actorRole.label, actorRole.color, 'avatar-sm')}
          <div class="activity-body">
            <div class="activity-summary">${formatMentionsHtml(a.summary)}</div>
            <div class="activity-time">${formatTime(a.created_at)}</div>
          </div>
        </div>
      `;
    })
    .join('');

  list.querySelectorAll('.activity-item').forEach((el) => {
    el.addEventListener('click', () => {
      const cardId = Number(el.dataset.actCard);
      if (cardId) {
        closeActivityDrawer();
        openCardDetail(cardId);
      }
    });
  });
}

// ========== Lightbox ==========
function openLightbox(url, caption = '') {
  $('#lightbox-img').src = url;
  $('#lightbox-caption').textContent = caption;
  $('#lightbox-download').href = `${url}?download=1`;
  $('#lightbox').classList.remove('hidden');
}

function closeLightbox() {
  $('#lightbox').classList.add('hidden');
  $('#lightbox-img').src = '';
}

// ========== Static Events ==========
function bindStaticEvents() {
  $('#auth-room').addEventListener('change', (e) => {
    state.selectedAuthRoomId = e.target.value;
    $('#auth-error').classList.add('hidden');
    renderAuthGate();
  });

  $('#auth-nickname').addEventListener('input', () => {
    $('#auth-error').classList.add('hidden');
    updateAuthFirstTimeRow();
  });

  $('#auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#auth-error');
    errEl.classList.add('hidden');
    if (!state.selectedAuthRoomId) {
      errEl.textContent = '请先由管理员在管理面板创建房间';
      errEl.classList.remove('hidden');
      return;
    }
    const name = $('#auth-nickname').value.trim();
    const password = $('#auth-password').value;
    const firstTime = isFirstTimeAuth();

    if (firstTime) {
      if (password.length < 4) {
        errEl.textContent = '首次设置密码长度至少为 4 位';
        errEl.classList.remove('hidden');
        return;
      }
      if (password !== $('#auth-password-confirm').value) {
        errEl.textContent = '两次输入的密码不一致';
        errEl.classList.remove('hidden');
        return;
      }
    }

    try {
      const data = await api('/api/auth/enter', {
        method: 'POST',
        json: {
          room_id: state.selectedAuthRoomId,
          role: state.selectedAuthRole,
          name,
          password,
          confirm_password: firstTime ? $('#auth-password-confirm').value : undefined,
          passcode: firstTime ? $('#auth-passcode').value : undefined
        }
      });
      state.token = data.token;
      localStorage.setItem(TOKEN_KEY, data.token);
      localStorage.setItem('silin_last_room', data.user.room_id);
      localStorage.setItem('silin_last_role', data.user.role);
      localStorage.setItem('silin_last_name', data.user.name);
      $('#auth-password').value = '';
      $('#auth-password-confirm').value = '';
      $('#auth-passcode').value = '';
      $('#auth-gate').classList.add('hidden');
      $('#app').classList.remove('hidden');
      await loadState();
      connectSSE();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  // Top nav tabs
  $$('.nav-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.activePage = tab.dataset.page;
      renderAll();
      if (state.activePage === 'chat') {
        loadChatChannel(state.activeChatChannel, true);
      }
    });
  });

  // Chat composer
  const submitChatMessage = async () => {
    const content = $('#chat-input').value.trim();
    if (!content && !state.pendingChatImageUrl) return;
    try {
      const res = await api('/api/chat/messages', {
        method: 'POST',
        json: {
          channel: state.activeChatChannel,
          content,
          image_url: state.pendingChatImageUrl
        }
      });
      $('#chat-input').value = '';
      $('#chat-input').style.height = '';
      state.pendingChatImageUrl = null;
      $('#chat-paste-preview').classList.add('hidden');
      if (res.chatUnread) {
        state.chatUnread = res.chatUnread;
        renderHeader();
      }
    } catch (err) {
      showToast(err.message);
    }
  };

  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    submitChatMessage();
  });

  const chatInput = $('#chat-input');
  if (isTouchOrMobile()) {
    chatInput.rows = 1;
    chatInput.placeholder = '输入消息，支持点击下方发图片';
    const commentInput = $('#comment-input');
    if (commentInput) {
      commentInput.rows = 2;
      commentInput.placeholder = '输入讨论内容，可点击下方发图片';
    }
  }

  chatInput.addEventListener('input', () => {
    if (!isTouchOrMobile()) return;
    chatInput.style.height = 'auto';
    chatInput.style.height = `${Math.min(chatInput.scrollHeight, 120)}px`;
  });

  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isCoarsePointer()) {
      e.preventDefault();
      submitChatMessage();
    }
  });

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => {
      if (state.activePage === 'chat' && document.activeElement === chatInput) {
        const box = $('#chat-messages');
        if (box) requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
      }
    });
  }

  $$('.chat-mention-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = $('#chat-input');
      const token = `${btn.dataset.mention} `;
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? input.value.length;
      input.value = input.value.slice(0, start) + token + input.value.slice(end);
      input.focus();
      input.selectionStart = input.selectionEnd = start + token.length;
    });
  });

  $('#chat-img-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const uploaded = await uploadFile(file, null);
      state.pendingChatImageUrl = uploaded.url;
      $('#chat-paste-img').src = uploaded.url;
      $('#chat-paste-preview').classList.remove('hidden');
      $('#chat-input').focus();
    } catch (err) {
      showToast(err.message);
    }
  });

  $('#btn-clear-chat-img').addEventListener('click', () => {
    state.pendingChatImageUrl = null;
    $('#chat-paste-preview').classList.add('hidden');
  });

  // Inline save my status
  const saveMyStatus = async () => {
    try {
      await api('/api/members/me', {
        method: 'PATCH',
        json: {
          state: $('#inline-my-state').value,
          today_focus: $('#inline-my-focus').value.trim()
        }
      });
      showToast('今日进度已更新');
    } catch (err) {
      showToast(err.message);
    }
  };
  $('#btn-save-my-status').addEventListener('click', saveMyStatus);
  $('#inline-my-state').addEventListener('change', saveMyStatus);
  $('#inline-my-focus').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveMyStatus();
    }
  });

  $('#btn-toggle-done').addEventListener('click', () => {
    state.showDoneInMine = !state.showDoneInMine;
    $('#done-list').classList.toggle('hidden', !state.showDoneInMine);
  });

  $('#team-show-done').addEventListener('change', (e) => {
    state.showDoneInTeam = e.target.checked;
    renderTeamPage();
  });

  // Sync mobile division tabs when swiping horizontally across team columns
  let teamScrollRaf = 0;
  $('#team-columns').addEventListener(
    'scroll',
    () => {
      if (!window.matchMedia('(max-width: 760px)').matches) return;
      if (teamScrollRaf) return;
      teamScrollRaf = requestAnimationFrame(() => {
        teamScrollRaf = 0;
        const container = $('#team-columns');
        const cols = [...container.querySelectorAll('.team-col')];
        if (!cols.length) return;
        const viewCenter = container.scrollLeft + container.clientWidth / 2;
        let closestRole = cols[0].dataset.colRole;
        let minDist = Infinity;
        for (const col of cols) {
          const colCenter = col.offsetLeft - container.offsetLeft + col.offsetWidth / 2;
          const dist = Math.abs(colCenter - viewCenter);
          if (dist < minDist) {
            minDist = dist;
            closestRole = col.dataset.colRole;
          }
        }
        if (closestRole && closestRole !== state.activeTeamMobileRole) {
          state.activeTeamMobileRole = closestRole;
          updateTeamMobileTabActive(closestRole);
        }
      });
    },
    { passive: true }
  );

  $('#btn-new-card').addEventListener('click', () => {
    $('#create-card-form').reset();
    populateTargetSelects();
    const otherRole = state.meta.roles.find((r) => r.id !== state.user?.role)?.id || 'coder';
    $('#new-assignee').value = `pool:${otherRole}`;
    $('#new-priority').value = 'normal';
    $('#new-blocker-note').classList.add('hidden');
    $('#create-modal').classList.remove('hidden');
    if (!isTouchOrMobile()) setTimeout(() => $('#new-title').focus(), 30);
  });

  $('#btn-activity').addEventListener('click', openActivityDrawer);
  $('#btn-identity').addEventListener('click', () => logout(true));
  $$('.js-theme-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
    });
  });

  $$('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => $(`#${btn.dataset.closeModal}`).classList.add('hidden'));
  });
  $$('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) bg.classList.add('hidden');
    });
  });

  $('#new-blocked').addEventListener('change', (e) => {
    $('#new-blocker-note').classList.toggle('hidden', !e.target.checked);
  });
  $('#detail-blocked').addEventListener('change', (e) => {
    $('#detail-blocker-note').classList.toggle('hidden', !e.target.checked);
  });
  $('#assignee-blocked').addEventListener('change', (e) => {
    $('#assignee-blocker-note').classList.toggle('hidden', !e.target.checked);
  });

  $('#create-card-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const target = parseTargetValue($('#new-assignee').value);
    try {
      await api('/api/cards', {
        method: 'POST',
        json: {
          title: $('#new-title').value.trim(),
          description: $('#new-desc').value.trim(),
          assignee_role: target.role,
          assignee_member_id: target.memberId,
          priority: $('#new-priority').value,
          is_blocked: $('#new-blocked').checked,
          blocker_note: $('#new-blocker-note').value.trim()
        }
      });
      $('#create-modal').classList.add('hidden');
      const targetMsg = target.memberId
        ? (target.memberId === state.user?.id ? '已创建并进入进行中' : `已派发给 ${getMember(target.memberId)?.name || ''}（待接取）`)
        : `已派发给 ${getRole(target.role).label}组（待认领）`;
      showToast(targetMsg);
    } catch (err) {
      showToast(err.message);
    }
  });

  // Detail drawer actions
  $('#btn-close-detail').addEventListener('click', closeDetailDrawer);
  $('#detail-backdrop').addEventListener('click', (e) => {
    if (e.target === $('#detail-backdrop')) closeDetailDrawer();
  });

  $('#btn-accept-card').addEventListener('click', async () => {
    if (!state.activeCard) return;
    try {
      await api(`/api/cards/${state.activeCard.id}/accept`, { method: 'POST' });
      showToast('已确认接取，任务进入进行中');
    } catch (err) {
      showToast(err.message);
    }
  });

  $('#btn-deliver-card').addEventListener('click', async () => {
    if (!state.activeCard) return;
    const note = $('#deliver-note').value.trim();
    const isSelf = state.activeCard.creator_id === state.user?.id;
    try {
      await api(`/api/cards/${state.activeCard.id}/deliver`, {
        method: 'POST',
        json: { note }
      });
      $('#deliver-note').value = '';
      showToast(isSelf ? '已标记完成' : `已交付给 ${state.activeCard.creator_name} 验收`);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('#btn-approve-card').addEventListener('click', async () => {
    if (!state.activeCard) return;
    const note = $('#review-note').value.trim();
    try {
      await api(`/api/cards/${state.activeCard.id}/review`, {
        method: 'POST',
        json: { decision: 'approve', note }
      });
      $('#review-note').value = '';
      showToast('已验收完成');
    } catch (err) {
      showToast(err.message);
    }
  });

  $('#btn-reject-card').addEventListener('click', async () => {
    if (!state.activeCard) return;
    const note = $('#review-note').value.trim();
    try {
      await api(`/api/cards/${state.activeCard.id}/review`, {
        method: 'POST',
        json: { decision: 'reject', note }
      });
      $('#review-note').value = '';
      showToast(`已退回给 ${state.activeCard.assignee_name || getRole(state.activeCard.assignee_role).label} 修改`);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('#btn-reopen-card').addEventListener('click', async () => {
    if (!state.activeCard) return;
    try {
      await api(`/api/cards/${state.activeCard.id}/review`, {
        method: 'POST',
        json: { decision: 'reject', note: '重新打开修改' }
      });
      showToast(`已退回重新修改`);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('#btn-save-blocker').addEventListener('click', async () => {
    if (!state.activeCard) return;
    try {
      await api(`/api/cards/${state.activeCard.id}`, {
        method: 'PATCH',
        json: {
          is_blocked: $('#assignee-blocked').checked,
          blocker_note: $('#assignee-blocker-note').value.trim()
        }
      });
      showToast('卡点状态已更新');
    } catch (err) {
      showToast(err.message);
    }
  });

  $('#btn-save-detail').addEventListener('click', async () => {
    if (!state.activeCard) return;
    try {
      await api(`/api/cards/${state.activeCard.id}`, {
        method: 'PATCH',
        json: {
          title: $('#detail-title').value.trim(),
          priority: $('#detail-priority').value,
          description: $('#detail-desc').value.trim(),
          is_blocked: $('#detail-blocked').checked,
          blocker_note: $('#detail-blocker-note').value.trim()
        }
      });
      showToast('已保存');
    } catch (err) {
      showToast(err.message);
    }
  });

  $('#btn-handoff').addEventListener('click', async () => {
    if (!state.activeCard) return;
    const target = parseTargetValue($('#handoff-to-role').value);
    const note = $('#handoff-note').value.trim();
    try {
      await api(`/api/cards/${state.activeCard.id}/handoff`, {
        method: 'POST',
        json: { to_role: target.role, to_member_id: target.memberId, note }
      });
      $('#handoff-note').value = '';
      const label = target.memberId
        ? (getMember(target.memberId)?.name || '')
        : `${getRole(target.role).label}组`;
      showToast(`已转派给 ${label}`);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('#btn-delete-card').addEventListener('click', async () => {
    if (!state.activeCard) return;
    const isWithdraw = state.activeCard.status === 'todo' && state.activeCard.creator_id !== state.activeCard.assignee_id;
    if (!confirm(`确定${isWithdraw ? '撤回' : '删除'}「${state.activeCard.title}」？`)) return;
    try {
      await api(`/api/cards/${state.activeCard.id}`, { method: 'DELETE' });
      closeDetailDrawer();
    } catch (err) {
      showToast(err.message);
    }
  });

  $('#attachment-file-input').addEventListener('change', (e) => {
    handleAttachmentUpload(e.target.files);
    e.target.value = '';
  });

  const dz = $('#dropzone');
  dz.addEventListener('dragover', (e) => {
    if (!canWorkOnCard(state.activeCard)) return;
    e.preventDefault();
    dz.classList.add('drag-active');
  });
  dz.addEventListener('dragleave', (e) => {
    if (!dz.contains(e.relatedTarget)) dz.classList.remove('drag-active');
  });
  dz.addEventListener('drop', (e) => {
    if (!canWorkOnCard(state.activeCard)) return;
    e.preventDefault();
    dz.classList.remove('drag-active');
    handleAttachmentUpload(e.dataTransfer.files);
  });

  document.addEventListener('paste', async (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imgFiles = [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) imgFiles.push(f);
      }
    }
    if (!imgFiles.length) return;

    if (!state.activeCard && state.activePage === 'chat') {
      e.preventDefault();
      try {
        const uploaded = await uploadFile(imgFiles[0], null);
        state.pendingChatImageUrl = uploaded.url;
        $('#chat-paste-img').src = uploaded.url;
        $('#chat-paste-preview').classList.remove('hidden');
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    if (!state.activeCard) return;
    e.preventDefault();

    if (document.activeElement === $('#comment-input')) {
      try {
        const uploaded = await uploadFile(imgFiles[0], null);
        state.pendingCommentImageUrl = uploaded.url;
        $('#comment-paste-img').src = uploaded.url;
        $('#comment-paste-preview').classList.remove('hidden');
      } catch (err) {
        showToast(err.message);
      }
    } else if (canWorkOnCard(state.activeCard)) {
      await handleAttachmentUpload(imgFiles);
    } else {
      showToast('当前不能上传任务附件，请点击下方讨论框粘贴图片');
    }
  });

  $('#comment-img-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const uploaded = await uploadFile(file, null);
      state.pendingCommentImageUrl = uploaded.url;
      $('#comment-paste-img').src = uploaded.url;
      $('#comment-paste-preview').classList.remove('hidden');
      if (!isTouchOrMobile()) $('#comment-input').focus();
    } catch (err) {
      showToast(err.message);
    }
  });

  $('#btn-clear-comment-img').addEventListener('click', () => {
    state.pendingCommentImageUrl = null;
    $('#comment-paste-preview').classList.add('hidden');
  });

  $$('#comment-form .mention-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = $('#comment-input');
      const token = `${btn.dataset.mention} `;
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? input.value.length;
      input.value = input.value.slice(0, start) + token + input.value.slice(end);
      input.focus();
      input.selectionStart = input.selectionEnd = start + token.length;
    });
  });

  const submitComment = async () => {
    if (!state.activeCard) return;
    const content = $('#comment-input').value.trim();
    if (!content && !state.pendingCommentImageUrl) return;
    try {
      await api(`/api/cards/${state.activeCard.id}/comments`, {
        method: 'POST',
        json: { content, image_url: state.pendingCommentImageUrl }
      });
      $('#comment-input').value = '';
      state.pendingCommentImageUrl = null;
      $('#comment-paste-preview').classList.add('hidden');
    } catch (err) {
      showToast(err.message);
    }
  };

  $('#comment-form').addEventListener('submit', (e) => {
    e.preventDefault();
    submitComment();
  });

  $('#comment-input').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      submitComment();
    }
  });

  $('#btn-close-activity').addEventListener('click', closeActivityDrawer);
  $('#activity-backdrop').addEventListener('click', (e) => {
    if (e.target === $('#activity-backdrop')) closeActivityDrawer();
  });
  $$('.activity-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.activityTab = tab.dataset.tab;
      $$('.activity-tab').forEach((t) => t.classList.toggle('active', t === tab));
      renderActivityList();
    });
  });

  $('#lightbox-close').addEventListener('click', closeLightbox);
  $('#lightbox').addEventListener('click', (e) => {
    if (e.target === $('#lightbox')) closeLightbox();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#lightbox').classList.contains('hidden')) return closeLightbox();
    if (!$('#create-modal').classList.contains('hidden')) return $('#create-modal').classList.add('hidden');
    if (!$('#detail-backdrop').classList.contains('hidden')) return closeDetailDrawer();
    if (!$('#activity-backdrop').classList.contains('hidden')) return closeActivityDrawer();
  });
}

async function init() {
  applyTheme(localStorage.getItem(THEME_KEY) || 'light');
  startClock();
  state.meta = await api('/api/meta');
  bindStaticEvents();

  const urlRoom = new URLSearchParams(window.location.search).get('room');
  if (state.token) {
    try {
      await loadState();
      if (urlRoom && state.room && urlRoom !== state.room.id) {
        state.selectedAuthRoomId = urlRoom;
        logout(false);
        return;
      }
      $('#app').classList.remove('hidden');
      connectSSE();
      return;
    } catch {
      state.token = '';
      localStorage.removeItem(TOKEN_KEY);
    }
  }
  await showAuthGate();
}

init().catch((err) => {
  console.error(err);
  alert(`初始化失败：${err.message}`);
});
