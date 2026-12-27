<script setup>
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { useTheme } from '../composables/useTheme.js';
import { useDataSource } from '../composables/useDataSource.js';
import { isActionableByMe } from '../utils/format.js';

const props = defineProps({
  store: { type: Object, required: true },
  activePage: { type: String, required: true },
  demoMode: { type: Boolean, default: false }
});

const { toggleTheme } = useTheme();
const { isOrigin, sourceBadgeText } = useDataSource();

const basePrefix = computed(() => (props.demoMode ? '/demo' : ''));
const roomCode = computed(() => {
  return props.store.state.room?.name ? `ROOM // ${props.store.state.room.name}` : 'BLACKBOARD // OS';
});

const myOpenCount = computed(() => {
  if (!props.store.state.user) return 0;
  return props.store.state.cards.filter((c) => isActionableByMe(c, props.store.state.user)).length;
});

const meRole = computed(() => {
  return props.store.getRole(props.store.state.user?.role || 'planner');
});

const unreadCount = computed(() => props.store.state.notifications?.unread_count || 0);
const unreadLabel = computed(() => (unreadCount.value > 99 ? '99+' : String(unreadCount.value)));

const chatUnreadCount = computed(() => props.store.state.chatUnread?.total || 0);
const chatUnreadLabel = computed(() => (chatUnreadCount.value > 99 ? '99+' : String(chatUnreadCount.value)));

function handleIdentityClick() {
  if (props.demoMode) return;
  props.store.logout(true);
}
</script>

<template>
  <header class="topbar">
    <div class="topbar-group topbar-left">
      <div class="brand">
        <span class="brand-box" aria-hidden="true">
          <span class="brand-box-pip"></span>
        </span>
        <div class="brand-stack">
          <span class="brand-name">需求黑板</span>
          <span id="header-room-code" class="brand-code">{{ roomCode }}</span>
          <RouterLink
            v-if="!demoMode && !isOrigin"
            to="/connect"
            class="source-mini-badge"
            title="点击切换数据源"
          >
            {{ sourceBadgeText }}
          </RouterLink>
        </div>
      </div>
      <nav class="nav-tabs" role="tablist">
        <RouterLink
          id="tab-mine"
          :to="`${basePrefix}/mine`"
          class="nav-tab"
          :class="{ active: activePage === 'mine' }"
          style="text-decoration:none;"
        >
          <span class="nav-idx">01</span>
          <span>需要我处理</span>
          <span id="mine-count" class="tab-count">{{ String(myOpenCount).padStart(2, '0') }}</span>
        </RouterLink>
        <RouterLink
          id="tab-team"
          :to="`${basePrefix}/team`"
          class="nav-tab"
          :class="{ active: activePage === 'team' }"
          style="text-decoration:none;"
        >
          <span class="nav-idx">02</span>
          <span>全队进度</span>
        </RouterLink>
        <RouterLink
          id="tab-chat"
          :to="`${basePrefix}/chat`"
          class="nav-tab"
          :class="{ active: activePage === 'chat' }"
          style="text-decoration:none;"
        >
          <span class="nav-idx">03</span>
          <span>团队对话</span>
          <span v-if="chatUnreadCount > 0" id="chat-unread-badge" class="badge">{{ chatUnreadLabel }}</span>
        </RouterLink>
      </nav>
    </div>

    <div class="topbar-group topbar-right">
      <button id="btn-new-card" type="button" class="btn-primary" @click="props.store.state.isCreateModalOpen = true">
        <svg class="i"><use href="#i-plus" /></svg>
        <span class="btn-label">提需求</span>
      </button>
      <button
        id="btn-mail-settings"
        type="button"
        class="btn-square-icon mail-topbar-btn"
        :title="props.store.state.myMailEnabled ? '离线邮箱提醒（已开启）' : '离线邮箱提醒设置'"
        aria-label="离线邮箱提醒"
        @click="props.store.openMailModal()"
      >
        <svg class="i"><use href="#i-mail" /></svg>
        <span v-if="props.store.state.myMailEnabled" class="mail-active-dot" aria-hidden="true"></span>
      </button>
      <button
        id="btn-activity"
        type="button"
        class="btn-square-icon"
        title="通知与动态"
        aria-label="通知"
        @click="props.store.openActivityDrawer()"
      >
        <svg class="i"><use href="#i-bell" /></svg>
        <span v-if="unreadCount > 0" id="unread-badge" class="badge badge-float">{{ unreadLabel }}</span>
      </button>
      <button
        type="button"
        class="btn-square-icon js-theme-toggle"
        title="切换白昼档案 / 警戒暗色模式"
        aria-label="切换配色模式"
        @click="toggleTheme"
      >
        <svg class="i"><use href="#i-contrast" /></svg>
      </button>
      <button
        id="btn-identity"
        type="button"
        class="identity-btn"
        :title="demoMode ? '演示模式请在上方切换视角' : '点击切换成员或退出'"
        @click="handleIdentityClick"
      >
        <span id="me-dot" class="op-code-badge" :style="{ '--role-color': meRole.color }">{{ meRole.code }}</span>
        <span id="me-name" class="identity-name">{{ props.store.state.user?.name || '' }}</span>
        <svg v-if="!demoMode" class="i i-muted"><use href="#i-switch" /></svg>
      </button>
    </div>
  </header>
</template>
