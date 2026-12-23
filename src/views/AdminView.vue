<script setup>
import { ref, computed, onMounted, nextTick } from 'vue';
import { RouterLink } from 'vue-router';
import { useClock } from '../composables/useClock.js';
import { useTheme } from '../composables/useTheme.js';
import { showToast } from '../composables/useToast.js';
import { ADMIN_TOKEN_KEY, copyText, isTouchOrMobile } from '../utils/format.js';

const { hm, sec, dateStr } = useClock();
const { themeLabel, toggleTheme } = useTheme();

const token = ref('');
const keyInput = ref('');
const keyInputEl = ref(null);
const loginError = ref('');
const authenticated = ref(false);

const roles = ref([]);
const rooms = ref([]);
const newRoomName = ref('');
const newRoomPasscode = ref('');
const passcodeDrafts = ref({});

try {
  token.value = sessionStorage.getItem(ADMIN_TOKEN_KEY) || '';
} catch {}

const totalRooms = computed(() => rooms.value.length);
const totalMembers = computed(() => rooms.value.reduce((sum, r) => sum + r.members.length, 0));
const totalOnline = computed(() => rooms.value.reduce((sum, r) => sum + r.members.filter((m) => m.online).length, 0));
const totalActiveCards = computed(() => rooms.value.reduce((sum, r) => sum + r.active_card_count, 0));

