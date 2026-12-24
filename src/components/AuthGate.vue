<script setup>
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { useClock } from '../composables/useClock.js';
import { useTheme } from '../composables/useTheme.js';
import {
  ROLE_COLORS,
  ROLE_CODES,
  LAST_NAME_KEY,
  ADMIN_TOKEN_KEY,
  parseRoomCodeInput,
  isRoomAdminKeyFormat
} from '../utils/format.js';
import { useDataSource, getApiBaseUrl } from '../composables/useDataSource.js';
import { createSupabaseAdapter } from '../composables/useSupabaseAdapter.js';

const props = defineProps({
  store: { type: Object, required: true }
});

const router = useRouter();
const { hm, sec, dateStr } = useClock();
const { themeLabel, toggleTheme } = useTheme();
const { source, sourceBadgeText } = useDataSource();

const roomInput = ref('');
const resolvedRoom = ref(null);
const lookupState = ref('idle'); // idle | loading | found | not_found | admin_key
const lookupMessage = ref('');
const memberCheck = ref({ exists: false, has_password: false, role: null });

const nickname = ref('');
const password = ref('');
const passwordConfirm = ref('');
const passcode = ref('');
const passcodeAutoFilled = ref(false);
const errorMsg = ref('');
const submitting = ref(false);

let lookupTimer = null;
let memberTimer = null;
let lookupSeq = 0;
let memberSeq = 0;

try {
  nickname.value = localStorage.getItem(LAST_NAME_KEY) || '';
} catch {}

if (props.store.state.selectedAuthRoomId) {
  roomInput.value = props.store.state.selectedAuthRoomId;
}

const roles = computed(() => props.store.state.meta?.roles || []);
const isAdminKeyMode = computed(() => lookupState.value === 'admin_key');

const roleConflictMsg = computed(() => {
  if (!memberCheck.value?.exists || !memberCheck.value.role) return '';
  if (memberCheck.value.role === props.store.state.selectedAuthRole) return '';
  const belongLabel = props.store.getRole(memberCheck.value.role).label;
  return `提示：昵称「${effectiveNickname.value}」在该房间已属于${belongLabel}，请切换职能或更换称呼`;
});

const effectiveNickname = computed(() => {
  const roleLabel = props.store.getRole(props.store.state.selectedAuthRole).label;
  return nickname.value.trim() || roleLabel;
});

const isFirstTime = computed(() => {
  if (!resolvedRoom.value || isAdminKeyMode.value) return false;
  return !memberCheck.value?.has_password;
});

const submitLabel = computed(() => {
  if (isAdminKeyMode.value) return '验证密钥跳转管理台';
  if (!resolvedRoom.value) return '请先定位房间';
  return isFirstTime.value ? '首次进入' : '进入';
});

const submitDisabled = computed(() => {
  if (submitting.value) return true;
  if (isAdminKeyMode.value) return false;
  return !resolvedRoom.value;
});

async function performLookup(rawVal) {
  const trimmed = String(rawVal || '').trim();
  const seq = ++lookupSeq;
  errorMsg.value = '';

  if (!trimmed) {
    resolvedRoom.value = null;
    lookupState.value = 'idle';
    lookupMessage.value = '';
    memberCheck.value = { exists: false, has_password: false, role: null };
    props.store.state.selectedAuthRoomId = '';
    return;
  }

  if (isRoomAdminKeyFormat(trimmed)) {
    resolvedRoom.value = null;
    lookupState.value = 'admin_key';
    lookupMessage.value = '检测到房间独立管理密钥（rmk_...），可直接进入该房间的隔离管理台';
    memberCheck.value = { exists: false, has_password: false, role: null };
    return;
  }

  const hashIdx = trimmed.indexOf('#c=');
  if (hashIdx !== -1) {
    const hashPart = trimmed.slice(hashIdx);
    lookupState.value = 'loading';
    lookupMessage.value = '正在跳转至配置邀请链接...';
    router.push(`/connect${hashPart}`);
    return;
  }

  const code = parseRoomCodeInput(trimmed);
  lookupState.value = 'loading';
  lookupMessage.value = '正在检索房间...';
  try {
    const result = await props.store.lookupRoom(code);
    const room = result?.room || null;
    const matchedBy = result?.matched_by || 'id';
    if (seq !== lookupSeq) return;
    if (room) {
      resolvedRoom.value = room;
      lookupState.value = 'found';
      if (matchedBy === 'passcode') {
        lookupMessage.value = `已通过口令定位房间：${room.name}（${room.member_count}人）`;
        passcode.value = code;
        passcodeAutoFilled.value = true;
      } else {
        lookupMessage.value = `已定位房间：${room.name}（${room.member_count}人）`;
        if (passcodeAutoFilled.value) {
          passcode.value = '';
          passcodeAutoFilled.value = false;
        }
      }
      props.store.state.selectedAuthRoomId = room.id;
      scheduleMemberCheck();
    } else {
      resolvedRoom.value = null;
      lookupState.value = 'not_found';
      lookupMessage.value = '未找到该房间，请核对房间码、房间口令或邀请链接';
      memberCheck.value = { exists: false, has_password: false, role: null };
    }
  } catch (err) {
    if (seq !== lookupSeq) return;
    resolvedRoom.value = null;
    lookupState.value = 'not_found';
    lookupMessage.value = err.message || '未找到该房间，请核对房间码、房间口令或邀请链接';
    memberCheck.value = { exists: false, has_password: false, role: null };
  }
}

