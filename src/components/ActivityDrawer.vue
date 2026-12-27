<script setup>
import { computed } from 'vue';
import { showToast } from '../composables/useToast.js';
import { getInitial, formatTime, formatMentionsHtml } from '../utils/format.js';

const props = defineProps({
  store: { type: Object, required: true }
});

const items = computed(() => {
  const user = props.store.state.user;
  if (!user) return [];
  if (props.store.state.activityTab === 'mentions') {
    return props.store.state.activities.filter(
      (a) => a.actor_id !== user.id && Array.isArray(a.target_member_ids) && a.target_member_ids.includes(user.id)
    );
  }
  return props.store.state.activities;
});

function isUnread(a) {
  const user = props.store.state.user;
  if (!user) return false;
  return (
    a.id > props.store.state.activityHighlightBeforeId &&
    a.actor_id !== user.id &&
    Array.isArray(a.target_member_ids) &&
    a.target_member_ids.includes(user.id)
  );
}

async function handleOpenCard(a) {
  if (!a.card_id) return;
  props.store.closeActivityDrawer();
  try {
    await props.store.openCardDetail(a.card_id);
  } catch (err) {
    showToast(err.message);
  }
}
</script>

<template>
  <div
    v-if="props.store.state.isActivityDrawerOpen"
    id="activity-backdrop"
    class="drawer-backdrop"
    @click.self="props.store.closeActivityDrawer()"
  >
    <aside class="activity-drawer" aria-label="通知与动态">
      <div class="drawer-head">
        <div class="drawer-head-left">
          <span class="solid-tag">DISPATCH</span>
          <h2>通知</h2>
        </div>
        <div class="drawer-head-right" style="display:flex;align-items:center;gap:6px;">
          <button
            type="button"
            class="btn-secondary btn-sm"
            @click="props.store.openMailModal()"
          >
            邮箱提醒
          </button>
          <button
            id="btn-close-activity"
            type="button"
            class="btn-icon"
            aria-label="关闭"
            @click="props.store.closeActivityDrawer()"
          >
            <svg class="i"><use href="#i-x" /></svg>
          </button>
        </div>
      </div>
      <div class="activity-tabs">
        <button
          type="button"
          class="activity-tab"
          :class="{ active: props.store.state.activityTab === 'mentions' }"
          @click="props.store.state.activityTab = 'mentions'"
        >
          与我相关
        </button>
        <button
          type="button"
          class="activity-tab"
          :class="{ active: props.store.state.activityTab === 'all' }"
          @click="props.store.state.activityTab = 'all'"
        >
          全部动态
        </button>
      </div>
      <div id="activity-list" class="activity-list">
        <div v-if="!items.length" class="activity-empty">暂无相关动态</div>
        <div
          v-for="a in items"
          :key="a.id"
          class="activity-item"
          :class="{ unread: isUnread(a) }"
          @click="handleOpenCard(a)"
        >
          <span
            class="op-avatar op-avatar-sm"
            :style="{ '--role-color': props.store.getRole(a.actor_role).color }"
          >
            {{ getInitial(a.actor_name || props.store.getRole(a.actor_role).label) }}
          </span>
          <div class="activity-body">
            <div class="activity-summary" v-html="formatMentionsHtml(a.summary, props.store.state.members)"></div>
            <div class="activity-time">{{ formatTime(a.created_at) }}</div>
          </div>
        </div>
      </div>
    </aside>
  </div>
</template>