async function adminApi(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (token.value) headers['X-Admin-Token'] = token.value;
  const fetchOpts = { ...options, headers };
  if (fetchOpts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchOpts.body = JSON.stringify(fetchOpts.json);
    delete fetchOpts.json;
  }
  const res = await fetch(url, fetchOpts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/admin/login') {
    logoutAdmin(false);
    throw new Error(data.error || '管理员会话已失效，请重新输入管理员密钥');
  }
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

async function loadOverview() {
  const data = await adminApi('/api/admin/overview');
  roles.value = data.roles || [];
  rooms.value = data.rooms || [];
}

function logoutAdmin(ask = true) {
  if (ask && !confirm('确定退出管理员控制台？')) return;
  token.value = '';
  authenticated.value = false;
  try {
    sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {}
  if (!isTouchOrMobile()) {
    nextTick(() => setTimeout(() => keyInputEl.value?.focus(), 30));
  }
}

async function handleLogin() {
  loginError.value = '';
  try {
    const data = await adminApi('/api/admin/login', {
      method: 'POST',
      json: { admin_key: keyInput.value }
    });
    token.value = data.token;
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

async function handleCreateRoom() {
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
    showToast(`已创建房间「${res.room.name}」，口令：${res.room.passcode}`);
  } catch (err) {
    showToast(err.message);
  }
}

function roomInviteUrl(roomId) {
  return `${window.location.origin}/?room=${encodeURIComponent(roomId)}`;
}

async function handleCopy(text, okMsg) {
  const ok = await copyText(text);
  if (ok) showToast(okMsg);
}

async function renameRoom(room) {
  const next = prompt('请输入新的房间名称：', room.name);
  if (!next || !next.trim() || next.trim() === room.name) return;
  try {
    const res = await adminApi(`/api/admin/rooms/${encodeURIComponent(room.id)}`, {
      method: 'PATCH',
      json: { name: next.trim() }
    });
    rooms.value = res.rooms;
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
    const res = await adminApi(`/api/admin/rooms/${encodeURIComponent(roomId)}`, {
      method: 'PATCH',
      json: { passcode }
    });
    rooms.value = res.rooms;
    passcodeDrafts.value[roomId] = '';
    showToast('房间口令已修改');
  } catch (err) {
    showToast(err.message);
  }
}

async function regenPasscode(roomId) {
  if (!confirm('确认随机重置该房间的加入口令？（不影响已注册老成员用个人密码登录）')) return;
  try {
    const res = await adminApi(`/api/admin/rooms/${encodeURIComponent(roomId)}`, {
      method: 'PATCH',
      json: { regenerate_passcode: true }
    });
    rooms.value = res.rooms;
    showToast(`新口令已生成：${res.room.passcode}`);
  } catch (err) {
    showToast(err.message);
  }
}

async function deleteRoom(room) {
  if (!confirm(`高危操作：确定删除房间「${room.name}」？\n该房间内的所有成员、任务、聊天记录和附件将被永久清除！`)) return;
  try {
    const res = await adminApi(`/api/admin/rooms/${encodeURIComponent(room.id)}`, { method: 'DELETE' });
    rooms.value = res.rooms;
    showToast(`已删除房间「${room.name}」`);
  } catch (err) {
    showToast(err.message);
  }
}

async function updateMemberRole(memberId, role) {
  try {
    const res = await adminApi(`/api/admin/members/${encodeURIComponent(memberId)}`, {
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
    const res = await adminApi(`/api/admin/members/${encodeURIComponent(member.id)}/reset-password`, { method: 'POST' });
    rooms.value = res.rooms;
    showToast(`已重置「${member.name}」的密码`);
  } catch (err) {
    showToast(err.message);
  }
}

async function deleteMember(member) {
  if (!confirm(`确定删除成员「${member.name}」？（其未完成任务会自动退回到所在职能组待认领池）`)) return;
  try {
    const res = await adminApi(`/api/admin/members/${encodeURIComponent(member.id)}`, { method: 'DELETE' });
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
  if (!isTouchOrMobile()) {
    nextTick(() => setTimeout(() => keyInputEl.value?.focus(), 30));
  }
});
</script>

<template>
  <!-- 管理员密钥登录页 -->
  <div v-if="!authenticated" id="admin-gate" class="auth-gate">
    <div class="auth-vline" aria-hidden="true"></div>
    <div class="auth-edge-bar" aria-hidden="true"></div>

    <header class="auth-topbar">
      <div class="rhine-lockup">
        <div class="rl-l1">BLACKBOARD</div>
        <div class="rl-l2">ROOT CONTROL MATRIX</div>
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
        <div class="clock-node">■ PRIVILEGED / ADMIN-NODE</div>
      </div>
    </header>

    <div class="admin-gate-center">
      <div class="auth-panel-wrap">
        <div class="auth-rear" aria-hidden="true"></div>
        <i class="tick tick-tr" aria-hidden="true"></i>
        <i class="tick tick-bl" aria-hidden="true"></i>
        <i class="tick tick-br" aria-hidden="true"></i>
        <div class="auth-card">
          <div class="auth-watermark" aria-hidden="true">ROOT</div>
          <div class="auth-card-head">
            <div class="auth-tags-l">
              <i class="sq"></i>
              <span>SECTION ADMIN</span>
              <span class="slot-bar"></span>
            </div>
            <div class="auth-tags-r">
              <span class="outline-tag">RESTRICTED ACCESS</span>
              <span class="solid-tag">LEVEL-S</span>
            </div>
          </div>

          <div class="auth-title-row">
            <span class="auth-title-bar"><h1>管理员控制台</h1></span>
            <span class="auth-state-box">ADMIN AUTH</span>
          </div>

          <form id="admin-login-form" class="auth-form" @submit.prevent="handleLogin">
            <div class="field">
              <label for="admin-key-input"><i class="sq-sm"></i>管理员密钥 // ADMIN KEY</label>
              <input
                id="admin-key-input"
                ref="keyInputEl"
                v-model="keyInput"
                type="password"
                required
                placeholder="输入服务器 data/admin-key.txt 中的管理员密钥"
                autocomplete="current-password"
              />
            </div>
            <div v-if="loginError" id="admin-login-error" class="form-error">{{ loginError }}</div>
            <div class="auth-submit-slab">
              <div class="auth-submit-meta">
                <span>■ ROOT AUTHORIZATION</span>
                <span>CLEARANCE-S</span>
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
          <p class="auth-foot">管理员可创建房间、设置或重置房间口令，并管理房间成员（删除/改职能/重置密码）</p>
        </div>
      </div>
    </div>

    <footer class="auth-footer">
      <div class="auth-footer-l">
        <span class="footer-bar"></span>
        <span>ADMINISTRATION · ROOM MATRIX</span>
      </div>
      <div class="auth-footer-r">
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

  <!-- 管理员主控制台 -->
  <div v-else id="admin-app" class="admin-shell">
    <header class="topbar">
      <div class="topbar-group topbar-left">
        <div class="brand">
          <span class="brand-box" aria-hidden="true"><span class="brand-box-pip"></span></span>
          <div class="brand-stack">
            <span class="brand-name">管理员面板</span>
            <span class="brand-code">ADMIN // ROOM MATRIX</span>
          </div>
        </div>
      </div>
      <div class="topbar-group topbar-right">
        <button id="btn-admin-refresh" type="button" class="btn-secondary btn-sm" @click="refresh">刷新数据</button>
        <RouterLink to="/home" class="btn-secondary btn-sm" style="text-decoration:none;">项目首页</RouterLink>
        <RouterLink to="/demo" class="btn-secondary btn-sm" style="text-decoration:none;">演示沙盒</RouterLink>
        <RouterLink to="/" class="btn-secondary btn-sm" style="text-decoration:none;">成员登录页</RouterLink>
        <button type="button" class="btn-secondary btn-sm js-theme-toggle" @click="toggleTheme">
          THEME: <span class="js-theme-label">{{ themeLabel }}</span>
        </button>
        <button id="btn-admin-logout" type="button" class="btn-secondary btn-sm" @click="logoutAdmin(true)">退出管理</button>
      </div>
    </header>

    <main class="admin-main">
      <div class="admin-container">
        <section class="admin-panel">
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

          <form id="create-room-form" class="create-room-grid" @submit.prevent="handleCreateRoom">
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
            <h2><i class="sq-sm"></i>全部房间与成员 <span class="mono-sub">ROOMS &amp; OPERATORS</span></h2>
          </div>
          <div id="admin-rooms-list" class="admin-rooms-list">
            <div v-if="!rooms.length" class="admin-empty">
              还没有创建任何房间。请在上方填写房间名称并创建第一个协作房间。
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
