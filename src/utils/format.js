export const TOKEN_KEY = 'silin_blackboard_token_v3';
export const ADMIN_TOKEN_KEY = 'silin_admin_token_v1';
export const THEME_KEY = 'silin_rhine_theme';
export const LAST_ROOM_KEY = 'silin_last_room';
export const LAST_ROLE_KEY = 'silin_last_role';
export const LAST_NAME_KEY = 'silin_last_name';

export const ROLE_COLORS = {
  planner: '#ff7b00',
  coder: '#1877d2',
  artist: '#d9385a',
  writer: '#248f5c'
};

export const ROLE_CODES = {
  planner: 'PLN',
  coder: 'DEV',
  artist: 'ART',
  writer: 'WRT'
};

export const SHORT_STATUS = {
  todo: '待接取',
  in_progress: '进行中',
  review: '待验收',
  done: '已完成'
};

export const PRIORITY_WEIGHT = { urgent: 0, high: 1, normal: 2 };
export const STATUS_WEIGHT = { review: 0, todo: 1, in_progress: 2, done: 3 };

export const ACTION_LABELS = {
  card_created: { label: '创建任务', tone: '' },
  card_updated: { label: '更新规格', tone: '' },
  blocker_toggled: { label: '卡点变更', tone: 'is-accent' },
  card_accepted: { label: '确认接取', tone: 'is-ok' },
  card_delivered: { label: '交付验收', tone: 'is-accent' },
  card_completed: { label: '标记完成', tone: 'is-ok' },
  card_approved: { label: '验收通过', tone: 'is-ok' },
  card_rejected: { label: '退回修改', tone: 'is-accent' },
  card_handoff: { label: '转派任务', tone: '' },
  card_deleted: { label: '撤回删除', tone: 'is-accent' },
  attachment_added: { label: '上传附件', tone: '' },
  comment_added: { label: '发表讨论', tone: '' },
  status_updated: { label: '状态更新', tone: '' }
};

export function escapeHtml(str) {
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

export function formatMentionsHtml(text, members = []) {
  const escaped = escapeHtml(text);
  const tokens = ['全体', '所有人', '策划', '程序', '美术', '文案'];
  for (const m of members) {
    if (m.name && !tokens.includes(m.name)) tokens.push(m.name);
  }
  tokens.sort((a, b) => b.length - a.length);
  const re = new RegExp(`@(${tokens.map((t) => escapeRegex(escapeHtml(t))).join('|')})`, 'g');
  return escaped.replace(re, '<span class="mention-highlight">@$1</span>');
}

export function formatTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function getFileExtTag(filename) {
  const m = String(filename || '').match(/\.([a-zA-Z0-9]+)$/);
  return m ? m[1].toUpperCase().slice(0, 6) : 'FILE';
}

export function padId(id) {
  return `#${String(id ?? 0).padStart(3, '0')}`;
}

export function getInitial(name) {
  const s = String(name || '?').trim();
  if (!s) return '?';
  const chars = [...s];
  if (chars.length === 2 && ['小', '老', '阿', '大'].includes(chars[0])) {
    return chars[1];
  }
  return chars[0].toUpperCase();
}

export function getRoleInfo(roleId, roles = []) {
  const found = roles.find((r) => r.id === roleId);
  return {
    id: roleId,
    label: found?.label || roleId,
    code: ROLE_CODES[roleId] || String(roleId || 'OPS').slice(0, 3).toUpperCase(),
    color: ROLE_COLORS[roleId] || '#75726c'
  };
}

export function getStatusLabel(statusId) {
  return SHORT_STATUS[statusId] || statusId;
}

export function getPriorityLabel(priority) {
  return { urgent: '紧急', high: '重要', normal: '常规' }[priority] || '常规';
}

export function getMemberStateLabel(stateId) {
  return {
    working: '正常推进',
    waiting: '等对接',
    blocked: '卡住',
    away: '暂离'
  }[stateId] || '正常推进';
}

export function filterCards(cards, { query = '', priority = 'all', blockedOnly = false } = {}) {
  const q = String(query || '').trim().toLowerCase();
  return cards.filter((c) => {
    if (priority !== 'all' && c.priority !== priority) return false;
    if (blockedOnly && !c.is_blocked) return false;
    if (!q) return true;
    const haystack = [
      c.title,
      c.description,
      c.creator_name,
      c.assignee_name,
      c.blocker_note,
      padId(c.id),
      String(c.id)
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function sortCards(cards, sortMode = 'priority') {
  return [...cards].sort((a, b) => {
    if (sortMode === 'updated') {
      return (b.updated_at || 0) - (a.updated_at || 0);
    }
    if (sortMode === 'created') {
      return (b.created_at || 0) - (a.created_at || 0);
    }
    if (sortMode === 'priority_asc') {
      const pa = PRIORITY_WEIGHT[a.priority] ?? 2;
      const pb = PRIORITY_WEIGHT[b.priority] ?? 2;
      if (pa !== pb) return pb - pa;
      if (a.is_blocked !== b.is_blocked) return a.is_blocked ? 1 : -1;
      return (b.updated_at || 0) - (a.updated_at || 0);
    }
    // default: priority / importance first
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

export function canWorkOnCard(card, user) {
  return Boolean(card && user && card.assignee_id === user.id && card.status === 'in_progress');
}

export function canEditSpec(card, user) {
  return Boolean(canWorkOnCard(card, user) && card.creator_id === user.id);
}

export function canAcceptCard(card, user) {
  if (!card || !user || card.status !== 'todo') return false;
  if (card.assignee_id) return card.assignee_id === user.id;
  return card.assignee_role === user.role;
}

export function canReviewCard(card, user) {
  return Boolean(card && user && card.creator_id === user.id && card.status === 'review');
}

export function canReopenCard(card, user) {
  return Boolean(card && user && card.creator_id === user.id && card.status === 'done');
}

export function canDeleteOrWithdraw(card, user) {
  if (!card || !user) return false;
  if (card.creator_id === user.id && card.status === 'todo') return true;
  if (card.creator_id === user.id && card.assignee_id === user.id && card.status !== 'done') return true;
  return false;
}

export function canDragCard(card, user) {
  return Boolean(card && user && card.assignee_id === user.id && (card.status === 'todo' || card.status === 'in_progress'));
}

export function isActionableByMe(card, user) {
  if (!card || !user || card.status === 'done') return false;
  if (card.status === 'review') return card.creator_id === user.id;
  if (card.status === 'todo') {
    return card.assignee_id ? card.assignee_id === user.id : card.assignee_role === user.role;
  }
  return card.assignee_id === user.id;
}

export function isTouchOrMobile() {
  return window.matchMedia('(max-width: 760px), (pointer: coarse)').matches;
}

export function isCoarsePointer() {
  return window.matchMedia('(pointer: coarse)').matches;
}

export function parseRoomCodeInput(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  const queryMatch = cleaned.match(/[?&]room=([a-zA-Z0-9_-]+)/);
  if (queryMatch) return queryMatch[1];
  const pathMatch = cleaned.match(/\/r\/([a-zA-Z0-9_-]+)/);
  if (pathMatch) return pathMatch[1];
  return cleaned;
}

export function isRoomAdminKeyFormat(raw) {
  return /^rmk_r_[a-zA-Z0-9_-]+_[a-f0-9]{16,}$/i.test(String(raw || '').trim());
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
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
    if (copied) return true;
  } catch {}
  prompt('请手动复制：', text);
  return false;
}