async function performMemberCheck() {
  if (!resolvedRoom.value) return;
  const seq = ++memberSeq;
  try {
    const info = await props.store.checkMemberStatus(resolvedRoom.value.id, effectiveNickname.value);
    if (seq !== memberSeq) return;
    memberCheck.value = {
      exists: Boolean(info?.exists),
      has_password: Boolean(info?.has_password),
      role: info?.role || null
    };
  } catch {
    if (seq !== memberSeq) return;
    memberCheck.value = { exists: false, has_password: false, role: null };
  }
}

function scheduleLookup(val) {
  if (lookupTimer) clearTimeout(lookupTimer);
  lookupTimer = setTimeout(() => performLookup(val), 250);
}

function scheduleMemberCheck() {
  if (memberTimer) clearTimeout(memberTimer);
  memberTimer = setTimeout(() => performMemberCheck(), 200);
}

watch(
  roomInput,
  (val) => {
    const trimmed = String(val || '').trim();
    if (!trimmed) {
      performLookup('');
      return;
    }
    if (isRoomAdminKeyFormat(trimmed)) {
      performLookup(trimmed);
      return;
    }
    scheduleLookup(trimmed);
  },
  { immediate: true }
);

watch(
  () => props.store.state.selectedAuthRoomId,
  (newId) => {
    if (!newId) return;
    if (resolvedRoom.value?.id === newId) return;
    if (isRoomAdminKeyFormat(roomInput.value)) return;
    if (parseRoomCodeInput(roomInput.value) !== newId) {
      roomInput.value = newId;
    }
  }
);

watch(effectiveNickname, () => {
  if (resolvedRoom.value) {
    scheduleMemberCheck();
  }
});

function selectRole(roleId) {
  props.store.state.selectedAuthRole = roleId;
  errorMsg.value = '';
}

