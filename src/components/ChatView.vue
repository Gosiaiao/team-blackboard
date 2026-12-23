<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { getDmChannel } from '../composables/useBoardStore.js';
import { showToast } from '../composables/useToast.js';
import {
  getInitial,
  formatTime,
  formatMentionsHtml,
  isTouchOrMobile,
  isCoarsePointer
} from '../utils/format.js';

const props = defineProps({
  store: { type: Object, required: true }
});

const chatInputEl = ref(null);
const messagesBoxEl = ref(null);
const draft = ref('');
const mobile = isTouchOrMobile();
const mentions = ['@策划', '@程序', '@美术', '@文案', '@全体'];

const onlineCount = computed(() => Object.keys(props.store.state.onlineMembers || {}).length);
const groupUnread = computed(() => Number(props.store.state.chatUnread?.byChannel?.group || 0));

const otherMembers = computed(() => {
  return props.store.state.members.filter((m) => m.id !== props.store.state.user?.id);
});

const peerId = computed(() => {
  const ch = props.store.state.activeChatChannel;
  if (!props.store.state.user || !ch || ch === 'group') return null;
  const parts = ch.split(':');
  if (parts.length !== 3 || parts[0] !== 'dm') return null;
  return parts[1] === props.store.state.user.id ? parts[2] : parts[1];
});

const peerMember = computed(() => (peerId.value ? props.store.getMember(peerId.value) : null));
const peerRole = computed(() => props.store.getRole(peerMember.value?.role || 'planner'));
const peerOnline = computed(() => Boolean(peerId.value && props.store.state.onlineMembers[peerId.value]));

const messages = computed(() => {
  return props.store.state.chatMessagesByChannel[props.store.state.activeChatChannel] || [];
});

function formatMemberLabel(m) {
  if (!m) return '';
  const roleLabel = props.store.getRole(m.role).label;
  return m.name === roleLabel ? m.name : `${m.name} · ${roleLabel}`;
}

function channelUnread(ch) {
  return Number(props.store.state.chatUnread?.byChannel?.[ch] || 0);
}

function scrollToBottom(force = false) {
  nextTick(() => {
    const box = messagesBoxEl.value;
    if (!box) return;
    if (force || box.scrollHeight - box.scrollTop - box.clientHeight < 100) {
      box.scrollTop = box.scrollHeight;
    }
  });
}

async function selectChannel(ch) {
  if (ch === props.store.state.activeChatChannel && props.store.state.chatMessagesByChannel[ch]) {
    if (!mobile) chatInputEl.value?.focus();
    return;
  }
  props.store.state.activeChatChannel = ch;
  try {
    await props.store.loadChatChannel(ch);
    scrollToBottom(true);
    if (!mobile) setTimeout(() => chatInputEl.value?.focus(), 20);
  } catch (err) {
    showToast(err.message);
  }
}

function insertMention(token) {
  const input = chatInputEl.value;
  const text = `${token} `;
  if (!input) {
    draft.value += text;
    return;
  }
  const start = input.selectionStart ?? draft.value.length;
  const end = input.selectionEnd ?? draft.value.length;
  draft.value = draft.value.slice(0, start) + text + draft.value.slice(end);
  nextTick(() => {
    input.focus();
    input.selectionStart = input.selectionEnd = start + text.length;
  });
}

function autoResize() {
  if (!mobile || !chatInputEl.value) return;
  chatInputEl.value.style.height = 'auto';
  chatInputEl.value.style.height = `${Math.min(chatInputEl.value.scrollHeight, 120)}px`;
}

async function submitMessage() {
  const content = draft.value.trim();
  const imgUrl = props.store.state.pendingChatImageUrl;
  if (!content && !imgUrl) return;
  try {
    await props.store.sendChatMessage(props.store.state.activeChatChannel, content, imgUrl);
    draft.value = '';
    if (chatInputEl.value) chatInputEl.value.style.height = '';
    props.store.state.pendingChatImageUrl = null;
    scrollToBottom(true);
  } catch (err) {
    showToast(err.message);
  }
}

