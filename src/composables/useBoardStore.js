import { reactive } from 'vue';
import {
  TOKEN_KEY,
  LAST_ROOM_KEY,
  LAST_ROLE_KEY,
  LAST_NAME_KEY,
  getRoleInfo
} from '../utils/format.js';
import { showToast } from './useToast.js';
import {
  useDataSource,
  getApiBaseUrl,
  resolveAssetUrl,
  onDataSourceChanged
} from './useDataSource.js';
import { createSupabaseAdapter } from './useSupabaseAdapter.js';

const stores = {
  live: null,
  demo: null
};

let demoAdapterFactory = null;

export function registerDemoAdapterFactory(fn) {
  demoAdapterFactory = fn;
}

export function getDmChannel(memberIdA, memberIdB) {
  const sorted = [memberIdA, memberIdB].sort();
  return `dm:${sorted[0]}:${sorted[1]}`;
}

function safeGetStorage(key, fallback = '') {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function safeSetStorage(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {}
}

function safeRemoveStorage(key) {
  try {
    localStorage.removeItem(key);
  } catch {}
}

function normalizeCardAssets(card) {
  if (!card) return card;
  const attachments = Array.isArray(card.attachments)
    ? card.attachments.map((a) => ({ ...a, url: resolveAssetUrl(a.url) }))
    : card.attachments;
  const comments = Array.isArray(card.comments)
    ? card.comments.map((cm) => ({ ...cm, image_url: cm.image_url ? resolveAssetUrl(cm.image_url) : cm.image_url }))
    : card.comments;
  return { ...card, ...(attachments ? { attachments } : {}), ...(comments ? { comments } : {}) };
}

function normalizeChatMessage(msg) {
  if (!msg) return msg;
  return msg.image_url ? { ...msg, image_url: resolveAssetUrl(msg.image_url) } : msg;
}

function createStoreInstance(demoMode) {
  let sse = null;
  let sseWasDisconnected = false;
  let sbUnsubscribe = null;
  let onOpenChatNavigate = null;
  const { source } = useDataSource();

  function getSupabase() {
    if (demoMode || source.mode !== 'supabase') return null;
    return createSupabaseAdapter(source);
  }

  const state = reactive({
    demoMode,
    initialized: false,
    meta: {
      projectName: '需求黑板',
      roles: [
        { id: 'planner', label: '策划' },
        { id: 'coder', label: '程序' },
        { id: 'artist', label: '美术' },
        { id: 'writer', label: '文案' }
      ],
      memberStates: [
        { id: 'working', label: '正常推进' },
        { id: 'waiting', label: '等待对接' },
        { id: 'blocked', label: '卡住了求支援' },
        { id: 'away', label: '暂离 / 休息' }
      ],
      rooms: []
    },
    token: demoMode ? 'demo-token' : safeGetStorage(TOKEN_KEY, ''),
    room: null,
    user: null,
    members: [],
    cards: [],
    activities: [],
    notifications: { last_read_activity_id: 0, unread_count: 0, unread_items: [] },
    chatUnread: { byChannel: {}, total: 0 },
    onlineMembers: {},

    activeChatChannel: 'group',
    chatMessagesByChannel: {},
    pendingChatImageUrl: null,
    pendingCommentImageUrl: null,

    showDoneInMine: false,
    showDoneInTeam: false,
    activeTeamMobileRole: null,

    selectedAuthRoomId: safeGetStorage(LAST_ROOM_KEY, ''),
    selectedAuthRole: safeGetStorage(LAST_ROLE_KEY, 'planner'),
    activityHighlightBeforeId: 0,

    activeCard: null,
    isCreateModalOpen: false,
    isMailModalOpen: false,
    isActivityDrawerOpen: false,
    myMailEnabled: false,
    mailSettings: {
      email: '',
      email_notify: false,
      mailService: null
    },
    activityTab: 'mentions',
    lightbox: { open: false, url: '', caption: '' },
    filter: {
      query: '',
      priority: 'all',
      blockedOnly: false,
      sort: 'priority'
    },
    draggingCardId: null
  });

  const adapter = demoMode && demoAdapterFactory ? demoAdapterFactory(state) : null;

  function setChatNavigator(fn) {
    onOpenChatNavigate = fn;
  }

  function closeSse() {
    if (sse) {
      sse.close();
      sse = null;
    }
    if (sbUnsubscribe) {
      try {
        sbUnsubscribe();
      } catch {}
      sbUnsubscribe = null;
    }
  }

  function getRole(roleId) {
    return getRoleInfo(roleId, state.meta?.roles || []);
  }

  function getMember(memberId) {
    return state.members.find((m) => m.id === memberId) || null;
  }

  function resetFilters() {
    state.filter.query = '';
    state.filter.priority = 'all';
    state.filter.blockedOnly = false;
    state.filter.sort = 'priority';
  }

  function openLightbox(url, caption = '') {
    state.lightbox.url = url;
    state.lightbox.caption = caption;
    state.lightbox.open = true;
  }

  function closeLightbox() {
    state.lightbox.open = false;
    state.lightbox.url = '';
    state.lightbox.caption = '';
  }

  function closeDetailDrawer() {
    state.activeCard = null;
    state.pendingCommentImageUrl = null;
  }

  function closeActivityDrawer() {
    state.isActivityDrawerOpen = false;
  }

  function closeMailModal() {
    state.isMailModalOpen = false;
  }

  async function openMailModal() {
    state.isMailModalOpen = true;
    if (demoMode) {
      if (!state.mailSettings.mailService) {
        state.mailSettings.mailService = {
          provider: 'log',
          configured: false,
          batchWindowMs: 180000,
          offlineGraceMs: 30000
        };
      }
      return;
    }
    const sb = getSupabase();
    if (sb) {
      try {
        const data = await sb.getMailSettings(state.token);
        state.mailSettings = {
          email: data.email || '',
          email_notify: Boolean(data.email_notify),
          mailService: data.mailService || { provider: 'off', configured: false, batchWindowMs: 180000, offlineGraceMs: 30000 }
        };
        state.myMailEnabled = Boolean(data.email_notify);
      } catch (err) {
        showToast(err.message);
      }
      return;
    }
    try {
      const data = await api('/api/members/me/mail');
      state.mailSettings = {
        email: data.email || '',
        email_notify: Boolean(data.email_notify),
        mailService: data.mailService || null
      };
      state.myMailEnabled = Boolean(data.email_notify);
    } catch (err) {
      showToast(err.message);
    }
  }

  async function saveMailSettings({ email, email_notify }) {
    if (demoMode) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
        throw new Error('请输入有效的邮箱地址');
      }
      if (email_notify && !cleanEmail) {
        throw new Error('开启离线提醒前请先填写接收邮箱');
      }
      state.mailSettings = {
        ...state.mailSettings,
        email: cleanEmail,
        email_notify: Boolean(email_notify)
      };
      state.myMailEnabled = Boolean(email_notify);
      return state.mailSettings;
    }
    const sb = getSupabase();
    if (sb) {
      const data = await sb.saveMailSettings(state.token, { email, email_notify });
      state.mailSettings = {
        email: data.email || '',
        email_notify: Boolean(data.email_notify),
        mailService: data.mailService || { provider: 'off', configured: false, batchWindowMs: 180000, offlineGraceMs: 30000 }
      };
      state.myMailEnabled = Boolean(data.email_notify);
      return state.mailSettings;
    }
    const data = await api('/api/members/me/mail', {
      method: 'PATCH',
      json: { email, email_notify }
    });
    state.mailSettings = {
      email: data.email || '',
      email_notify: Boolean(data.email_notify),
      mailService: data.mailService || null
    };
    state.myMailEnabled = Boolean(data.email_notify);
    return state.mailSettings;
  }

  async function sendTestEmail() {
    if (demoMode) {
      return {
        ok: true,
        provider: 'demo',
        to: state.mailSettings.email,
        message: '演示沙盒模式不发起真实发信请求'
      };
    }
    if (getSupabase()) {
      throw new Error('BYO Supabase 纯前端模式不包含后端 SMTP 服务，如需发邮件请接入自托管后端（方案 C）');
    }
    return api('/api/members/me/mail/test', { method: 'POST' });
  }

  async function api(url, options = {}) {
    if (demoMode) {
      throw new Error('演示沙盒不发起后端请求');
    }
    const headers = { ...(options.headers || {}) };
    if (state.token) headers['X-Board-Token'] = state.token;
    const fetchOpts = { ...options, headers };
    if (fetchOpts.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      fetchOpts.body = JSON.stringify(fetchOpts.json);
      delete fetchOpts.json;
    }
    const fullUrl = url.startsWith('/api/') ? `${getApiBaseUrl()}${url}` : url;
    const res = await fetch(fullUrl, fetchOpts);
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && url !== '/api/auth/enter') {
      logout(false);
      throw new Error(data.error || '登录失效，请重新进入');
    }
    if (!res.ok) {
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  async function fetchMeta() {
    if (adapter) return adapter.fetchMeta();
    if (getSupabase()) {
      state.meta = {
        projectName: '需求黑板',
        roles: [
          { id: 'planner', label: '策划' },
          { id: 'coder', label: '程序' },
          { id: 'artist', label: '美术' },
          { id: 'writer', label: '文案' }
        ],
        memberStates: [
          { id: 'working', label: '正常推进' },
          { id: 'waiting', label: '等待对接' },
          { id: 'blocked', label: '卡住了求支援' },
          { id: 'away', label: '暂离 / 休息' }
        ],
        roomsHidden: true,
        allowPublicRoomCreate: true
      };
      return state.meta;
    }
    try {
      state.meta = await api('/api/meta');
    } catch {}
    return state.meta;
  }

  async function lookupRoom(code) {
    const clean = String(code || '').trim();
    if (!clean) return null;
    const sb = getSupabase();
    if (sb) return sb.lookupRoom(clean);
    const data = await api(`/api/rooms/lookup?code=${encodeURIComponent(clean)}`);
    return data.room || null;
  }

  async function checkMemberStatus(roomId, name) {
    const cleanRoomId = String(roomId || '').trim();
    if (!cleanRoomId) return { exists: false, has_password: false, role: null };
    const sb = getSupabase();
    if (sb) return sb.checkMemberStatus(cleanRoomId, name);
    return api('/api/rooms/check-member', {
      method: 'POST',
      json: { room_id: cleanRoomId, name: String(name || '').trim() }
    });
  }

  async function loadState() {
    if (adapter) return adapter.loadState();
    const sb = getSupabase();
    const data = sb ? await sb.getState(state.token) : await api('/api/state');
    state.room = data.room || null;
    state.user = data.user;
    state.myMailEnabled = Boolean(data.myMailEnabled);
    state.members = data.members || [];
    state.cards = (data.cards || []).map(normalizeCardAssets);
    state.activities = data.activities || [];
    state.notifications = data.notifications || { last_read_activity_id: 0, unread_count: 0, unread_items: [] };
    state.chatUnread = data.chatUnread || { byChannel: {}, total: 0 };
    state.onlineMembers = data.onlineMembers || {};
    if (!state.activeTeamMobileRole && state.user?.role) {
      state.activeTeamMobileRole = state.user.role;
    }
  }

  function handleIncomingActivity(act) {
    if (!state.user || !act) return;
    if (act.actor_id !== state.user.id && Array.isArray(act.target_member_ids) && act.target_member_ids.includes(state.user.id)) {
      state.notifications.unread_count += 1;
      state.notifications.unread_items = [act, ...state.notifications.unread_items];
      showToast(act.summary, act.card_id ? '查看' : '', act.card_id ? () => openCardDetail(act.card_id) : null);
    }
  }

  function handleIncomingChatMessage({ channel, kind, message }, activePage) {
    if (!state.user || !message) return;
    const list = state.chatMessagesByChannel[channel] || [];
    if (!list.some((m) => m.id === message.id)) {
      state.chatMessagesByChannel[channel] = [...list, message];
    }

    const viewingThis = activePage === 'chat' && state.activeChatChannel === channel;
    if (viewingThis) {
      if (message.sender_id !== state.user.id && !demoMode) {
        api('/api/chat/read', { method: 'POST', json: { channel } })
          .then((res) => {
            if (res.chatUnread) state.chatUnread = res.chatUnread;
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

  let getCurrentPage = () => 'mine';
  function setCurrentPageGetter(fn) {
    getCurrentPage = fn;
  }

  function connectSSE() {
    if (demoMode) return;
    closeSse();
    const sb = getSupabase();
    if (sb && state.room?.id && state.user) {
      sb.subscribeRoom(state.room.id, state.user, {
        onBoardEvent: () => {
          loadState().catch(() => {});
          if (state.activeCard?.id) {
            openCardDetail(state.activeCard.id).catch(() => {});
          }
        },
        onChatEvent: (ch) => {
          if (getCurrentPage() === 'chat' && state.activeChatChannel === ch) {
            loadChatChannel(ch).catch(() => {});
          } else {
            loadState().catch(() => {});
          }
        },
        onPresence: (online) => {
          state.onlineMembers = online || {};
        }
      }).then((unsub) => {
        sbUnsubscribe = unsub;
      });
      return;
    }

    const es = new EventSource(`${getApiBaseUrl()}/api/events?token=${encodeURIComponent(state.token)}`);
    sse = es;

    es.addEventListener('open', () => {
      if (sseWasDisconnected) {
        sseWasDisconnected = false;
        loadState().catch(() => {});
      }
    });

    es.addEventListener('error', () => {
      sseWasDisconnected = true;
    });

    es.addEventListener('presence', (e) => {
      try {
        state.onlineMembers = JSON.parse(e.data).onlineMembers || {};
      } catch {}
    });

    es.addEventListener('chat_message', (e) => {
      try {
        const parsed = JSON.parse(e.data);
        if (parsed.message) parsed.message = normalizeChatMessage(parsed.message);
        handleIncomingChatMessage(parsed, getCurrentPage());
      } catch {}
    });

    es.addEventListener('board_update', (e) => {
      try {
        const payload = JSON.parse(e.data);
        if (payload.room) state.room = payload.room;
        if (payload.members) state.members = payload.members;
        if (payload.cards) state.cards = payload.cards.map(normalizeCardAssets);
        if (payload.activity) {
          state.activities = [payload.activity, ...state.activities.filter((a) => a.id !== payload.activity.id)].slice(0, 60);
          handleIncomingActivity(payload.activity);
        }

        if (payload.type === 'card_deleted' && state.activeCard && state.activeCard.id === payload.deletedId) {
          closeDetailDrawer();
          showToast('该任务已被撤回或删除');
        } else if (payload.card && state.activeCard && state.activeCard.id === payload.card.id) {
          state.activeCard = normalizeCardAssets(payload.card);
        }
      } catch {}
    });
  }

  async function init(urlRoom = '') {
    if (adapter) {
      await adapter.init();
      state.initialized = true;
      return;
    }

    if (urlRoom) {
      state.selectedAuthRoomId = urlRoom;
    }

    if (!state.initialized) {
      try {
        await fetchMeta();
      } catch {}
    }

    if (state.token && !state.user) {
      try {
        await loadState();
        if (urlRoom && state.room && urlRoom !== state.room.id) {
          state.selectedAuthRoomId = urlRoom;
          logout(false);
          state.initialized = true;
          return;
        }
        connectSSE();
      } catch {
        state.token = '';
        safeRemoveStorage(TOKEN_KEY);
        await fetchMeta();
      }
    } else if (!state.user) {
      await fetchMeta();
    }
    state.initialized = true;
  }

  async function enterRoom(payload) {
    const sb = getSupabase();
    const data = sb
      ? await sb.enterRoom(payload)
      : await api('/api/auth/enter', { method: 'POST', json: payload });
    state.token = data.token;
    safeSetStorage(TOKEN_KEY, data.token);
    safeSetStorage(LAST_ROOM_KEY, data.user.room_id);
    safeSetStorage(LAST_ROLE_KEY, data.user.role);
    safeSetStorage(LAST_NAME_KEY, data.user.name);
    state.selectedAuthRoomId = data.user.room_id;
    state.selectedAuthRole = data.user.role;
    await loadState();
    connectSSE();
    return data;
  }

  function resetLiveSession() {
    if (demoMode) return;
    closeSse();
    state.token = safeGetStorage(TOKEN_KEY, '');
    state.room = null;
    state.user = null;
    state.cards = [];
    state.members = [];
    state.activities = [];
    state.chatMessagesByChannel = {};
    state.chatUnread = { byChannel: {}, total: 0 };
    state.activeChatChannel = 'group';
    state.activeTeamMobileRole = null;
    state.pendingChatImageUrl = null;
    state.pendingCommentImageUrl = null;
    state.myMailEnabled = false;
    state.mailSettings = { email: '', email_notify: false, mailService: null };
    state.selectedAuthRoomId = safeGetStorage(LAST_ROOM_KEY, '');
    state.initialized = false;
    closeMailModal();
    closeDetailDrawer();
    closeActivityDrawer();
  }

  if (!demoMode) {
    onDataSourceChanged(() => resetLiveSession());
  }

  function logout(askConfirm = true) {
    if (demoMode) return;
    if (askConfirm && !confirm('切换成员或退出当前房间？')) return;
    closeSse();
    state.token = '';
    state.room = null;
    state.user = null;
    state.cards = [];
    state.members = [];
    state.activities = [];
    state.chatMessagesByChannel = {};
    state.chatUnread = { byChannel: {}, total: 0 };
    state.activeChatChannel = 'group';
    state.activeTeamMobileRole = null;
    state.pendingChatImageUrl = null;
    state.pendingCommentImageUrl = null;
    safeRemoveStorage(TOKEN_KEY);
    state.myMailEnabled = false;
    state.mailSettings = { email: '', email_notify: false, mailService: null };
    closeMailModal();
    closeDetailDrawer();
    closeActivityDrawer();
    fetchMeta();
  }

  async function updateMyStatus(nextState, todayFocus) {
    if (adapter) return adapter.updateMyStatus(nextState, todayFocus);
    const sb = getSupabase();
    if (sb) {
      await sb.updateProfile(state.token, { state: nextState, today_focus: todayFocus });
      await loadState();
      showToast('今日进度已更新');
      return;
    }
    await api('/api/members/me', {
      method: 'PATCH',
      json: { state: nextState, today_focus: todayFocus }
    });
    showToast('今日进度已更新');
  }

  async function createCard(payload) {
    if (adapter) return adapter.createCard(payload);
    const sb = getSupabase();
    if (sb) {
      const res = await sb.createCard(state.token, payload);
      await loadState();
      return { ...res, card: normalizeCardAssets(res.card) };
    }
    const res = await api('/api/cards', { method: 'POST', json: payload });
    return { ...res, card: normalizeCardAssets(res.card) };
  }

  async function openCardDetail(cardId) {
    if (adapter) return adapter.openCardDetail(cardId);
    const sb = getSupabase();
    const { card } = sb ? await sb.getCardDetail(state.token, cardId) : await api(`/api/cards/${cardId}`);
    state.pendingCommentImageUrl = null;
    state.activeCard = normalizeCardAssets(card);
    return state.activeCard;
  }

  async function acceptCard(cardId) {
    if (adapter) return adapter.acceptCard(cardId);
    const sb = getSupabase();
    if (sb) {
      const res = await sb.acceptCard(state.token, cardId);
      await loadState();
      if (state.activeCard?.id === Number(cardId)) state.activeCard = normalizeCardAssets(res.card);
      showToast('已确认接取，任务进入进行中');
      return;
    }
    await api(`/api/cards/${cardId}/accept`, { method: 'POST' });
    showToast('已确认接取，任务进入进行中');
  }

  async function deliverCard(cardId, note = '', isSelf = false) {
    if (adapter) return adapter.deliverCard(cardId, note, isSelf);
    const sb = getSupabase();
    if (sb) {
      const res = await sb.deliverCard(state.token, cardId, note);
      await loadState();
      if (state.activeCard?.id === Number(cardId)) state.activeCard = normalizeCardAssets(res.card);
      showToast(isSelf ? '已标记完成' : '已交付给需求发起人验收');
      return;
    }
    await api(`/api/cards/${cardId}/deliver`, { method: 'POST', json: { note } });
    showToast(isSelf ? '已标记完成' : '已交付给需求发起人验收');
  }

  async function reviewCard(cardId, decision, note = '', assigneeLabel = '') {
    if (adapter) return adapter.reviewCard(cardId, decision, note);
    const sb = getSupabase();
    if (sb) {
      const res = await sb.reviewCard(state.token, cardId, decision, note);
      await loadState();
      if (state.activeCard?.id === Number(cardId)) state.activeCard = normalizeCardAssets(res.card);
    } else {
      await api(`/api/cards/${cardId}/review`, { method: 'POST', json: { decision, note } });
    }
    if (decision === 'approve') {
      showToast('已验收完成');
    } else {
      showToast(assigneeLabel ? `已退回给 ${assigneeLabel} 修改` : '已退回重新修改');
    }
  }

  async function updateCard(cardId, patch, toastMsg = '已保存') {
    if (adapter) return adapter.updateCard(cardId, patch, toastMsg);
    const sb = getSupabase();
    if (sb) {
      const res = await sb.updateCard(state.token, cardId, patch);
      await loadState();
      if (state.activeCard?.id === Number(cardId)) state.activeCard = normalizeCardAssets(res.card);
    } else {
      await api(`/api/cards/${cardId}`, { method: 'PATCH', json: patch });
    }
    if (toastMsg) showToast(toastMsg);
  }

  async function handoffCard(cardId, payload, targetLabel = '') {
    if (adapter) return adapter.handoffCard(cardId, payload, targetLabel);
    const sb = getSupabase();
    if (sb) {
      const res = await sb.handoffCard(state.token, cardId, payload);
      await loadState();
      if (state.activeCard?.id === Number(cardId)) state.activeCard = normalizeCardAssets(res.card);
    } else {
      await api(`/api/cards/${cardId}/handoff`, { method: 'POST', json: payload });
    }
    if (targetLabel) showToast(`已转派给 ${targetLabel}`);
  }

  async function deleteCard(cardId) {
    if (adapter) return adapter.deleteCard(cardId);
    const sb = getSupabase();
    if (sb) {
      await sb.deleteCard(state.token, cardId);
      await loadState();
    } else {
      await api(`/api/cards/${cardId}`, { method: 'DELETE' });
    }
    closeDetailDrawer();
  }

  async function addComment(cardId, content, imageUrl = null) {
    if (adapter) return adapter.addComment(cardId, content, imageUrl);
    const sb = getSupabase();
    if (sb) {
      const res = await sb.addComment(state.token, cardId, content, imageUrl);
      if (state.activeCard?.id === Number(cardId)) state.activeCard = normalizeCardAssets(res.card);
      await loadState();
      return;
    }
    await api(`/api/cards/${cardId}/comments`, {
      method: 'POST',
      json: { content, image_url: imageUrl }
    });
  }

  async function uploadFile(file, cardId = null) {
    if (!file) throw new Error('请选择文件');
    if (cardId === null && !file.type.startsWith('image/')) {
      throw new Error('讨论区与聊天仅支持 PNG / JPG / WEBP / GIF 图片');
    }
    if (adapter) return adapter.uploadFile(file, cardId);
    const sb = getSupabase();
    if (sb) {
      const res = await sb.uploadFile(state.token, file, cardId, state.room?.id || 'shared');
      if (cardId !== null && res?.card) {
        if (state.activeCard?.id === Number(cardId)) state.activeCard = normalizeCardAssets(res.card);
        await loadState();
      }
      return res;
    }
    const headers = {
      'Content-Type': file.type || 'application/octet-stream',
      'X-Filename': encodeURIComponent(file.name || `file-${Date.now()}.png`)
    };
    if (cardId !== null) headers['X-Card-Id'] = String(cardId);
    const res = await api('/api/uploads', { method: 'POST', headers, body: file });
    if (res?.url) res.url = resolveAssetUrl(res.url);
    if (res?.card) res.card = normalizeCardAssets(res.card);
    return res;
  }

  async function deleteAttachment(attId) {
    if (adapter) return adapter.deleteAttachment(attId);
    const sb = getSupabase();
    if (sb) {
      const res = await sb.deleteAttachment(state.token, attId);
      if (res?.card && state.activeCard?.id === res.card.id) {
        state.activeCard = normalizeCardAssets(res.card);
      }
      await loadState();
      return;
    }
    await api(`/api/attachments/${attId}`, { method: 'DELETE' });
  }

  function openActivityDrawer() {
    state.activityHighlightBeforeId = state.notifications?.last_read_activity_id || 0;
    state.isActivityDrawerOpen = true;
    if ((state.notifications?.unread_count || 0) > 0) {
      state.notifications.unread_count = 0;
      state.notifications.unread_items = [];
      if (adapter) {
        adapter.markNotificationsRead();
      } else if (getSupabase()) {
        getSupabase().markNotificationsRead(state.token)
          .then((res) => { state.notifications.last_read_activity_id = res.last_read_activity_id; })
          .catch(() => {});
      } else {
        api('/api/notifications/read', { method: 'POST' })
          .then((res) => {
            state.notifications.last_read_activity_id = res.last_read_activity_id;
          })
          .catch(() => {});
      }
    }
  }

  async function loadChatChannel(channel) {
    if (adapter) return adapter.loadChatChannel(channel);
    const sb = getSupabase();
    const data = sb
      ? await sb.listChat(state.token, channel)
      : await api(`/api/chat/messages?channel=${encodeURIComponent(channel)}`);
    state.chatMessagesByChannel[data.channel] = (data.messages || []).map(normalizeChatMessage);
    if (data.chatUnread) state.chatUnread = data.chatUnread;
    return state.chatMessagesByChannel[data.channel];
  }

  async function sendChatMessage(channel, content, imageUrl = null) {
    if (adapter) return adapter.sendChatMessage(channel, content, imageUrl);
    const sb = getSupabase();
    const res = sb
      ? await sb.sendChat(state.token, channel, content, imageUrl)
      : await api('/api/chat/messages', {
          method: 'POST',
          json: { channel, content, image_url: imageUrl }
        });
    if (sb && res?.message) {
      const msg = normalizeChatMessage(res.message);
      const list = state.chatMessagesByChannel[channel] || [];
      if (!list.some((m) => m.id === msg.id)) {
        state.chatMessagesByChannel[channel] = [...list, msg];
      }
    }
    if (res.chatUnread) state.chatUnread = res.chatUnread;
    return res;
  }

  function openChatChannel(channel) {
    state.activeChatChannel = channel || 'group';
    if (onOpenChatNavigate) {
      onOpenChatNavigate();
    }
    loadChatChannel(state.activeChatChannel).catch((err) => showToast(err.message));
  }

  function switchDemoRole(roleId) {
    if (adapter) adapter.switchRole(roleId);
  }

  function resetDemo() {
    if (adapter) adapter.reset();
  }

  return {
    state,
    getRole,
    getMember,
    resetFilters,
    setChatNavigator,
    setCurrentPageGetter,
    openLightbox,
    closeLightbox,
    closeDetailDrawer,
    closeActivityDrawer,
    openActivityDrawer,
    openMailModal,
    closeMailModal,
    saveMailSettings,
    sendTestEmail,
    init,
    fetchMeta,
    lookupRoom,
    checkMemberStatus,
    loadState,
    enterRoom,
    logout,
    resetLiveSession,
    updateMyStatus,
    createCard,
    openCardDetail,
    acceptCard,
    deliverCard,
    reviewCard,
    updateCard,
    handoffCard,
    deleteCard,
    addComment,
    uploadFile,
    deleteAttachment,
    loadChatChannel,
    sendChatMessage,
    openChatChannel,
    switchDemoRole,
    resetDemo
  };
}

export function useBoardStore(demoMode = false) {
  const key = demoMode ? 'demo' : 'live';
  if (!stores[key]) {
    stores[key] = createStoreInstance(demoMode);
  }
  return stores[key];
}