async function jumpToAdminWithKey() {
  const key = roomInput.value.trim();
  if (!key) return;
  errorMsg.value = '';
  submitting.value = true;
  try {
    let data;
    if (source.mode === 'supabase') {
      const sb = createSupabaseAdapter(source);
      data = await sb.adminLogin(key);
    } else {
      const res = await fetch(`${getApiBaseUrl()}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ admin_key: key })
      });
      data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || '管理密钥不正确');
      }
    }
    try {
      sessionStorage.setItem(ADMIN_TOKEN_KEY, data.token);
    } catch {}
    router.push('/admin');
  } catch (err) {
    errorMsg.value = err.message;
  } finally {
    submitting.value = false;
  }
}

async function handleSubmit() {
  errorMsg.value = '';
  if (isAdminKeyMode.value) {
    await jumpToAdminWithKey();
    return;
  }
  if (!resolvedRoom.value) {
    errorMsg.value = '请先输入有效的房间码或邀请链接';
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
    if (!passcode.value.trim()) {
      errorMsg.value = '首次加入房间请输入房间口令';
      return;
    }
  }

  submitting.value = true;
  try {
    await props.store.enterRoom({
      room_id: resolvedRoom.value.id,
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

onBeforeUnmount(() => {
  if (lookupTimer) clearTimeout(lookupTimer);
  if (memberTimer) clearTimeout(memberTimer);
});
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
        <div class="clock-node">■ TERMINAL / ISOLATED-NODE</div>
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
          <div class="aside-tag">PRIVACY SPEC</div>
          <ul class="aside-log">
            <li>ROOMS · HIDDEN BY DEFAULT (NO LISTING)</li>
            <li>ENTRY · ROOM CODE / INVITE LINK / KEY</li>
            <li>ADMIN · ISOLATED PER-ROOM SECRET (RMK_)</li>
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
              <span class="outline-tag">PRIVATE ROOM ENTRY</span>
              <span class="solid-tag">BLACKBOARD.OS</span>
            </div>
          </div>

          <div class="auth-title-row">
            <span class="auth-title-bar"><h1>需求黑板</h1></span>
            <span class="auth-state-box">{{ isAdminKeyMode ? 'ADMIN KEY' : 'OPERATOR LOGIN' }}</span>
          </div>

          <form id="auth-form" class="auth-form" @submit.prevent="handleSubmit">
            <div class="field">
              <label for="auth-room-code"><i class="sq-sm"></i>房间码 / 房间口令 / 邀请链接或管理密钥 // ROOM CODE OR KEY</label>
              <input
                id="auth-room-code"
                v-model="roomInput"
                type="text"
                autocomplete="off"
                spellcheck="false"
                placeholder="输入房间码(r_...)、房间口令、邀请链接，或 rmk_ 管理密钥"
              />
              <div v-if="lookupState === 'found'" id="auth-room-status" class="room-lookup-status is-ok">
                <span>✓ {{ lookupMessage }}</span>
              </div>
              <div v-else-if="lookupState === 'not_found'" id="auth-room-status" class="room-lookup-status is-err">
                <span>! {{ lookupMessage }}</span>
              </div>
              <div v-else-if="lookupState === 'loading'" id="auth-room-status" class="room-lookup-status">
                <span>{{ lookupMessage }}</span>
              </div>
              <div v-else-if="lookupState === 'admin_key'" id="auth-room-status" class="room-lookup-status is-key">
                <span>{{ lookupMessage }}</span>
                <button
                  id="auth-jump-admin-btn"
                  type="button"
                  class="btn-secondary btn-sm"
                  :disabled="submitting"
                  @click="jumpToAdminWithKey"
                >
                  直接进入管理台 →
                </button>
              </div>
              <div v-else class="room-lookup-hint">
                <span>输入房间码加入团队，或 </span>
                <RouterLink to="/admin?mode=create" class="room-create-inline-link">免费创建私有房间 →</RouterLink>
              </div>
            </div>

            <template v-if="!isAdminKeyMode">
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
                    placeholder="你的昵称"
                    autocomplete="username"
                    @input="errorMsg = ''"
                  />
                </div>
                <div class="field">
                  <label id="auth-password-label" for="auth-password">
                    {{ isFirstTime ? '设置密码 // SET KEY' : '密码 // ACCESS KEY' }}
                  </label>
                  <input
                    id="auth-password"
                    v-model="password"
                    type="password"
                    :required="!isAdminKeyMode"
                    :placeholder="isFirstTime ? '设置你的密码（至少4位）' : '输入你的密码'"
                    autocomplete="current-password"
                  />
                </div>
              </div>

              <div v-if="roleConflictMsg" class="room-lookup-status is-err">
                <span>{{ roleConflictMsg }}</span>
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
                    placeholder="向房间管理员获取口令"
                  />
                </div>
              </div>
            </template>

            <div v-if="errorMsg" id="auth-error" class="form-error">{{ errorMsg }}</div>

            <div class="auth-submit-slab">
              <div class="auth-submit-meta">
                <span>■ {{ isAdminKeyMode ? 'ROOM ADMIN' : 'AUTHORIZATION' }}</span>
                <span>{{ isAdminKeyMode ? 'LEVEL-R' : 'LEVEL-A' }}</span>
              </div>
              <button
                id="auth-submit-btn"
                type="submit"
                class="btn-rhine-submit"
                :disabled="submitDisabled"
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

          <p class="auth-foot">支持输入房间码、房间口令或邀请链接加入；输入 <code>rmk_...</code> 管理密钥直跳管理台</p>
        </div>
      </div>
    </div>

    <footer class="auth-footer">
      <div class="auth-footer-l">
        <span class="footer-bar"></span>
        <span>BLACKBOARD · ISOLATED WORKSPACES</span>
      </div>
      <div class="auth-footer-r">
        <RouterLink to="/connect" class="footer-action" style="text-decoration:none;">■ {{ sourceBadgeText }}</RouterLink>
        <span class="footer-sep"></span>
        <RouterLink to="/home" class="footer-action" style="text-decoration:none;">■ HOME</RouterLink>
        <span class="footer-sep"></span>
        <RouterLink to="/demo" class="footer-action" style="text-decoration:none;">■ DEMO</RouterLink>
        <span class="footer-sep"></span>
        <RouterLink to="/admin?mode=create" class="footer-action" style="text-decoration:none;">■ NEW ROOM</RouterLink>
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