function handleKeydown(e) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isCoarsePointer()) {
    e.preventDefault();
    submitMessage();
  }
}

async function handleImagePick(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const uploaded = await props.store.uploadFile(file, null);
    props.store.state.pendingChatImageUrl = uploaded.url;
    if (!mobile) chatInputEl.value?.focus();
  } catch (err) {
    showToast(err.message);
  }
}

function onViewportResize() {
  if (document.activeElement === chatInputEl.value) {
    scrollToBottom(true);
  }
}

watch(
  () => messages.value.length,
  () => scrollToBottom(false)
);

onMounted(() => {
  props.store.loadChatChannel(props.store.state.activeChatChannel).then(() => scrollToBottom(true)).catch(() => {});
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', onViewportResize);
  }
});

onBeforeUnmount(() => {
  if (window.visualViewport) {
    window.visualViewport.removeEventListener('resize', onViewportResize);
  }
});
</script>

<template>
  <main id="page-chat" class="page-chat">
    <div class="chat-shell">
      <aside class="chat-sidebar">
        <div class="chat-side-head">
          <i class="sq"></i>
          <span>COMMS // 通讯频道</span>
        </div>
        <div class="chat-side-group">
          <div class="chat-side-label">GROUP · 群聊</div>
          <div id="chat-group-list" class="chat-channel-list">
            <button
              type="button"
              class="chat-channel-btn"
              :class="{ active: props.store.state.activeChatChannel === 'group' }"
              data-channel="group"
              @click="selectChannel('group')"
            >
              <span class="chat-channel-left">
                <span class="group-avatar"><svg class="i"><use href="#i-users" /></svg></span>
                <span class="chat-channel-name">全队大群</span>
              </span>
              <span v-if="groupUnread > 0" class="badge">{{ groupUnread > 99 ? '99+' : groupUnread }}</span>
              <span v-else class="muted-text">{{ onlineCount }}在线</span>
            </button>
          </div>
        </div>
        <div class="chat-side-group">
          <div class="chat-side-label">DIRECT · 私聊</div>
          <div id="chat-dm-list" class="chat-channel-list">
            <button
              v-for="m in otherMembers"
              :key="m.id"
              type="button"
              class="chat-channel-btn"
              :class="{ active: props.store.state.activeChatChannel === getDmChannel(props.store.state.user.id, m.id) }"
              :data-channel="getDmChannel(props.store.state.user.id, m.id)"
              @click="selectChannel(getDmChannel(props.store.state.user.id, m.id))"
            >
              <span class="chat-channel-left">
                <span
                  class="op-avatar op-avatar-sm"
                  :class="{ 'is-online': Boolean(props.store.state.onlineMembers[m.id]) }"
                  :style="{ '--role-color': props.store.getRole(m.role).color }"
                >
                  {{ getInitial(m.name) }}
                </span>
                <span class="chat-channel-name">{{ formatMemberLabel(m) }}</span>
              </span>
              <span v-if="channelUnread(getDmChannel(props.store.state.user.id, m.id)) > 0" class="badge">
                {{ channelUnread(getDmChannel(props.store.state.user.id, m.id)) > 99 ? '99+' : channelUnread(getDmChannel(props.store.state.user.id, m.id)) }}
              </span>
            </button>
          </div>
        </div>
      </aside>

      <section class="chat-pane">
        <div class="chat-head">
          <div id="chat-head-title" class="chat-head-title">
            <template v-if="peerId">
              <span
                class="op-avatar op-avatar-sm"
                :class="{ 'is-online': peerOnline }"
                :style="{ '--role-color': peerRole.color }"
              >
                {{ getInitial(peerMember?.name || peerId) }}
              </span>
              <span>与 {{ peerMember ? formatMemberLabel(peerMember) : peerId }} 私聊</span>
            </template>
            <template v-else>
              <span class="group-avatar"><svg class="i"><use href="#i-users" /></svg></span>
              <span>全队大群</span>
            </template>
          </div>
          <div id="chat-head-sub" class="mono-sub">
            <template v-if="peerId">{{ peerOnline ? '对方在线 · ' : '' }}仅你与对方可见</template>
            <template v-else>全队 {{ props.store.state.members.length }} 人可见</template>
          </div>
        </div>

        <div id="chat-messages" ref="messagesBoxEl" class="chat-messages">
          <div v-if="!messages.length" class="chat-empty">
            {{ props.store.state.activeChatChannel === 'group' ? '全队大群暂无消息，发一句打个招呼吧' : '暂无私聊记录，只有你和对方能看到这里的消息' }}
          </div>
          <div
            v-for="m in messages"
            :key="m.id"
            class="chat-row"
            :class="{ 'is-mine': props.store.state.user?.id === m.sender_id }"
            :style="{ '--author-color': props.store.getRole(m.sender_role).color }"
          >
            <span class="op-avatar op-avatar-sm" :style="{ '--role-color': props.store.getRole(m.sender_role).color }">
              {{ getInitial(m.sender_name) }}
            </span>
            <div class="chat-bubble-wrap">
              <div class="chat-msg-head">
                <span class="chat-msg-author">{{ m.sender_name }}</span>
                <span class="chat-msg-time">{{ formatTime(m.created_at) }}</span>
              </div>
              <div class="chat-msg" :class="{ 'is-mine': props.store.state.user?.id === m.sender_id }">
                <div
                  v-if="m.content"
                  class="chat-msg-body"
                  v-html="formatMentionsHtml(m.content, props.store.state.members)"
                ></div>
                <img
                  v-if="m.image_url"
                  class="comment-img"
                  :src="m.image_url"
                  alt="聊天图片"
                  @click="props.store.openLightbox(m.image_url, m.sender_name)"
                />
              </div>
            </div>
          </div>
        </div>

        <form id="chat-form" class="chat-composer" @submit.prevent="submitMessage">
          <div v-if="!peerId" id="chat-mention-bar" class="mention-bar">
            <button
              v-for="tk in mentions"
              :key="tk"
              type="button"
              class="mention-chip chat-mention-chip"
              @click="insertMention(tk)"
            >
              {{ tk }}
            </button>
          </div>
          <div class="composer-box">
            <div v-if="props.store.state.pendingChatImageUrl" id="chat-paste-preview" class="comment-paste-preview">
              <img id="chat-paste-img" :src="props.store.state.pendingChatImageUrl" alt="待发送图片" />
              <button
                id="btn-clear-chat-img"
                type="button"
                class="btn-secondary btn-sm"
                @click="props.store.state.pendingChatImageUrl = null"
              >
                移除
              </button>
            </div>
            <textarea
              id="chat-input"
              ref="chatInputEl"
              v-model="draft"
              :rows="mobile ? 1 : 2"
              :placeholder="mobile ? '输入消息，支持点击下方发图片' : '输入消息，Enter 发送，Shift+Enter 换行，支持 Ctrl+V 贴图'"
              @input="autoResize"
              @keydown="handleKeydown"
            ></textarea>
            <div class="row-between composer-tools">
              <label class="btn-ghost btn-sm" title="发送图片">
                <svg class="i"><use href="#i-image" /></svg>
                发图片
                <input
                  id="chat-img-input"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  hidden
                  @change="handleImagePick"
                />
              </label>
              <button type="submit" class="btn-primary btn-sm">
                <span>发送</span>
                <svg class="i-arrow-sm" viewBox="0 0 16 12" aria-hidden="true">
                  <rect y="5" width="14" height="2" />
                  <rect x="9" y="1" width="7" height="2" transform="rotate(45 9 2)" />
                  <rect x="9" y="9" width="7" height="2" transform="rotate(-45 9 10)" />
                </svg>
              </button>
            </div>
          </div>
        </form>
      </section>
    </div>
  </main>
</template>
