<script setup>
import { ref, computed, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { useClock } from '../composables/useClock.js';
import { useTheme } from '../composables/useTheme.js';
import { ROLE_COLORS, ROLE_CODES, LAST_NAME_KEY } from '../utils/format.js';

const props = defineProps({
  store: { type: Object, required: true }
});

const { hm, sec, dateStr } = useClock();
const { themeLabel, toggleTheme } = useTheme();

const nickname = ref('');
const password = ref('');
const passwordConfirm = ref('');
const passcode = ref('');
const errorMsg = ref('');
const submitting = ref(false);

try {
  nickname.value = localStorage.getItem(LAST_NAME_KEY) || '';
} catch {}

const rooms = computed(() => props.store.state.meta?.rooms || []);
const roles = computed(() => props.store.state.meta?.roles || []);

const selectedRoom = computed(() => {
  if (!rooms.value.length) return null;
  return rooms.value.find((r) => r.id === props.store.state.selectedAuthRoomId) || rooms.value[0];
});

watch(
  rooms,
  (list) => {
    if (!list.length) {
      props.store.state.selectedAuthRoomId = '';
    } else if (!list.some((r) => r.id === props.store.state.selectedAuthRoomId)) {
      props.store.state.selectedAuthRoomId = list[0].id;
    }
  },
  { immediate: true }
);

const roleMembers = computed(() => {
  return (selectedRoom.value?.members || []).filter((m) => m.role === props.store.state.selectedAuthRole);
});

const isFirstTime = computed(() => {
  if (!rooms.value.length) return false;
  const roleLabel = props.store.getRole(props.store.state.selectedAuthRole).label;
  const effectiveName = (nickname.value.trim() || roleLabel).toLowerCase();
  const existing = (selectedRoom.value?.members || []).find((m) => m.name.toLowerCase() === effectiveName);
  return !existing || !existing.has_password;
});

const submitLabel = computed(() => {
  if (!rooms.value.length) return '暂无可用房间';
  return isFirstTime.value ? '首次进入' : '进入';
});

function selectRole(roleId) {
  props.store.state.selectedAuthRole = roleId;
  errorMsg.value = '';
}

async function handleSubmit() {
  errorMsg.value = '';
  if (!props.store.state.selectedAuthRoomId) {
    errorMsg.value = '请先由管理员在管理面板创建房间';
    return;
  }
  if (isFirstTime.value) {
    if (password.value.length < 4) {
      errorMsg.value = '首次设置密码长度至少为 4 位';
      return;
    }
    if (password.value !== passwordConfirm.value) {
      errorMsg.value = '两次输入的密码不一致';
      return;
    }
  }

  submitting.value = true;
  try {
    await props.store.enterRoom({
      room_id: props.store.state.selectedAuthRoomId,
      role: props.store.state.selectedAuthRole,
      name: nickname.value.trim(),
      password: password.value,
      confirm_password: isFirstTime.value ? passwordConfirm.value : undefined,
      passcode: isFirstTime.value ? passcode.value : undefined
    });
    password.value = '';
    passwordConfirm.value = '';
    passcode.value = '';
  } catch (err) {
    errorMsg.value = err.message;
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div id="auth-gate" class="auth-gate">
    <div class="auth-vline" aria-hidden="true"></div>
    <div class="auth-edge-bar" aria-hidden="true"></div>

    <header class="auth-topbar">
      <div class="rhine-lockup">
        <div class="rl-l1">BLACKBOARD</div>
        <div class="rl-l2">SYNTHESIZE TASK MATRIX</div>
        <div class="rl-l3"><span class="rl-light">STUDIO</span><span class="rl-bold">OS</span></div>
      </div>
      <div class="auth-clock-block">
        <div class="orange-signal-dots" aria-hidden="true">
          <i></i><i></i><i></i><span class="dot-link"></span><i></i>
        </div>
        <div class="clock-readout">
          <span class="js-clock-hm">{{ hm }}</span><sup class="js-clock-sec">{{ sec }}</sup>
        </div>
        <div class="clock-date js-clock-date">{{ dateStr }}</div>
        <div class="clock-node">■ TERMINAL / LOCAL-NODE</div>
      </div>
    </header>

    <div class="auth-stage">
      <aside class="auth-aside" aria-hidden="true">
        <div class="aside-slab">
          <div class="aside-tag">BLACKBOARD DATABASE</div>
          <p class="aside-copy">
            面向策划 / 程序 / 美术 / 文案四职能的轻量需求流转、附件交付与实时通讯黑板。
          </p>
        </div>
        <div class="aside-slab">
          <div class="aside-tag">SYSTEM SPEC</div>
          <ul class="aside-log">
            <li>LINK ESTABLISHED · LOCAL-NODE</li>
            <li>WORKFLOW · TODO → ACTIVE → REVIEW → DONE</li>
            <li>ISOLATION · ROLE POOL &amp; DIRECT LINK</li>
            <li>AUTH MODE · MEMBER KEY + TEAM PASSCODE</li>
          </ul>
        </div>
        <div class="aside-keys">
          <span><kbd>ENTER</kbd> 提交</span>
          <span><kbd>ESC</kbd> 取消</span>
          <span><kbd>TAB</kbd> 切换</span>
        </div>
      </aside>

      <div class="auth-panel-wrap">
        <div class="auth-rear" aria-hidden="true"></div>
        <i class="tick tick-tr" aria-hidden="true"></i>
        <i class="tick tick-bl" aria-hidden="true"></i>
        <i class="tick tick-br" aria-hidden="true"></i>
        <div class="auth-card">
          <div class="auth-hex" aria-hidden="true"></div>
          <div class="auth-watermark" aria-hidden="true">ACCESS</div>

          <div class="auth-card-head">
            <div class="auth-tags-l">
              <i class="sq"></i>
              <span>SECTION ACCESS</span>
              <span class="slot-bar"></span>
            </div>
            <div class="auth-tags-r">
              <span class="outline-tag">GENERAL ACCESS CONTENT</span>
              <span class="solid-tag">BLACKBOARD.OS</span>
            </div>
          </div>

          <div class="auth-title-row">
            <span class="auth-title-bar"><h1>需求黑板</h1></span>
            <span class="auth-state-box">OPERATOR LOGIN</span>
          </div>

          <form id="auth-form" class="auth-form" @submit.prevent="handleSubmit">
            <div class="field">
              <label for="auth-room"><i class="sq-sm"></i>选择房间 // ROOM</label>
              <select
                id="auth-room"
                v-model="props.store.state.selectedAuthRoomId"
                :disabled="!rooms.length"
                @change="errorMsg = ''"
              >
                <option v-if="!rooms.length" value="">（尚未创建房间）</option>
                <option v-for="r in rooms" :key="r.id" :value="r.id">
                  {{ r.name }} ({{ r.member_count }}人)
                </option>
              </select>
              <div v-if="!rooms.length" id="auth-no-rooms-hint" class="form-error">
                暂未创建房间，请先由管理员点击右下角「ADMIN」创建房间并设置口令
              </div>
            </div>

            <div class="field">
              <label><i class="sq-sm"></i>选择职能 // DIVISION</label>
              <div id="auth-role-grid" class="role-picker-grid">
                <button
                  v-for="r in roles"
                  :key="r.id"
                  type="button"
                  class="role-pick-btn"
                  :class="{ selected: props.store.state.selectedAuthRole === r.id }"
                  :data-role="r.id"
                  :style="{ '--role-color': ROLE_COLORS[r.id] || '#75726c' }"
                  @click="selectRole(r.id)"
                >
                  <span class="role-pick-code">{{ ROLE_CODES[r.id] || r.id.slice(0, 3).toUpperCase() }}</span>
                  <span class="role-pick-label">{{ r.label }}</span>
                </button>
              </div>
            </div>

            <div class="field-row-2">
              <div class="field">
                <label for="auth-nickname">称呼 // CALLSIGN</label>
                <input
                  id="auth-nickname"
                  v-model="nickname"
                  type="text"
                  maxlength="20"
                  list="auth-name-list"
                  placeholder="你的昵称"
                  autocomplete="username"
                  @input="errorMsg = ''"
                />
                <datalist id="auth-name-list">
                  <option v-for="m in roleMembers" :key="m.id" :value="m.name"></option>
                </datalist>
              </div>
              <div class="field">
                <label id="auth-password-label" for="auth-password">
                  {{ isFirstTime ? '设置密码 // SET KEY' : '密码 // ACCESS KEY' }}
                </label>
                <input
                  id="auth-password"
                  v-model="password"
                  type="password"
                  required
                  :placeholder="isFirstTime ? '设置你的密码（至少4位）' : '输入你的密码'"
                  autocomplete="current-password"
                />
              </div>
            </div>

            <div v-if="isFirstTime" id="auth-first-row" class="field-row-2">
              <div class="field">
                <label for="auth-password-confirm">确认密码 // CONFIRM</label>
                <input
                  id="auth-password-confirm"
                  v-model="passwordConfirm"
                  type="password"
                  :required="isFirstTime"
                  placeholder="再次输入密码"
                  autocomplete="new-password"
                />
              </div>
              <div class="field">
                <label for="auth-passcode">房间口令 // ROOM KEY</label>
                <input
                  id="auth-passcode"
                  v-model="passcode"
                  type="password"
                  :required="isFirstTime"
                  placeholder="向管理员获取房间口令"
                />
              </div>
            </div>

            <div v-if="errorMsg" id="auth-error" class="form-error">{{ errorMsg }}</div>

            <div class="auth-submit-slab">
              <div class="auth-submit-meta">
                <span>■ AUTHORIZATION</span>
                <span>LEVEL-A</span>
              </div>
              <button
                id="auth-submit-btn"
                type="submit"
                class="btn-rhine-submit"
                :disabled="!rooms.length || submitting"
              >
                <span class="submit-label">{{ submitLabel }}</span>
                <svg class="i-arrow-svg" viewBox="0 0 16 12" aria-hidden="true">
                  <rect y="5" width="14" height="2" />
                  <rect x="9" y="1" width="7" height="2" transform="rotate(45 9 2)" />
                  <rect x="9" y="9" width="7" height="2" transform="rotate(-45 9 10)" />
                </svg>
              </button>
            </div>
          </form>

          <p class="auth-foot">首次加入房间需输入管理员设置的房间口令，之后凭「房间 + 职能 + 称呼 + 密码」登录</p>
        </div>
      </div>
    </div>

    <footer class="auth-footer">
      <div class="auth-footer-l">
        <span class="footer-bar"></span>
        <span>BLACKBOARD · SEALED WORKSPACE</span>
      </div>
      <div class="auth-footer-r">
        <RouterLink to="/home" class="footer-action" style="text-decoration:none;">■ HOME</RouterLink>
        <span class="footer-sep"></span>
        <RouterLink to="/demo" class="footer-action" style="text-decoration:none;">■ DEMO</RouterLink>
        <span class="footer-sep"></span>
        <RouterLink to="/admin" class="footer-action" style="text-decoration:none;">■ ADMIN</RouterLink>
        <span class="footer-sep"></span>
        <button type="button" class="footer-action js-theme-toggle" @click="toggleTheme">
          ■ THEME: <span class="js-theme-label">{{ themeLabel }}</span>
        </button>
        <span class="footer-sep"></span>
        <span>POWERED BY <b>STUDIO OS</b></span>
        <span class="footer-dash"></span>
      </div>
    </footer>
  </div>
</template>
