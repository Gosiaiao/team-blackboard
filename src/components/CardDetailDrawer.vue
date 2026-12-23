<script setup>
import { ref, computed, watch, nextTick } from 'vue';
import { showToast } from '../composables/useToast.js';
import {
  ACTION_LABELS,
  padId,
  getInitial,
  getStatusLabel,
  getPriorityLabel,
  formatTime,
  formatBytes,
  getFileExtTag,
  formatMentionsHtml,
  canWorkOnCard,
  canEditSpec,
  canAcceptCard,
  canReviewCard,
  canReopenCard,
  canDeleteOrWithdraw,
  isTouchOrMobile
} from '../utils/format.js';

const props = defineProps({
  store: { type: Object, required: true }
});

const mobile = isTouchOrMobile();
const mentions = ['@策划', '@程序', '@美术', '@文案', '@全体'];

const commentsListEl = ref(null);
const commentInputEl = ref(null);
const logTab = ref('comments'); // 'comments' | 'history'
const dropActive = ref(false);

const deliverNote = ref('');
const reviewNote = ref('');
const handoffTarget = ref('');
const handoffNote = ref('');
const commentDraft = ref('');

const editTitle = ref('');
const editPriority = ref('normal');
const editDesc = ref('');
const editBlocked = ref(false);
const editBlockerNote = ref('');

const assigneeBlocked = ref(false);
const assigneeBlockerNote = ref('');

const card = computed(() => props.store.state.activeCard);
const user = computed(() => props.store.state.user);

const working = computed(() => canWorkOnCard(card.value, user.value));
const editableSpec = computed(() => canEditSpec(card.value, user.value));
const acceptable = computed(() => canAcceptCard(card.value, user.value));
const reviewable = computed(() => canReviewCard(card.value, user.value));
const reopenable = computed(() => canReopenCard(card.value, user.value));
const deletable = computed(() => canDeleteOrWithdraw(card.value, user.value));
const isSelfTask = computed(() => Boolean(card.value && card.value.creator_id === card.value.assignee_id));

const assigneeRole = computed(() => props.store.getRole(card.value?.assignee_role || 'planner'));
const assigneeLabel = computed(() => card.value?.assignee_name || `${assigneeRole.value.label}组（待认领）`);

const statusChip = computed(() => {
  if (working.value) return { text: '进行中', accent: true };
  if (acceptable.value) return { text: card.value?.assignee_id ? '待接取' : '待认领', accent: true };
  if (reviewable.value) return { text: '待你验收', accent: true };
  if (card.value?.status === 'review' && card.value?.assignee_id === user.value?.id) {
    return { text: `等 ${card.value.creator_name} 验收`, accent: true };
  }
  return { text: '只读', accent: false };
});

const attachments = computed(() => card.value?.attachments || []);
const imageAtts = computed(() =>
  attachments.value.filter((a) => a.is_image || /^image\/(png|jpeg|webp|gif)$/.test(a.mime_type || ''))
);
const videoAtts = computed(() =>
  attachments.value.filter((a) => a.is_video || /^video\/(mp4|webm)$/.test(a.mime_type || ''))
);
const audioAtts = computed(() =>
  attachments.value.filter((a) => a.is_audio || /^audio\/(mpeg|wav|ogg)$/.test(a.mime_type || ''))
);
const fileAtts = computed(() =>
  attachments.value.filter(
    (a) => !imageAtts.value.includes(a) && !videoAtts.value.includes(a) && !audioAtts.value.includes(a)
  )
);

const comments = computed(() => card.value?.comments || []);
const historyItems = computed(() => card.value?.history || []);

