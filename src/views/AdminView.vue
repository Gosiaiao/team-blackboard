<script setup>
import { ref, computed, watch, onMounted, nextTick } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useClock } from '../composables/useClock.js';
import { useTheme } from '../composables/useTheme.js';
import { showToast } from '../composables/useToast.js';
import { ADMIN_TOKEN_KEY, copyText, isTouchOrMobile } from '../utils/format.js';
import {
  useDataSource,
  getApiBaseUrl,
  buildInviteUrl
} from '../composables/useDataSource.js';
import { createSupabaseAdapter } from '../composables/useSupabaseAdapter.js';

const route = useRoute();
const router = useRouter();
const { hm, sec, dateStr } = useClock();
const { themeLabel, toggleTheme } = useTheme();
const { source, sourceBadgeText } = useDataSource();

function getSbAdmin() {
  return source.mode === 'supabase' ? createSupabaseAdapter(source) : null;
}

const gateMode = ref(route.query.mode === 'create' ? 'create' : 'login'); // login | create
const token = ref('');
const keyInput = ref('');
const keyInputEl = ref(null);
const loginError = ref('');
const createError = ref('');
const creating = ref(false);
const authenticated = ref(false);
const scope = ref('room'); // super | room
const scopedRoomId = ref(null);

const roles = ref([]);
const rooms = ref([]);
const newRoomName = ref('');
const newRoomPasscode = ref('');
const passcodeDrafts = ref({});
const secretReveal = ref(null); // { title, roomId, roomName, passcode, adminKey, inviteUrl }

try {
  token.value = sessionStorage.getItem(ADMIN_TOKEN_KEY) || '';
} catch {}

watch(
  () => route.query.mode,
  (m) => {
    if (!authenticated.value) {
      gateMode.value = m === 'create' ? 'create' : 'login';
      loginError.value = '';
      createError.value = '';
    }
  }
);

const isSuperAdmin = computed(() => scope.value === 'super');
const totalRooms = computed(() => rooms.value.length);
const totalMembers = computed(() => rooms.value.reduce((sum, r) => sum + r.members.length, 0));
const totalOnline = computed(() => rooms.value.reduce((sum, r) => sum + r.members.filter((m) => m.online).length, 0));
const totalActiveCards = computed(() => rooms.value.reduce((sum, r) => sum + r.active_card_count, 0));

function roomInviteUrl(roomId) {
  return buildInviteUrl(roomId);
}

function showSecretCard(title, room, adminKey) {
  secretReveal.value = {
    title,
    roomId: room.id,
    roomName: room.name,
    passcode: room.passcode,
    adminKey,
    inviteUrl: roomInviteUrl(room.id)
  };
}

