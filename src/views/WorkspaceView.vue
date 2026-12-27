<script setup>
import { computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter, RouterLink } from 'vue-router';
import { useBoardStore } from '../composables/useBoardStore.js';
import { showToast } from '../composables/useToast.js';
import { canWorkOnCard } from '../utils/format.js';
import AuthGate from '../components/AuthGate.vue';
import TopBar from '../components/TopBar.vue';
import MineView from '../components/MineView.vue';
import TeamView from '../components/TeamView.vue';
import ChatView from '../components/ChatView.vue';
import CreateCardModal from '../components/CreateCardModal.vue';
import MailSettingsModal from '../components/MailSettingsModal.vue';
import CardDetailDrawer from '../components/CardDetailDrawer.vue';
import ActivityDrawer from '../components/ActivityDrawer.vue';
import LightboxModal from '../components/LightboxModal.vue';

const props = defineProps({
  demoMode: { type: Boolean, default: false },
  page: { type: String, default: 'mine' }
});

const route = useRoute();
const router = useRouter();

const store = computed(() => useBoardStore(props.demoMode));
const showAuthGate = computed(() => !props.demoMode && !store.value.state.user);

const activeDemoRole = computed(() => store.value.state.user?.role || 'coder');
const demoRoles = computed(() => store.value.state.meta?.roles || []);

function bindStoreHooks(s) {
  s.setCurrentPageGetter(() => props.page);
  s.setChatNavigator(() => {
    const target = props.demoMode ? '/demo/chat' : '/chat';
    if (route.path !== target) {
      router.push(target);
    }
  });
}

watch(
  () => [props.demoMode, route.params.roomId, route.query.room],
  async ([isDemo, roomParam, roomQuery]) => {
    const s = useBoardStore(isDemo);
    bindStoreHooks(s);
    const urlRoom =
      typeof roomParam === 'string' && roomParam
        ? roomParam
        : typeof roomQuery === 'string'
          ? roomQuery
          : '';
    await s.init(urlRoom);
  },
  { immediate: true }
);

function handleKeydown(e) {
  if (e.key !== 'Escape') return;
  const s = store.value;
  if (s.state.lightbox.open) return s.closeLightbox();
  if (s.state.isCreateModalOpen) {
    s.state.isCreateModalOpen = false;
    return;
  }
  if (s.state.isMailModalOpen) {
    s.closeMailModal();
    return;
  }
  if (s.state.activeCard) return s.closeDetailDrawer();
  if (s.state.isActivityDrawerOpen) return s.closeActivityDrawer();
}

async function handlePaste(e) {
  const s = store.value;
  if (!s.state.user) return;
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

  if (!s.state.activeCard && props.page === 'chat') {
    e.preventDefault();
    try {
      const uploaded = await s.uploadFile(imgFiles[0], null);
      s.state.pendingChatImageUrl = uploaded.url;
    } catch (err) {
      showToast(err.message);
    }
    return;
  }

  if (!s.state.activeCard) return;
  e.preventDefault();

  if (document.activeElement?.id === 'comment-input') {
    try {
      const uploaded = await s.uploadFile(imgFiles[0], null);
      s.state.pendingCommentImageUrl = uploaded.url;
    } catch (err) {
      showToast(err.message);
    }
  } else if (canWorkOnCard(s.state.activeCard, s.state.user)) {
    for (const f of imgFiles) {
      try {
        showToast(`正在上传 ${f.name || '截图'}...`);
        await s.uploadFile(f, s.state.activeCard.id);
        showToast(`已上传 ${f.name || '截图'}`);
      } catch (err) {
        showToast(err.message);
      }
    }
  } else {
    showToast('当前不能上传任务附件，请点击下方讨论框粘贴图片');
  }
}

onMounted(() => {
  document.addEventListener('keydown', handleKeydown);
  document.addEventListener('paste', handlePaste);
});

onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleKeydown);
  document.removeEventListener('paste', handlePaste);
});
</script>

<template>
  <AuthGate v-if="showAuthGate" :store="store" />

  <div v-else-if="store.state.user" id="app-shell" class="app-shell">
    <div v-if="demoMode" class="demo-banner" role="region" aria-label="演示沙盒控制条">
      <div class="demo-banner-l">
        <span class="demo-banner-tag">■ SANDBOX MODE</span>
        <span>纯前端隔离演示（零后端写入）</span>
        <button
          v-for="r in demoRoles"
          :key="r.id"
          type="button"
          class="demo-role-btn"
          :class="{ active: activeDemoRole === r.id }"
          @click="store.switchDemoRole(r.id)"
        >
          {{ r.label }}
        </button>
      </div>
      <div class="demo-banner-r">
        <button type="button" class="demo-role-btn" @click="store.resetDemo()">重置沙盒</button>
        <RouterLink to="/home" class="demo-role-btn" style="text-decoration:none;">项目首页</RouterLink>
        <RouterLink to="/" class="demo-role-btn" style="text-decoration:none;">真实工作台</RouterLink>
      </div>
    </div>

    <TopBar :store="store" :active-page="page" :demo-mode="demoMode" />

    <MineView v-if="page === 'mine'" :store="store" />
    <TeamView v-else-if="page === 'team'" :store="store" />
    <ChatView v-else :store="store" />

    <CreateCardModal :store="store" />
    <MailSettingsModal :store="store" />
    <CardDetailDrawer :store="store" />
    <ActivityDrawer :store="store" />
    <LightboxModal :store="store" />
  </div>
</template>