function syncFormFromCard(c, force = false) {
  if (!c) return;
  const activeId = document.activeElement?.id || '';
  const editing = ['detail-title', 'detail-desc', 'detail-blocker-note', 'assignee-blocker-note'].includes(activeId);
  if (force || !editing) {
    editTitle.value = c.title || '';
    editPriority.value = c.priority || 'normal';
    editDesc.value = c.description || '';
    editBlocked.value = Boolean(c.is_blocked);
    editBlockerNote.value = c.blocker_note || '';
    assigneeBlocked.value = Boolean(c.is_blocked);
    assigneeBlockerNote.value = c.blocker_note || '';
  }
  if (force && canWorkOnCard(c, user.value)) {
    const other = props.store.state.members.find((m) => m.id !== user.value?.id);
    handoffTarget.value = other ? `member:${other.id}` : `pool:${assigneeRole.value.id}`;
  }
}

watch(
  () => card.value?.id,
  (nextId) => {
    if (!nextId) return;
    logTab.value = 'comments';
    deliverNote.value = '';
    reviewNote.value = '';
    handoffNote.value = '';
    commentDraft.value = '';
    syncFormFromCard(card.value, true);
    nextTick(() => {
      if (commentsListEl.value) commentsListEl.value.scrollTop = commentsListEl.value.scrollHeight;
    });
  },
  { immediate: true }
);

watch(
  () => card.value,
  (nextCard) => {
    if (nextCard) syncFormFromCard(nextCard, false);
  }
);

watch(
  () => comments.value.length,
  () => {
    if (logTab.value !== 'comments') return;
    nextTick(() => {
      if (commentsListEl.value) commentsListEl.value.scrollTop = commentsListEl.value.scrollHeight;
    });
  }
);

function parseTarget(val) {
  if (String(val || '').startsWith('member:')) {
    return { memberId: val.slice('member:'.length), role: null };
  }
  if (String(val || '').startsWith('pool:')) {
    return { memberId: null, role: val.slice('pool:'.length) };
  }
  return { memberId: null, role: user.value?.role || 'planner' };
}

function formatMemberOpt(m) {
  const roleLabel = props.store.getRole(m.role).label;
  return m.name === roleLabel ? m.name : `${m.name}（${roleLabel}）`;
}

function actionMeta(action) {
  return ACTION_LABELS[action] || { label: action || '更新', tone: '' };
}

async function handleAccept() {
  if (!card.value) return;
  try {
    await props.store.acceptCard(card.value.id);
  } catch (err) {
    showToast(err.message);
  }
}

async function handleDeliver() {
  if (!card.value) return;
  try {
    await props.store.deliverCard(card.value.id, deliverNote.value.trim(), isSelfTask.value);
    deliverNote.value = '';
  } catch (err) {
    showToast(err.message);
  }
}

async function handleReview(decision) {
  if (!card.value) return;
  const label = card.value.assignee_name || assigneeRole.value.label;
  try {
    await props.store.reviewCard(card.value.id, decision, reviewNote.value.trim(), label);
    reviewNote.value = '';
  } catch (err) {
    showToast(err.message);
  }
}

async function handleReopen() {
  if (!card.value) return;
  try {
    await props.store.reviewCard(card.value.id, 'reject', '重新打开修改');
  } catch (err) {
    showToast(err.message);
  }
}

async function saveBlocker() {
  if (!card.value) return;
  try {
    await props.store.updateCard(
      card.value.id,
      { is_blocked: assigneeBlocked.value, blocker_note: assigneeBlockerNote.value.trim() },
      '卡点状态已更新'
    );
  } catch (err) {
    showToast(err.message);
  }
}

async function saveDetail() {
  if (!card.value) return;
  try {
    await props.store.updateCard(
      card.value.id,
      {
        title: editTitle.value.trim(),
        priority: editPriority.value,
        description: editDesc.value.trim(),
        is_blocked: editBlocked.value,
        blocker_note: editBlockerNote.value.trim()
      },
      '已保存'
    );
  } catch (err) {
    showToast(err.message);
  }
}

async function handleHandoff() {
  if (!card.value) return;
  const target = parseTarget(handoffTarget.value);
  const label = target.memberId
    ? props.store.getMember(target.memberId)?.name || ''
    : `${props.store.getRole(target.role).label}组`;
  try {
    await props.store.handoffCard(
      card.value.id,
      { to_role: target.role, to_member_id: target.memberId, note: handoffNote.value.trim() },
      label
    );
    handoffNote.value = '';
  } catch (err) {
    showToast(err.message);
  }
}

