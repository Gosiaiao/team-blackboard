<script setup>
import { ref, watch, nextTick } from 'vue';
import { showToast } from '../composables/useToast.js';
import { isTouchOrMobile } from '../utils/format.js';

const props = defineProps({
  store: { type: Object, required: true }
});

const titleEl = ref(null);
const title = ref('');
const assignee = ref('');
const priority = ref('normal');
const desc = ref('');
const isBlocked = ref(false);
const blockerNote = ref('');
const submitting = ref(false);

function resetForm() {
  title.value = '';
  priority.value = 'normal';
  desc.value = '';
  isBlocked.value = false;
  blockerNote.value = '';
  const otherRole = props.store.state.meta.roles.find((r) => r.id !== props.store.state.user?.role)?.id || 'coder';
  assignee.value = `pool:${otherRole}`;
}

watch(
  () => props.store.state.isCreateModalOpen,
  (open) => {
    if (open) {
      resetForm();
      if (!isTouchOrMobile()) {
        nextTick(() => setTimeout(() => titleEl.value?.focus(), 30));
      }
    }
  }
);

function parseTarget(val) {
  if (String(val || '').startsWith('member:')) {
    return { memberId: val.slice('member:'.length), role: null };
  }
  if (String(val || '').startsWith('pool:')) {
    return { memberId: null, role: val.slice('pool:'.length) };
  }
  return { memberId: null, role: props.store.state.user?.role || 'planner' };
}

function formatMemberOpt(m) {
  const roleLabel = props.store.getRole(m.role).label;
  return m.name === roleLabel ? m.name : `${m.name}（${roleLabel}）`;
}

function close() {
  props.store.state.isCreateModalOpen = false;
}

async function handleSubmit() {
  if (!title.value.trim()) return;
  const target = parseTarget(assignee.value);
  submitting.value = true;
  try {
    await props.store.createCard({
      title: title.value.trim(),
      description: desc.value.trim(),
      assignee_role: target.role,
      assignee_member_id: target.memberId,
      priority: priority.value,
      is_blocked: isBlocked.value,
      blocker_note: blockerNote.value.trim()
    });
    close();
    const msg = target.memberId
      ? target.memberId === props.store.state.user?.id
        ? '已创建并进入进行中'
        : `已派发给 ${props.store.getMember(target.memberId)?.name || ''}（待接取）`
      : `已派发给 ${props.store.getRole(target.role).label}组（待认领）`;
    showToast(msg);
  } catch (err) {
    showToast(err.message);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div v-if="props.store.state.isCreateModalOpen" id="create-modal" class="modal-backdrop" @click.self="close">
    <div class="modal-card">
      <div class="modal-head">
        <div class="modal-head-title">
          <span class="solid-tag">NEW REQUEST</span>
          <h2>提一个需求 / 问题</h2>
        </div>
        <button type="button" class="btn-icon" aria-label="关闭" @click="close">
          <svg class="i"><use href="#i-x" /></svg>
        </button>
      </div>
      <form id="create-card-form" class="modal-body" @submit.prevent="handleSubmit">
        <div class="field">
          <label for="new-title">要解决什么问题 // SUBJECT</label>
          <input
            id="new-title"
            ref="titleEl"
            v-model="title"
            class="input-lg"
            type="text"
            required
            maxlength="120"
            placeholder="一句话说明白需要做什么或确认什么"
          />
        </div>

        <div class="field-row-2">
          <div class="field">
            <label for="new-assignee">交给谁解决 // ASSIGNEE</label>
            <select id="new-assignee" v-model="assignee">
              <optgroup label="派给职能组（组内先接先得）">
                <option v-for="r in props.store.state.meta.roles" :key="`pool:${r.id}`" :value="`pool:${r.id}`">
                  {{ r.label }}组（待认领）
                </option>
              </optgroup>
              <optgroup label="指派给具体成员">
                <option v-for="m in props.store.state.members" :key="`member:${m.id}`" :value="`member:${m.id}`">
                  {{ formatMemberOpt(m) }}
                </option>
              </optgroup>
            </select>
          </div>
          <div class="field">
            <label for="new-priority">优先级 // PRIORITY</label>
            <select id="new-priority" v-model="priority">
              <option value="normal">常规</option>
              <option value="high">重要</option>
              <option value="urgent">紧急</option>
            </select>
          </div>
        </div>

        <div class="field">
          <label for="new-desc">补充说明（可选，可 @策划 @程序 @美术 @文案）</label>
          <textarea id="new-desc" v-model="desc" rows="4" placeholder="尺寸、数值、文案要求或上下文..."></textarea>
        </div>

        <div class="field blocker-field">
          <label class="checkbox-row">
            <input id="new-blocked" v-model="isBlocked" type="checkbox" />
            <span>这是一个卡点（阻塞了后续开发）</span>
          </label>
          <input
            v-if="isBlocked"
            id="new-blocker-note"
            v-model="blockerNote"
            type="text"
            maxlength="200"
            placeholder="说明卡在哪里..."
          />
        </div>

        <div class="modal-actions">
          <button type="button" class="btn-secondary" @click="close">取消</button>
          <button type="submit" class="btn-primary" :disabled="submitting">
            <span>发给对方</span>
            <svg class="i-arrow-sm" viewBox="0 0 16 12" aria-hidden="true">
              <rect y="5" width="14" height="2" />
              <rect x="9" y="1" width="7" height="2" transform="rotate(45 9 2)" />
              <rect x="9" y="9" width="7" height="2" transform="rotate(-45 9 10)" />
            </svg>
          </button>
        </div>
      </form>
    </div>
  </div>
</template>