async function adminApi(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (token.value) headers['X-Admin-Token'] = token.value;
  const fetchOpts = { ...options, headers };
  if (fetchOpts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchOpts.body = JSON.stringify(fetchOpts.json);
    delete fetchOpts.json;
  }
  const fullUrl = url.startsWith('/api/') ? `${getApiBaseUrl()}${url}` : url;
  const res = await fetch(fullUrl, fetchOpts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/admin/login') {
    logoutAdmin(false);
    throw new Error(data.error || '管理会话已失效，请重新输入管理密钥');
  }
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

async function loadOverview() {
  const sb = getSbAdmin();
  const data = sb ? await sb.adminOverview(token.value) : await adminApi('/api/admin/overview');
  scope.value = data.scope === 'super' ? 'super' : 'room';
  scopedRoomId.value = data.room_id || null;
  roles.value = data.roles || [];
  rooms.value = data.rooms || [];
}

function logoutAdmin(ask = true, redirectMode = '') {
  if (ask && !confirm('确定退出管理控制台？（请确认已妥善保存房间管理密钥）')) return;
  token.value = '';
  authenticated.value = false;
  scope.value = 'room';
  scopedRoomId.value = null;
  rooms.value = [];
  secretReveal.value = null;
  try {
    sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {}
  if (redirectMode === 'create') {
    gateMode.value = 'create';
    router.replace({ path: '/admin', query: { mode: 'create' } });
  } else if (redirectMode === 'login') {
    gateMode.value = 'login';
    router.replace({ path: '/admin' });
  }
  if (!isTouchOrMobile() && gateMode.value === 'login') {
    nextTick(() => setTimeout(() => keyInputEl.value?.focus(), 30));
  }
}

async function handleLogin() {
  loginError.value = '';
  try {
    const sb = getSbAdmin();
    const data = sb
      ? await sb.adminLogin(keyInput.value)
      : await adminApi('/api/admin/login', {
          method: 'POST',
          json: { admin_key: keyInput.value }
        });
    token.value = data.token;
    scope.value = data.scope === 'super' ? 'super' : 'room';
    scopedRoomId.value = data.room_id || null;
    try {
      sessionStorage.setItem(ADMIN_TOKEN_KEY, data.token);
    } catch {}
    keyInput.value = '';
    authenticated.value = true;
    await loadOverview();
  } catch (err) {
    loginError.value = err.message;
  }
}

async function handlePublicCreateRoom() {
  createError.value = '';
  const name = newRoomName.value.trim();
  const passcode = newRoomPasscode.value.trim();
  if (!name) {
    createError.value = '请填写房间名称';
    return;
  }
  creating.value = true;
  try {
    const sb = getSbAdmin();
    let data;
    if (sb) {
      data = await sb.adminCreateRoom({ name, passcode });
    } else {
      const res = await fetch(`${getApiBaseUrl()}/api/rooms/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, passcode })
      });
      data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `创建失败 (${res.status})`);
    }

    token.value = data.token;
    scope.value = 'room';
    scopedRoomId.value = data.room_id;
    try {
      sessionStorage.setItem(ADMIN_TOKEN_KEY, data.token);
    } catch {}
    newRoomName.value = '';
    newRoomPasscode.value = '';
    rooms.value = data.rooms || (data.room ? [data.room] : []);
    authenticated.value = true;
    showSecretCard('私有房间已创建 — 请立即保存管理密钥', data.room, data.admin_key);
    router.replace({ path: '/admin' });
    showToast(`已创建房间「${data.room.name}」`);
  } catch (err) {
    createError.value = err.message;
  } finally {
    creating.value = false;
  }
}

async function handleCreateRoomAsSuper() {
  const name = newRoomName.value.trim();
  const passcode = newRoomPasscode.value.trim();
  if (!name) return;
  try {
    const res = await adminApi('/api/admin/rooms', {
      method: 'POST',
      json: { name, passcode }
    });
    newRoomName.value = '';
    newRoomPasscode.value = '';
    rooms.value = res.rooms;
    showSecretCard('新房间已创建 — 请立即保存并分发管理密钥', res.room, res.admin_key);
    showToast(`已创建房间「${res.room.name}」`);
  } catch (err) {
    showToast(err.message);
  }
}

async function handleCopy(text, okMsg) {
  const ok = await copyText(text);
  if (ok) showToast(okMsg);
}

async function copyAllCredentials() {
  if (!secretReveal.value) return;
  const s = secretReveal.value;
  const text = [
    `房间名称：${s.roomName}`,
    `房间码：${s.roomId}`,
    `成员直达链接：${s.inviteUrl}`,
    `房间加入口令：${s.passcode}`,
    `管理密钥（请勿外泄）：${s.adminKey}`
  ].join('\n');
  await handleCopy(text, '已复制完整房间凭证');
}

async function renameRoom(room) {
  const next = prompt('请输入新的房间名称：', room.name);
  if (!next || !next.trim() || next.trim() === room.name) return;
  try {
    const sb = getSbAdmin();
    const res = sb
      ? await sb.adminUpdateRoom(token.value, room.id, { name: next.trim() })
      : await adminApi(`/api/admin/rooms/${encodeURIComponent(room.id)}`, {
          method: 'PATCH',
          json: { name: next.trim() }
        });
    rooms.value = res.rooms;
    if (secretReveal.value?.roomId === room.id) {
      secretReveal.value.roomName = res.room.name;
    }
    showToast('房间名称已更新');
  } catch (err) {
    showToast(err.message);
  }
}

async function savePasscode(roomId) {
  const passcode = String(passcodeDrafts.value[roomId] || '').trim();
  if (passcode.length < 4) {
    showToast('新口令长度至少 4 位');
    return;
  }
  try {
    const sb = getSbAdmin();
    const res = sb
      ? await sb.adminUpdateRoom(token.value, roomId, { passcode })
      : await adminApi(`/api/admin/rooms/${encodeURIComponent(roomId)}`, {
          method: 'PATCH',
          json: { passcode }
        });
    rooms.value = res.rooms;
    passcodeDrafts.value[roomId] = '';
    if (secretReveal.value?.roomId === roomId) {
      secretReveal.value.passcode = res.room.passcode;
    }
    showToast('房间口令已修改');
  } catch (err) {
    showToast(err.message);
  }
}

async function regenPasscode(roomId) {
  if (!confirm('确认随机重置该房间的加入口令？（不影响已注册老成员用个人密码登录）')) return;
  try {
    const sb = getSbAdmin();
    const res = sb
      ? await sb.adminUpdateRoom(token.value, roomId, { regenerate_passcode: true })
      : await adminApi(`/api/admin/rooms/${encodeURIComponent(roomId)}`, {
          method: 'PATCH',
          json: { regenerate_passcode: true }
        });
    rooms.value = res.rooms;
    if (secretReveal.value?.roomId === roomId) {
      secretReveal.value.passcode = res.room.passcode;
    }
    showToast(`新口令已生成：${res.room.passcode}`);
  } catch (err) {
    showToast(err.message);
  }
}

async function rotateAdminKey(room) {
  if (!confirm(`确认重置房间「${room.name}」的管理密钥？\n重置后旧的 rmk_ 管理密钥立即失效，请立刻保存新密钥！`)) return;
  try {
    const sb = getSbAdmin();
    const res = sb
      ? await sb.adminRotateKey(token.value, room.id)
      : await adminApi(`/api/admin/rooms/${encodeURIComponent(room.id)}/rotate-admin-key`, {
          method: 'POST'
        });
    rooms.value = res.rooms;
    showSecretCard('管理密钥已重置 — 旧密钥已失效，请保存新密钥', res.room, res.admin_key);
    showToast('已生成新的房间管理密钥');
  } catch (err) {
    showToast(err.message);
  }
}

async function exportRoom(room) {
  try {
    const sb = getSbAdmin();
    let blob;
    if (sb) {
      const exported = await sb.adminExportRoom(token.value, room.id);
      blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json;charset=utf-8' });
    } else {
      const res = await fetch(`${getApiBaseUrl()}/api/admin/rooms/${encodeURIComponent(room.id)}/export`, {
        headers: token.value ? { 'X-Admin-Token': token.value } : {}
      });
      if (res.status === 401) {
        logoutAdmin(false);
        throw new Error('管理会话已失效，请重新登录');
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `导出失败 (${res.status})`);
      }
      blob = await res.blob();
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `blackboard-${room.id}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`已导出「${room.name}」数据备份`);
  } catch (err) {
    showToast(err.message);
  }
}

async function deleteRoom(room) {
  if (!confirm(`高危操作：确定删除房间「${room.name}」？\n该房间内的所有成员、任务、聊天记录和附件将被永久清除！`)) return;
  try {
    const sb = getSbAdmin();
    const res = sb
      ? await sb.adminDeleteRoom(token.value, room.id)
      : await adminApi(`/api/admin/rooms/${encodeURIComponent(room.id)}`, { method: 'DELETE' });
    rooms.value = res.rooms;
    if (secretReveal.value?.roomId === room.id) {
      secretReveal.value = null;
    }
    showToast(`已删除房间「${room.name}」`);
    if (!isSuperAdmin.value && !rooms.value.length) {
      logoutAdmin(false, 'create');
    }
  } catch (err) {
    showToast(err.message);
  }
}

async function updateMemberRole(memberId, role) {
  try {
    const sb = getSbAdmin();
    const res = sb
      ? await sb.adminUpdateMember(token.value, memberId, { role })
      : await adminApi(`/api/admin/members/${encodeURIComponent(memberId)}`, {
          method: 'PATCH',
          json: { role }
        });
    rooms.value = res.rooms;
    showToast('成员职能已更新');
  } catch (err) {
    showToast(err.message);
    loadOverview().catch(() => {});
  }
}

async function resetMemberPassword(member) {
  if (!confirm(`重置「${member.name}」的登录密码？重置后该成员下次登录需凭房间口令重新设置个人密码。`)) return;
  try {
    const sb = getSbAdmin();
    const res = sb
      ? await sb.adminResetPassword(token.value, member.id)
      : await adminApi(`/api/admin/members/${encodeURIComponent(member.id)}/reset-password`, { method: 'POST' });
    rooms.value = res.rooms;
    showToast(`已重置「${member.name}」的密码`);
  } catch (err) {
    showToast(err.message);
  }
}

async function deleteMember(member) {
  if (!confirm(`确定删除成员「${member.name}」？（其未完成任务会自动退回到所在职能组待认领池）`)) return;
  try {
    const sb = getSbAdmin();
    const res = sb
      ? await sb.adminDeleteMember(token.value, member.id)
      : await adminApi(`/api/admin/members/${encodeURIComponent(member.id)}`, { method: 'DELETE' });
    rooms.value = res.rooms;
    showToast(`已删除成员「${member.name}」`);
  } catch (err) {
    showToast(err.message);
  }
}

async function refresh() {
  try {
    await loadOverview();
    showToast('已刷新');
  } catch (err) {
    showToast(err.message);
  }
}

function switchGateMode(mode) {
  gateMode.value = mode;
  loginError.value = '';
  createError.value = '';
  router.replace({ path: '/admin', query: mode === 'create' ? { mode: 'create' } : {} });
  if (mode === 'login' && !isTouchOrMobile()) {
    nextTick(() => setTimeout(() => keyInputEl.value?.focus(), 30));
  }
}

onMounted(async () => {
  if (token.value) {
    try {
      await loadOverview();
      authenticated.value = true;
      return;
    } catch {
      token.value = '';
      try {
        sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      } catch {}
    }
  }
  if (!isTouchOrMobile() && gateMode.value === 'login') {
    nextTick(() => setTimeout(() => keyInputEl.value?.focus(), 30));
  }
});
</script>

<template>
  <!-- 密钥登录 / 自助建房入口页 -->
  <div v-if="!authenticated" id="admin-gate" class="auth-gate">
    <div class="auth-vline" aria-hidden="true"></div>
    <div class="auth-edge-bar" aria-hidden="true"></div>

    <header class="auth-topbar">
      <div class="rhine-lockup">
        <div class="rl-l1">BLACKBOARD</div>
        <div class="rl-l2">ISOLATED ROOM CONTROL</div>
        <div class="rl-l3"><span class="rl-light">ADMIN</span><span class="rl-bold">OS</span></div>
      </div>
      <div class="auth-clock-block">
        <div class="orange-signal-dots" aria-hidden="true">
          <i></i><i></i><i></i><span class="dot-link"></span><i></i>
        </div>
        <div class="clock-readout">
          <span class="js-clock-hm">{{ hm }}</span><sup class="js-clock-sec">{{ sec }}</sup>
        </div>
        <div class="clock-date js-clock-date">{{ dateStr }}</div>
        <div class="clock-node">■ PRIVILEGED / ROOM-ADMIN</div>
      </div>
    </header>

    <div class="admin-gate-center">
      <div class="auth-panel-wrap">
        <div class="auth-rear" aria-hidden="true"></div>
        <i class="tick tick-tr" aria-hidden="true"></i>
        <i class="tick tick-bl" aria-hidden="true"></i>
        <i class="tick tick-br" aria-hidden="true"></i>
        <div class="auth-card">
          <div class="auth-watermark" aria-hidden="true">{{ gateMode === 'create' ? 'NEW' : 'KEY' }}</div>
          <div class="auth-card-head">
            <div class="auth-tags-l">
              <i class="sq"></i>
              <span>SECTION ADMIN</span>
              <span class="slot-bar"></span>
            </div>
            <div class="auth-tags-r">
              <span class="outline-tag">ROOM ISOLATION</span>
              <span class="solid-tag">{{ gateMode === 'create' ? 'PROVISION' : 'ACCESS' }}</span>
            </div>
          </div>

          <div class="auth-title-row">
            <span class="auth-title-bar"><h1>{{ gateMode === 'create' ? '创建私有房间' : '房间管理控制台' }}</h1></span>
            <span class="auth-state-box">{{ gateMode === 'create' ? 'SELF-SERVICE' : 'ADMIN AUTH' }}</span>
          </div>

          <div class="admin-mode-tabs" role="tablist" aria-label="管理员操作模式">
            <button
              id="admin-tab-login"
              type="button"
              role="tab"
              :aria-selected="gateMode === 'login'"
              class="admin-mode-tab"
              :class="{ active: gateMode === 'login' }"
              @click="switchGateMode('login')"
            >
              密钥登录 // KEY LOGIN
            </button>
            <button
              id="admin-tab-create"
              type="button"
              role="tab"
              :aria-selected="gateMode === 'create'"
              class="admin-mode-tab"
              :class="{ active: gateMode === 'create' }"
              @click="switchGateMode('create')"
            >
              创建私有房间 // NEW ROOM
            </button>
          </div>

          <form v-if="gateMode === 'login'" id="admin-login-form" class="auth-form" @submit.prevent="handleLogin">
            <div class="field">
              <label for="admin-key-input"><i class="sq-sm"></i>管理密钥 // ROOM KEY OR ROOT KEY</label>
              <input
                id="admin-key-input"
                ref="keyInputEl"
                v-model="keyInput"
                type="password"
                required
                placeholder="输入房间管理密钥（rmk_...）或站长超管密钥"
                autocomplete="current-password"
              />
            </div>
            <div v-if="loginError" id="admin-login-error" class="form-error">{{ loginError }}</div>
            <div class="auth-submit-slab">
              <div class="auth-submit-meta">
                <span>■ ISOLATED AUTHORIZATION</span>
                <span>CLEARANCE-R/S</span>
              </div>
              <button type="submit" class="btn-rhine-submit">
                <span class="submit-label">验证进入</span>
                <svg class="i-arrow-svg" viewBox="0 0 16 12" aria-hidden="true">
                  <rect y="5" width="14" height="2" />
                  <rect x="9" y="1" width="7" height="2" transform="rotate(45 9 2)" />
                  <rect x="9" y="9" width="7" height="2" transform="rotate(-45 9 10)" />
                </svg>
              </button>
            </div>
          </form>

          <form v-else id="public-create-room-form" class="auth-form" @submit.prevent="handlePublicCreateRoom">
            <div class="field">
              <label for="public-room-name-input"><i class="sq-sm"></i>房间名称 // ROOM NAME</label>
              <input
                id="public-room-name-input"
                v-model="newRoomName"
                type="text"
                required
                maxlength="40"
                placeholder="例如：独立游戏周末组（可与其他房间重名，完全隐藏隔离）"
              />
            </div>
            <div class="field">
              <label for="public-room-passcode-input">成员加入口令 // PASSCODE（留空自动生成）</label>
              <input
                id="public-room-passcode-input"
                v-model="newRoomPasscode"
                type="text"
                maxlength="64"
                placeholder="留空自动随机生成 12 位口令"
              />
            </div>
            <div v-if="createError" id="admin-create-error" class="form-error">{{ createError }}</div>
            <div class="auth-submit-slab">
              <div class="auth-submit-meta">
                <span>■ PRIVATE PROVISION</span>
                <span>ZERO LISTING</span>
              </div>
              <button type="submit" class="btn-rhine-submit" :disabled="creating">
                <span class="submit-label">{{ creating ? '创建中...' : '立即创建并获取密钥' }}</span>
                <svg class="i-arrow-svg" viewBox="0 0 16 12" aria-hidden="true">
                  <rect y="5" width="14" height="2" />
                  <rect x="9" y="1" width="7" height="2" transform="rotate(45 9 2)" />
                  <rect x="9" y="9" width="7" height="2" transform="rotate(-45 9 10)" />
                </svg>
              </button>
            </div>
          </form>

          <p class="auth-foot">每个房间默认隐藏且彼此完全隔离，仅凭房间码/链接加入，仅凭对应管理密钥（<code>rmk_...</code>）管理该房间</p>
        </div>
      </div>
    </div>

    <footer class="auth-footer">
      <div class="auth-footer-l">
        <span class="footer-bar"></span>
        <span>ADMINISTRATION · ISOLATED ROOMS</span>
      </div>
      <div class="auth-footer-r">
        <RouterLink to="/connect" class="footer-action" style="text-decoration:none;">■ {{ sourceBadgeText }}</RouterLink>
        <span class="footer-sep"></span>
        <RouterLink to="/home" class="footer-action" style="text-decoration:none;">■ HOME</RouterLink>
        <span class="footer-sep"></span>
        <RouterLink to="/demo" class="footer-action" style="text-decoration:none;">■ DEMO</RouterLink>
        <span class="footer-sep"></span>
        <RouterLink to="/" class="footer-action" style="text-decoration:none;">← 返回成员登录</RouterLink>
        <span class="footer-sep"></span>
        <button type="button" class="footer-action js-theme-toggle" @click="toggleTheme">
          ■ THEME: <span class="js-theme-label">{{ themeLabel }}</span>
        </button>
      </div>
    </footer>
  </div>

  <!-- 管理主控制台 -->
  <div v-else id="admin-app" class="admin-shell">
    <header class="topbar">
      <div class="topbar-group topbar-left">
        <div class="brand">
          <span class="brand-box" aria-hidden="true"><span class="brand-box-pip"></span></span>
          <div class="brand-stack">
            <span class="brand-name">{{ isSuperAdmin ? '站长总控面板' : '房间管理面板' }}</span>
            <span class="brand-code">{{ isSuperAdmin ? 'SUPER ADMIN // 全站总控' : 'ROOM ADMIN // 单房隔离管理' }}</span>
          </div>
        </div>
      </div>
      <div class="topbar-group topbar-right">
        <button id="btn-admin-refresh" type="button" class="btn-secondary btn-sm" @click="refresh">刷新数据</button>
        <button
          v-if="!isSuperAdmin"
          id="btn-admin-new-room"
          type="button"
          class="btn-secondary btn-sm"
          @click="logoutAdmin(true, 'create')"
        >
          另建新房间
        </button>
        <RouterLink to="/connect" class="btn-secondary btn-sm" style="text-decoration:none;">{{ sourceBadgeText }}</RouterLink>
        <RouterLink to="/home" class="btn-secondary btn-sm" style="text-decoration:none;">项目首页</RouterLink>
        <RouterLink to="/demo" class="btn-secondary btn-sm" style="text-decoration:none;">演示沙盒</RouterLink>
        <RouterLink to="/" class="btn-secondary btn-sm" style="text-decoration:none;">成员登录页</RouterLink>
        <button type="button" class="btn-secondary btn-sm js-theme-toggle" @click="toggleTheme">
          THEME: <span class="js-theme-label">{{ themeLabel }}</span>
        </button>
        <button id="btn-admin-logout" type="button" class="btn-secondary btn-sm" @click="logoutAdmin(true, 'login')">退出管理</button>
      </div>
    </header>

    <main class="admin-main">
      <div class="admin-container">
        <!-- 一次性管理密钥凭证卡 -->
        <section v-if="secretReveal" id="secret-reveal-card" class="secret-reveal-card" role="alert">
          <div class="secret-reveal-head">
            <div>
              <div class="admin-kicker"><i class="sq-sm"></i>ONE-TIME CREDENTIALS // 仅展示一次</div>
              <h3>{{ secretReveal.title }}</h3>
            </div>
            <div class="secret-reveal-actions">
              <button type="button" class="btn-primary btn-sm" @click="copyAllCredentials">复制全部凭证</button>
              <button type="button" class="btn-secondary btn-sm" @click="secretReveal = null">我已保存，关闭</button>
            </div>
          </div>
          <p class="secret-reveal-warn">
            注意：管理密钥仅存储哈希值，关闭本提示后将无法再次查看明文。丢失后需联系站长重置。
          </p>
          <div class="secret-reveal-grid">
            <div class="secret-item">
              <span class="secret-label">房间码 // ROOM ID</span>
              <div class="secret-val-row">
                <code>{{ secretReveal.roomId }}</code>
                <button type="button" class="btn-secondary btn-sm" @click="handleCopy(secretReveal.roomId, '已复制房间码')">复制</button>
              </div>
            </div>
            <div class="secret-item">
              <span class="secret-label">成员加入口令 // PASSCODE</span>
              <div class="secret-val-row">
                <code>{{ secretReveal.passcode }}</code>
                <button type="button" class="btn-secondary btn-sm" @click="handleCopy(secretReveal.passcode, '已复制房间口令')">复制</button>
              </div>
            </div>
            <div class="secret-item is-full">
              <span class="secret-label">成员直达链接 // INVITE URL</span>
              <div class="secret-val-row">
                <code>{{ secretReveal.inviteUrl }}</code>
                <button type="button" class="btn-secondary btn-sm" @click="handleCopy(secretReveal.inviteUrl, '已复制邀请链接')">复制</button>
              </div>
            </div>
            <div class="secret-item is-full is-secret">
              <span class="secret-label">房间独立管理密钥 // ADMIN KEY（请勿发给普通成员）</span>
              <div class="secret-val-row">
                <code id="revealed-admin-key">{{ secretReveal.adminKey }}</code>
                <button type="button" class="btn-secondary btn-sm" @click="handleCopy(secretReveal.adminKey, '已复制管理密钥')">复制</button>
              </div>
            </div>
          </div>
        </section>

        <!-- 超管创建房间面板 -->
        <section v-if="isSuperAdmin" class="admin-panel">
          <div class="admin-panel-head">
            <div>
              <div class="admin-kicker"><i class="sq-sm"></i>PROVISION // NEW ROOM</div>
              <h2>创建新房间</h2>
            </div>
            <div id="admin-summary" class="admin-summary">
              <span>ROOMS: <b>{{ totalRooms }}</b></span>
              <span>MEMBERS: <b>{{ totalMembers }}</b></span>
              <span>ONLINE: <b>{{ totalOnline }}</b></span>
              <span>ACTIVE TASKS: <b>{{ totalActiveCards }}</b></span>
            </div>
          </div>

          <form id="create-room-form" class="create-room-grid" @submit.prevent="handleCreateRoomAsSuper">
            <div class="field">
              <label for="room-name-input">房间名称 // ROOM NAME</label>
              <input id="room-name-input" v-model="newRoomName" type="text" required maxlength="40" placeholder="例如：核心开发组" />
            </div>
            <div class="field">
              <label for="room-passcode-input">房间口令 // PASSCODE（留空自动生成随机口令）</label>
              <input id="room-passcode-input" v-model="newRoomPasscode" type="text" maxlength="64" placeholder="留空自动随机生成 12 位口令" />
            </div>
            <div class="field create-room-btn-wrap">
              <button type="submit" class="btn-primary">创建房间</button>
            </div>
          </form>
        </section>

        <section class="admin-rooms-section">
          <div class="admin-section-bar">
            <h2>
              <i class="sq-sm"></i>
              {{ isSuperAdmin ? '全部房间与成员' : '当前房间与成员' }}
              <span class="mono-sub">{{ isSuperAdmin ? 'ALL ROOMS & OPERATORS' : 'SCOPED ROOM & OPERATORS' }}</span>
            </h2>
          </div>
          <div id="admin-rooms-list" class="admin-rooms-list">
            <div v-if="!rooms.length" class="admin-empty">
              {{ isSuperAdmin ? '还没有创建任何房间。请在上方填写房间名称并创建第一个协作房间。' : '未找到对应房间，可能已被删除。' }}
            </div>
            <article v-for="room in rooms" :key="room.id" class="room-card" :data-room-card="room.id">
              <div class="room-card-head">
                <div class="room-title-group">
                  <h3 class="room-name">{{ room.name }}</h3>
                  <span class="room-id-chip">{{ room.id }}</span>
                  <span class="room-stats">
                    成员 {{ room.members.length }} · 在线 {{ room.members.filter((m) => m.online).length }} · 进行中 {{ room.active_card_count }}/{{ room.card_count }} · 聊天 {{ room.chat_count }}
                  </span>
                </div>
                <div class="room-head-actions">
                  <button type="button" class="btn-secondary btn-sm" @click="handleCopy(roomInviteUrl(room.id), '已复制房间直达链接')">
                    复制直达链接
                  </button>
                  <button type="button" class="btn-secondary btn-sm" @click="exportRoom(room)">
                    导出备份 (.json)
                  </button>
                  <button type="button" class="btn-secondary btn-sm" @click="rotateAdminKey(room)">
                    重置管理密钥
                  </button>
                  <button type="button" class="btn-secondary btn-sm" @click="renameRoom(room)">重命名</button>
                  <button type="button" class="btn-danger-outline" @click="deleteRoom(room)">删除房间</button>
                </div>
              </div>

              <div class="room-passcode-bar">
                <div class="passcode-display">
                  <span class="passcode-label">ROOM PASSCODE //</span>
                  <code class="passcode-code">{{ room.passcode }}</code>
                  <button type="button" class="btn-secondary btn-sm" @click="handleCopy(room.passcode, '已复制房间口令')">
                    复制口令
                  </button>
                </div>
                <div class="passcode-edit-row">
                  <input
                    v-model="passcodeDrafts[room.id]"
                    type="text"
                    maxlength="64"
                    placeholder="输入新口令（≥4位）"
                  />
                  <button type="button" class="btn-secondary btn-sm" @click="savePasscode(room.id)">修改口令</button>
                  <button type="button" class="btn-secondary btn-sm" @click="regenPasscode(room.id)">随机重置</button>
                </div>
              </div>

              <div class="room-members-wrap">
                <div class="room-members-head">MEMBERS ({{ room.members.length }})</div>
                <div v-if="!room.members.length" class="muted-text">
                  该房间暂无已注册成员，发送直达链接与口令给队友即可加入。
                </div>
                <table v-else class="admin-member-table">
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
                    <tr v-for="m in room.members" :key="m.id">
                      <td class="admin-member-name-cell">
                        <strong>{{ m.name }}</strong>
                        <div class="muted-text" style="font-family:var(--mono);font-size:11px;">{{ m.id }}</div>
                      </td>
                      <td data-label="职能">
                        <select
                          class="member-role-select"
                          :value="m.role"
                          aria-label="修改职能"
                          @change="updateMemberRole(m.id, $event.target.value)"
                        >
                          <option v-for="r in roles" :key="r.id" :value="r.id">{{ r.label }}</option>
                        </select>
                      </td>
                      <td data-label="状态">
                        <span>
                          <span v-if="m.online" class="member-status-pill is-online">ONLINE</span>
                          <span v-else class="member-status-pill">OFFLINE</span>
                          <span v-if="!m.has_password" class="member-status-pill is-warn" style="margin-left:4px;">待设密码</span>
                        </span>
                      </td>
                      <td class="muted-text admin-member-focus-cell" data-label="今日在做">{{ m.today_focus || '—' }}</td>
                      <td class="admin-member-actions-cell">
                        <div class="member-actions">
                          <button type="button" class="btn-secondary btn-sm" @click="resetMemberPassword(m)">重置密码</button>
                          <button type="button" class="btn-danger-outline" @click="deleteMember(m)">删除</button>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </article>
          </div>
        </section>
      </div>
    </main>
  </div>
</template>