async function handleDelete() {
  if (!card.value) return;
  const isWithdraw = card.value.status === 'todo' && !isSelfTask.value;
  if (!confirm(`确定${isWithdraw ? '撤回' : '删除'}「${card.value.title}」？`)) return;
  try {
    await props.store.deleteCard(card.value.id);
  } catch (err) {
    showToast(err.message);
  }
}

async function handleFiles(fileList) {
  if (!card.value || !fileList?.length) return;
  for (const file of fileList) {
    try {
      showToast(`正在上传 ${file.name || '文件'}...`);
      await props.store.uploadFile(file, card.value.id);
      showToast(`已上传 ${file.name || '文件'}`);
    } catch (err) {
      showToast(err.message);
    }
  }
}

function onAttachmentInput(e) {
  handleFiles(e.target.files);
  e.target.value = '';
}

function onDropFiles(e) {
  if (!working.value) return;
  e.preventDefault();
  dropActive.value = false;
  handleFiles(e.dataTransfer.files);
}

async function removeAttachment(id) {
  if (!confirm('删除这个附件？')) return;
  try {
    await props.store.deleteAttachment(id);
  } catch (err) {
    showToast(err.message);
  }
}

function insertCommentMention(token) {
  const input = commentInputEl.value;
  const text = `${token} `;
  if (!input) {
    commentDraft.value += text;
    return;
  }
  const start = input.selectionStart ?? commentDraft.value.length;
  const end = input.selectionEnd ?? commentDraft.value.length;
  commentDraft.value = commentDraft.value.slice(0, start) + text + commentDraft.value.slice(end);
  nextTick(() => {
    input.focus();
    input.selectionStart = input.selectionEnd = start + text.length;
  });
}

async function handleCommentImagePick(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const uploaded = await props.store.uploadFile(file, null);
    props.store.state.pendingCommentImageUrl = uploaded.url;
    if (!mobile) commentInputEl.value?.focus();
  } catch (err) {
    showToast(err.message);
  }
}

async function submitComment() {
  if (!card.value) return;
  const content = commentDraft.value.trim();
  const imgUrl = props.store.state.pendingCommentImageUrl;
  if (!content && !imgUrl) return;
  try {
    await props.store.addComment(card.value.id, content, imgUrl);
    commentDraft.value = '';
    props.store.state.pendingCommentImageUrl = null;
  } catch (err) {
    showToast(err.message);
  }
}

function handleCommentKeydown(e) {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    submitComment();
  }
}

function priorityTagCls(p) {
  if (p === 'urgent') return 'tag-danger';
  if (p === 'high') return 'tag-warn';
  return '';
}

function roStatusCls(status) {
  if (status === 'in_progress' || status === 'done') return 'tag-ok tag-dot';
  if (status === 'review') return 'tag-accent tag-dot';
  return 'tag-warn tag-dot';
}
</script>

<template>
  <div v-if="card" id="detail-backdrop" class="drawer-backdrop" @click.self="props.store.closeDetailDrawer()">
    <aside id="detail-drawer" class="detail-drawer" aria-label="问题详情">
      <div class="drawer-head">
        <div class="drawer-head-left">
          <span id="detail-id-tag" class="meta-chip meta-chip-ink">{{ padId(card.id) }}</span>
          <span id="detail-readonly-tag" class="meta-chip" :class="{ 'meta-chip-accent': statusChip.accent }">
            {{ statusChip.text }}
          </span>
          <span id="detail-flow-tag" class="mono-sub">{{ card.creator_name }} 发起 → {{ assigneeLabel }}</span>
        </div>
        <div class="drawer-head-right">
          <button v-if="deletable" id="btn-delete-card" type="button" class="btn-danger-text" @click="handleDelete">
            {{ card.status === 'todo' && !isSelfTask ? '撤回' : '删除' }}
          </button>
          <button id="btn-close-detail" type="button" class="btn-icon" aria-label="关闭" @click="props.store.closeDetailDrawer()">
            <svg class="i"><use href="#i-x" /></svg>
          </button>
        </div>
      </div>

      <div class="drawer-scroll">
        <!-- 流程动作条 1：待接取 -> 确认接取 -->
        <section v-if="acceptable" id="detail-accept-bar" class="action-bar">
          <div id="accept-bar-text" class="action-bar-text">
            {{
              card.assignee_id
                ? `${card.creator_name} 派发给你，确认接取后进入「进行中」`
                : `${card.creator_name} 派发给${assigneeRole.label}组，确认接取后归你负责`
            }}
          </div>
          <button id="btn-accept-card" type="button" class="btn-action-cta" @click="handleAccept">确认接取</button>
        </section>

        <!-- 流程动作条 2：进行中 -> 交付验收 -->
        <section v-if="working" id="detail-deliver-bar" class="action-bar-col">
          <div id="deliver-bar-title" class="action-bar-title">
            {{ isSelfTask ? '完成后标记为已完成' : `完成后交付给 ${card.creator_name} 验收` }}
          </div>
          <div class="action-input-row">
            <input id="deliver-note" v-model="deliverNote" type="text" maxlength="200" placeholder="交付说明（可选，如：稿件已上传附件）" />
            <button id="btn-deliver-card" type="button" class="btn-action-cta" @click="handleDeliver">
              {{ isSelfTask ? '标记完成' : `交付给 ${card.creator_name}` }}
            </button>
          </div>
        </section>

        <!-- 流程动作条 3：待验收 -> 发起者决定 -->
        <section v-if="reviewable" id="detail-review-bar" class="action-bar-col action-bar-review">
          <div id="review-bar-title" class="action-bar-title">
            {{ card.assignee_name || assigneeRole.label }} 已交付此任务，请决定是否完成
          </div>
          <div class="action-input-row">
            <input id="review-note" v-model="reviewNote" type="text" maxlength="200" placeholder="验收备注或退回修改意见（可选）" />
            <button id="btn-reject-card" type="button" class="btn-action-ghost" @click="handleReview('reject')">退回修改</button>
            <button id="btn-approve-card" type="button" class="btn-action-cta" @click="handleReview('approve')">确认完成</button>
          </div>
        </section>

        <!-- 流程动作条 4：已完成 -> 发起者可退回 -->
        <section v-if="reopenable" id="detail-reopen-bar" class="action-bar action-bar-done">
          <div class="action-bar-text"><svg class="i"><use href="#i-check" /></svg>该任务已验收完成</div>
          <button id="btn-reopen-card" type="button" class="btn-action-ghost btn-sm" @click="handleReopen">退回重新修改</button>
        </section>

        <!-- 只读需求展示 -->
        <section v-if="!editableSpec" id="detail-readonly-section" class="detail-block">
          <h3 id="ro-title" class="ro-title">{{ card.title }}</h3>
          <div id="ro-meta" class="ro-meta">
            <span class="tag" :class="roStatusCls(card.status)">{{ card.assignee_id ? getStatusLabel(card.status) : '待认领' }}</span>
            <span class="tag">负责：{{ assigneeLabel }}</span>
            <span class="tag" :class="priorityTagCls(card.priority)">优先级：{{ getPriorityLabel(card.priority) }}</span>
            <span v-if="card.is_blocked" class="tag tag-danger">卡点</span>
          </div>
          <div v-if="card.is_blocked" id="ro-blocker" class="issue-blocker">
            <svg class="i"><use href="#i-alert" /></svg>
            <span>卡点说明：{{ card.blocker_note || '需协助确认' }}</span>
          </div>
          <div
            id="ro-desc"
            class="ro-desc"
            v-html="card.description ? formatMentionsHtml(card.description, props.store.state.members) : '<span class=&quot;muted-text&quot;>暂无详细说明</span>'"
          ></div>
          <div id="ro-updated-at" class="mono-sub">更新于 {{ formatTime(card.updated_at) }}</div>
        </section>

        <!-- 执行人卡点标记 -->
        <section v-if="working && !editableSpec" id="detail-blocker-section" class="detail-block">
          <div class="row-between">
            <label class="checkbox-row">
              <input id="assignee-blocked" v-model="assigneeBlocked" type="checkbox" />
              <span>遇到卡点（需要他人配合或确认）</span>
            </label>
            <button id="btn-save-blocker" type="button" class="btn-secondary btn-sm" @click="saveBlocker">更新卡点</button>
          </div>
          <input
            v-if="assigneeBlocked"
            id="assignee-blocker-note"
            v-model="assigneeBlockerNote"
            type="text"
            maxlength="200"
            placeholder="说明卡在哪里..."
          />
        </section>

        <!-- 自建任务可编辑表单 -->
        <section v-if="editableSpec" id="detail-edit-section" class="detail-block">
          <input id="detail-title" v-model="editTitle" class="detail-title-input" type="text" maxlength="120" />

          <div class="field-row-2">
            <div class="field">
              <label for="detail-priority">优先级 // PRIORITY</label>
              <select id="detail-priority" v-model="editPriority">
                <option value="normal">常规</option>
                <option value="high">重要</option>
                <option value="urgent">紧急</option>
              </select>
            </div>
            <div class="field">
              <label>当前状态 // STATE</label>
              <div class="status-readonly-pill"><i class="lime-sq"></i>进行中</div>
            </div>
          </div>

          <div class="field">
            <label for="detail-desc">需求说明 // SPECIFICATION</label>
            <textarea id="detail-desc" v-model="editDesc" rows="4" placeholder="补充细节..."></textarea>
          </div>

          <div class="field">
            <label class="checkbox-row">
              <input id="detail-blocked" v-model="editBlocked" type="checkbox" />
              <span>标记为卡点</span>
            </label>
            <input
              v-if="editBlocked"
              id="detail-blocker-note"
              v-model="editBlockerNote"
              type="text"
              maxlength="200"
              placeholder="卡点说明..."
            />
          </div>

          <div class="row-between">
            <span id="detail-updated-at" class="mono-sub">更新于 {{ formatTime(card.updated_at) }}</span>
            <button id="btn-save-detail" type="button" class="btn-secondary btn-sm" @click="saveDetail">保存修改</button>
          </div>
        </section>

        <!-- 转派给其他队友 -->
        <section v-if="working" id="detail-handoff-section" class="detail-block">
          <div class="block-title"><span class="solid-tag-sm">HANDOFF</span> 转派给其他队友</div>
          <div class="handoff-row">
            <select id="handoff-to-role" v-model="handoffTarget" aria-label="转派对象">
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
            <input id="handoff-note" v-model="handoffNote" type="text" maxlength="200" placeholder="转派说明（可选）" />
            <button id="btn-handoff" type="button" class="btn-secondary btn-sm" @click="handleHandoff">转派</button>
          </div>
        </section>

        <!-- 附件（图片 / 视频 / 音频 / 其他文件） -->
        <section
          v-if="working || attachments.length > 0"
          id="dropzone"
          class="detail-block"
          :class="{ 'drag-active': dropActive }"
          @dragover.prevent="working && (dropActive = true)"
          @dragleave="dropActive = false"
          @drop="onDropFiles"
        >
          <div class="row-between">
            <span class="block-title"><span class="solid-tag-sm">FILES</span> 附件</span>
            <label v-if="working" id="btn-upload-attachment" class="btn-secondary btn-sm">
              <svg class="i"><use href="#i-upload" /></svg>
              上传文件（可粘贴截图）
              <input
                id="attachment-file-input"
                type="file"
                multiple
                accept=".png,.jpg,.jpeg,.webp,.gif,.mp4,.webm,.mov,.zip,.7z,.rar,.xlsx,.xls,.csv,.docx,.doc,.pdf,.txt,.md,.json,.psd,.ase,.aseprite,.wav,.ogg,.mp3,.gd,.tres,.tscn,.log"
                hidden
                @change="onAttachmentInput"
              />
            </label>
          </div>

          <div v-if="!attachments.length" id="attachments-empty" class="attachments-empty muted-text">
            暂无附件，支持上传或拖入图片、.mp4/.webm 视频、音频、zip/7z/rar 压缩包及文档（单文件上限 100MB）
          </div>

          <div v-if="imageAtts.length" id="attachments-grid" class="attachments-grid">
            <div v-for="a in imageAtts" :key="a.id" class="att-item">
              <img
                :src="a.url"
                :alt="a.filename"
                @click="props.store.openLightbox(a.url, `${a.filename} · ${a.uploader_name}`)"
              />
              <div class="att-meta">
                <span class="att-name" :title="a.filename">{{ a.filename }}</span>
                <button v-if="working" type="button" class="att-del" title="删除" @click="removeAttachment(a.id)">×</button>
              </div>
            </div>
          </div>

          <div v-if="videoAtts.length" class="att-video-list">
            <div v-for="a in videoAtts" :key="a.id" class="att-video-card">
              <video controls preload="metadata" playsinline :src="a.url"></video>
              <div class="att-video-meta">
                <span class="att-name" :title="a.filename">{{ a.filename }} · {{ formatBytes(a.size) }}</span>
                <div class="file-row-right">
                  <span>{{ a.uploader_name }}</span>
                  <a class="btn-secondary btn-sm" :href="`${a.url}?download=1`" :download="a.filename">下载</a>
                  <button v-if="working" type="button" class="att-del" title="删除" @click="removeAttachment(a.id)">×</button>
                </div>
              </div>
            </div>
          </div>

          <div v-if="audioAtts.length" class="att-audio-list">
            <div v-for="a in audioAtts" :key="a.id" class="att-audio-item">
              <div class="att-audio-head">
                <span class="file-name" :title="a.filename">{{ a.filename }} · {{ formatBytes(a.size) }}</span>
                <div class="file-row-right">
                  <span>{{ a.uploader_name }}</span>
                  <a class="btn-secondary btn-sm" :href="`${a.url}?download=1`" :download="a.filename">下载</a>
                  <button v-if="working" type="button" class="att-del" title="删除" @click="removeAttachment(a.id)">×</button>
                </div>
              </div>
              <audio class="att-audio-player" controls preload="metadata" :src="a.url"></audio>
            </div>
          </div>

          <div v-if="fileAtts.length" id="attachments-files" class="attachments-files">
            <div v-for="a in fileAtts" :key="a.id" class="file-row">
              <div class="file-row-left">
                <span class="file-ext">{{ getFileExtTag(a.filename) }}</span>
                <span class="file-name" :title="a.filename">{{ a.filename }}</span>
              </div>
              <div class="file-row-right">
                <span>{{ formatBytes(a.size) }}</span>
                <span>{{ a.uploader_name }}</span>
                <a class="btn-secondary btn-sm" :href="`${a.url}?download=1`" :download="a.filename">下载</a>
                <button v-if="working" type="button" class="att-del" title="删除" @click="removeAttachment(a.id)">×</button>
              </div>
            </div>
          </div>
        </section>

        <!-- 讨论 & 任务历史轨迹 -->
        <section class="detail-block comments-block">
          <div class="row-between">
            <div class="task-log-tabs" role="tablist">
              <button
                type="button"
                class="task-log-tab"
                :class="{ active: logTab === 'comments' }"
                role="tab"
                @click="logTab = 'comments'"
              >
                LOG 讨论 ({{ comments.length }})
              </button>
              <button
                type="button"
                class="task-log-tab"
                :class="{ active: logTab === 'history' }"
                role="tab"
                @click="logTab = 'history'"
              >
                HISTORY 历史轨迹 ({{ historyItems.length }})
              </button>
            </div>
            <span id="comment-count-label" class="mono-sub">
              {{ logTab === 'comments' ? `${comments.length} 条` : `${historyItems.length} 次变更` }}
            </span>
          </div>

          <template v-if="logTab === 'comments'">
            <div id="comments-list" ref="commentsListEl" class="comments-list">
              <div v-if="!comments.length" class="comments-empty">暂无讨论，发一条消息同步进展吧</div>
              <div
                v-for="c in comments"
                :key="c.id"
                class="comment-row"
                :class="{ 'is-system': c.kind === 'handoff' || c.kind === 'system' }"
                :style="{ '--author-color': props.store.getRole(c.author_role).color }"
              >
                <span class="op-avatar op-avatar-sm" :style="{ '--role-color': props.store.getRole(c.author_role).color }">
                  {{ getInitial(c.author_name) }}
                </span>
                <div class="comment-item">
                  <div class="comment-head">
                    <span class="comment-author">
                      {{ c.author_name }}
                      <span v-if="c.kind === 'handoff'" class="comment-kind">流转</span>
                      <span v-else-if="c.kind === 'system'" class="comment-kind">状态</span>
                    </span>
                    <span class="comment-time">{{ formatTime(c.created_at) }}</span>
                  </div>
                  <div class="comment-body" v-html="formatMentionsHtml(c.content, props.store.state.members)"></div>
                  <img
                    v-if="c.image_url"
                    class="comment-img"
                    :src="c.image_url"
                    alt="附图"
                    @click="props.store.openLightbox(c.image_url, c.author_name)"
                  />
                </div>
              </div>
            </div>

            <form id="comment-form" class="comment-composer" @submit.prevent="submitComment">
              <div class="mention-bar">
                <button
                  v-for="tk in mentions"
                  :key="tk"
                  type="button"
                  class="mention-chip"
                  @click="insertCommentMention(tk)"
                >
                  {{ tk }}
                </button>
              </div>
              <div class="composer-box">
                <div v-if="props.store.state.pendingCommentImageUrl" id="comment-paste-preview" class="comment-paste-preview">
                  <img id="comment-paste-img" :src="props.store.state.pendingCommentImageUrl" alt="待发送图片" />
                  <button
                    id="btn-clear-comment-img"
                    type="button"
                    class="btn-secondary btn-sm"
                    @click="props.store.state.pendingCommentImageUrl = null"
                  >
                    移除
                  </button>
                </div>
                <textarea
                  id="comment-input"
                  ref="commentInputEl"
                  v-model="commentDraft"
                  :rows="mobile ? 2 : 3"
                  :placeholder="mobile ? '输入讨论内容，可点击下方发图片' : '在这里讨论，支持 Ctrl+V 贴图，Ctrl+Enter 发送'"
                  @keydown="handleCommentKeydown"
                ></textarea>
                <div class="row-between composer-tools">
                  <div class="composer-tools-l">
                    <label class="btn-ghost btn-sm" title="发送图片">
                      <svg class="i"><use href="#i-image" /></svg>
                      发图片
                      <input
                        id="comment-img-input"
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        hidden
                        @change="handleCommentImagePick"
                      />
                    </label>
                    <span class="mono-sub composer-shortcut"><kbd>CTRL</kbd> + <kbd>ENTER</kbd> 发送</span>
                  </div>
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
          </template>

          <div v-else class="history-timeline">
            <div v-if="!historyItems.length" class="comments-empty">暂无历史变更记录</div>
            <div
              v-for="h in historyItems"
              :key="h.id"
              class="history-item"
              :class="actionMeta(h.action).tone"
            >
              <div class="history-body">
                <div class="history-head">
                  <span class="history-badge" :class="actionMeta(h.action).tone">
                    {{ actionMeta(h.action).label }}
                  </span>
                  <span class="history-time">{{ formatTime(h.created_at) }}</span>
                </div>
                <div class="history-summary">{{ h.summary }}</div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </aside>
  </div>
</template>
