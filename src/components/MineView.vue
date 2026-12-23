<script setup>
import { ref, computed, watch } from 'vue';
import FilterBar from './FilterBar.vue';
import { useClock } from '../composables/useClock.js';
import { showToast } from '../composables/useToast.js';
import {
  padId,
  formatTime,
  formatMentionsHtml,
  getStatusLabel,
  isActionableByMe,
  filterCards,
  sortCards
} from '../utils/format.js';

const props = defineProps({
  store: { type: Object, required: true }
});

const { hm, sec, dateStr } = useClock();

const myState = ref('working');
const myFocus = ref('');
const statusFocusEl = ref(null);

const me = computed(() => props.store.state.user);
const meMember = computed(() => (me.value ? props.store.getMember(me.value.id) : null));
const meRole = computed(() => props.store.getRole(me.value?.role || 'planner'));

watch(
  meMember,
  (m) => {
    if (!m) return;
    if (document.activeElement !== statusFocusEl.value) {
      myFocus.value = m.today_focus || '';
    }
    myState.value = m.state || 'working';
  },
  { immediate: true }
);

const rawActionable = computed(() => {
  if (!me.value) return [];
  return props.store.state.cards.filter((c) => isActionableByMe(c, me.value));
});

const actionable = computed(() => {
  return sortCards(filterCards(rawActionable.value, props.store.state.filter), props.store.state.filter.sort);
});

const mentioned = computed(() => {
  if (!me.value) return [];
  const base = props.store.state.cards.filter(
    (c) =>
      !isActionableByMe(c, me.value) &&
      c.status !== 'done' &&
      Array.isArray(c.mentioned_member_ids) &&
      c.mentioned_member_ids.includes(me.value.id)
  );
  return sortCards(filterCards(base, props.store.state.filter), props.store.state.filter.sort);
});

const waiting = computed(() => {
  if (!me.value) return [];
  const base = props.store.state.cards.filter((c) => {
    if (c.status === 'done') return false;
    const waitingOnAssignee =
      c.creator_id === me.value.id &&
      c.assignee_id !== me.value.id &&
      (c.status === 'todo' || c.status === 'in_progress') &&
      !isActionableByMe(c, me.value);
    const waitingOnReviewer = c.assignee_id === me.value.id && c.creator_id !== me.value.id && c.status === 'review';
    return waitingOnAssignee || waitingOnReviewer;
  });
  return sortCards(filterCards(base, props.store.state.filter), props.store.state.filter.sort);
});

const done = computed(() => {
  if (!me.value) return [];
  const base = props.store.state.cards.filter(
    (c) => c.status === 'done' && (c.assignee_id === me.value.id || c.creator_id === me.value.id)
  );
  return sortCards(filterCards(base, props.store.state.filter), props.store.state.filter.sort);
});

const blockedCount = computed(() => rawActionable.value.filter((c) => c.is_blocked).length);
const reviewCount = computed(() => rawActionable.value.filter((c) => c.status === 'review' && c.creator_id === me.value?.id).length);

const totalMineCount = computed(() => rawActionable.value.length + mentioned.value.length + waiting.value.length);
const matchedMineCount = computed(() => actionable.value.length + mentioned.value.length + waiting.value.length);

function describeCard(c) {
  const assigneeRoleLabel = props.store.getRole(c.assignee_role).label;
  if (c.status === 'review' && c.creator_id === me.value?.id) {
    return {
      sourceText: `${c.assignee_name || assigneeRoleLabel} 已交付，等你验收`,
      statusText: getStatusLabel(c.status),
      statusTagClass: 'tag-accent tag-dot',
      action: 'approve',
      actionLabel: '确认完成',
      actionClass: 'btn-primary btn-sm',
      showCheck: true
    };
  }
  if (c.status === 'todo' && !c.assignee_id) {
    return {
      sourceText: `${c.creator_name} 派给${assigneeRoleLabel}组`,
      statusText: '待认领',
      statusTagClass: 'tag-warn tag-dot',
      action: 'accept',
      actionLabel: '确认接取',
      actionClass: 'btn-primary btn-sm',
      showCheck: false
    };
  }
  if (c.status === 'todo') {
    return {
      sourceText: c.creator_id === me.value?.id ? '自建' : `${c.creator_name} 派发给你`,
      statusText: getStatusLabel(c.status),
      statusTagClass: 'tag-warn tag-dot',
      action: 'accept',
      actionLabel: '确认接取',
      actionClass: 'btn-primary btn-sm',
      showCheck: false
    };
  }
  const isSelf = c.creator_id === me.value?.id;
  return {
    sourceText: isSelf ? '自建' : `${c.creator_name} 派发`,
    statusText: getStatusLabel(c.status),
    statusTagClass: 'tag-ok tag-dot',
    action: 'deliver',
    actionLabel: isSelf ? '标记完成' : `交付给${c.creator_name}`,
    actionClass: 'btn-secondary btn-sm',
    showCheck: false
  };
}

function rowClass(c) {
  if (c.is_blocked) return 'is-blocked';
  if (c.priority === 'urgent') return 'is-urgent';
  if (c.status === 'in_progress') return 'is-in-progress';
  return '';
}

async function saveStatus() {
  try {
    await props.store.updateMyStatus(myState.value, myFocus.value.trim());
  } catch (err) {
    showToast(err.message);
  }
}

async function openCard(id) {
  try {
    await props.store.openCardDetail(id);
  } catch (err) {
    showToast(err.message);
  }
}

async function handleQuickAction(c, action) {
  try {
    if (action === 'accept') {
      await props.store.acceptCard(c.id);
    } else if (action === 'deliver') {
      await props.store.deliverCard(c.id, '', c.creator_id === me.value?.id);
    } else if (action === 'approve') {
      await props.store.reviewCard(c.id, 'approve', '');
    }
  } catch (err) {
    showToast(err.message);
  }
}

function pad2(n) {
  return String(n).padStart(2, '0');
}
</script>

<template>
  <main id="page-mine" class="page-mine">
    <div class="mine-container">
      <section class="dossier-header">
        <div class="dossier-head-left">
          <div class="dossier-kicker">
            <i class="sq"></i>
            <span>SECTION 01 // ASSIGNED QUEUE</span>
            <span class="slot-bar"></span>
          </div>
          <div class="dossier-title-line">
            <span id="hero-greet" class="dossier-op-slab" :style="{ '--role-color': meRole.color }">
              {{ me?.name }} · {{ meRole.label }}
            </span>
            <div id="hero-stats" class="dossier-telemetry">
              <span class="tele-chip" :class="{ 'is-hot': blockedCount > 0 }">
                <span>待处理</span><b>{{ pad2(rawActionable.length) }}</b>
              </span>
              <span v-if="blockedCount > 0" class="tele-chip is-hot">
                <span>卡点</span><b>{{ pad2(blockedCount) }}</b>
              </span>
              <span class="tele-chip"><span>等别人</span><b>{{ pad2(waiting.length) }}</b></span>
              <span class="tele-chip"><span>已完成</span><b>{{ pad2(done.length) }}</b></span>
            </div>
          </div>
          <div id="hero-sub" class="dossier-sub">
            <template v-if="!rawActionable.length">队列已清空 · 可切换至「全队进度」查看队友进展</template>
            <template v-else-if="blockedCount">
              当前轮到你处理 <b>{{ rawActionable.length }}</b> 项，其中 <b>{{ blockedCount }}</b> 项卡点需优先解除
            </template>
            <template v-else-if="reviewCount">
              当前轮到你处理 <b>{{ rawActionable.length }}</b> 项，含 <b>{{ reviewCount }}</b> 项待验收交付
            </template>
            <template v-else>
              当前轮到你处理 <b>{{ rawActionable.length }}</b> 项，已按卡点与优先级排好序
            </template>
          </div>
        </div>
        <div class="dossier-head-right" aria-hidden="true">
          <div class="orange-signal-dots"><i></i><i></i><i></i><span class="dot-link"></span><i></i></div>
          <div class="dossier-clock"><span class="js-clock-hm">{{ hm }}</span><sup class="js-clock-sec">{{ sec }}</sup></div>
          <div class="dossier-date js-clock-date">{{ dateStr }}</div>
        </div>
      </section>

      <section class="my-status-bar">
        <span class="my-status-label"><i class="lime-sq"></i>今日在做</span>
        <select
          id="inline-my-state"
          v-model="myState"
          class="inline-state-select"
          aria-label="我的状态"
          @change="saveStatus"
        >
          <option v-for="s in props.store.state.meta.memberStates" :key="s.id" :value="s.id">
            {{ s.label }}
          </option>
        </select>
        <input
          id="inline-my-focus"
          ref="statusFocusEl"
          v-model="myFocus"
          class="inline-focus-input"
          type="text"
          maxlength="120"
          placeholder="写一句你今天在做什么，队友在「全队进度」能看到..."
          @keydown.enter.prevent="saveStatus"
        />
        <button id="btn-save-my-status" type="button" class="btn-secondary btn-sm" @click="saveStatus">更新</button>
      </section>

      <FilterBar
        :filter="props.store.state.filter"
        :total-count="totalMineCount"
        :matched-count="matchedMineCount"
      />

      <section class="mine-section">
        <div class="section-head">
          <h2 id="assigned-heading">
            <i class="sq-sm"></i>需要我处理 <span class="sec-en">QUEUE</span>
            <span class="section-count">{{ pad2(actionable.length) }}</span>
          </h2>
          <span id="assigned-sub" class="mono-sub">待验收 / 待接取 / 进行中</span>
        </div>
        <div id="assigned-list" class="issue-list">
          <div v-if="!actionable.length" class="empty-box">
            {{ rawActionable.length ? '当前筛选条件下没有匹配事项' : '当前没有需要你处理的事项' }}
          </div>
          <article
            v-for="c in actionable"
            :key="c.id"
            class="issue-row"
            :class="rowClass(c)"
            :data-open-card="c.id"
            @click="openCard(c.id)"
          >
            <div class="issue-main">
              <div class="issue-top">
                <span class="issue-id">{{ padId(c.id) }}</span>
                <h3 class="issue-title">{{ c.title }}</h3>
                <span v-if="c.is_blocked" class="tag tag-danger">卡点</span>
                <span v-if="c.priority === 'urgent'" class="tag tag-danger">紧急</span>
                <span v-if="c.priority === 'high'" class="tag tag-warn">重要</span>
                <span class="tag" :class="describeCard(c).statusTagClass">{{ describeCard(c).statusText }}</span>
              </div>
              <div v-if="c.is_blocked && c.blocker_note" class="issue-blocker">
                <svg class="i"><use href="#i-alert" /></svg>
                <span>卡点：{{ c.blocker_note }}</span>
              </div>
              <p v-if="c.description" class="issue-desc" v-html="formatMentionsHtml(c.description, props.store.state.members)"></p>
              <div class="issue-meta">
                <span class="meta-source">{{ describeCard(c).sourceText }}</span>
                <span v-if="c.comment_count" class="meta-item">
                  <svg class="i"><use href="#i-msg" /></svg>{{ c.comment_count }}
                </span>
                <span v-if="c.attachment_count" class="meta-item">
                  <svg class="i"><use href="#i-clip" /></svg>{{ c.attachment_count }}
                </span>
                <span class="meta-item">
                  <svg class="i"><use href="#i-clock" /></svg>{{ formatTime(c.updated_at) }}
                </span>
              </div>
            </div>
            <div class="issue-actions">
              <button
                type="button"
                :class="describeCard(c).actionClass"
                @click.stop="handleQuickAction(c, describeCard(c).action)"
              >
                <svg v-if="describeCard(c).showCheck" class="i"><use href="#i-check" /></svg>
                {{ describeCard(c).actionLabel }}
              </button>
            </div>
          </article>
        </div>
      </section>

      <section v-if="mentioned.length" id="mentioned-section" class="mine-section">
        <div class="section-head">
          <h2><i class="sq-sm"></i>提到了我 <span class="sec-en">MENTIONED</span></h2>
          <span class="mono-sub">他人负责但讨论中 @了你</span>
        </div>
        <div id="mentioned-list" class="compact-list">
          <div v-for="c in mentioned" :key="c.id" class="compact-row" @click="openCard(c.id)">
            <div class="compact-left">
              <span class="role-dot" :style="{ '--role-color': props.store.getRole(c.assignee_role).color }"></span>
              <span class="compact-title">{{ c.title }}</span>
            </div>
            <div class="compact-right">
              <span>{{ c.assignee_name || `${props.store.getRole(c.assignee_role).label}组` }} · {{ getStatusLabel(c.status) }}</span>
              <span>讨论 {{ c.comment_count || 0 }}</span>
            </div>
          </div>
        </div>
      </section>

      <section v-if="waiting.length" id="waiting-section" class="mine-section">
        <div class="section-head">
          <h2><i class="sq-sm"></i>我在等别人 <span class="sec-en">AWAITING</span></h2>
          <span class="mono-sub">我发起并交给队友处理中的事项</span>
        </div>
        <div id="waiting-list" class="compact-list">
          <div v-for="c in waiting" :key="c.id" class="compact-row" @click="openCard(c.id)">
            <div class="compact-left">
              <span
                class="role-dot"
                :style="{
                  '--role-color': props.store.getRole(c.status === 'review' && c.assignee_id === me?.id ? c.creator_role : c.assignee_role).color
                }"
              ></span>
              <span class="compact-title">{{ c.title }}</span>
              <span v-if="c.is_blocked" class="tag tag-danger">卡点</span>
            </div>
            <div class="compact-right">
              <span>
                <template v-if="c.status === 'review' && c.assignee_id === me?.id">
                  已交付 · 等 {{ c.creator_name }} 验收
                </template>
                <template v-else>
                  等 {{ c.assignee_name || `${props.store.getRole(c.assignee_role).label}组` }} · {{ c.assignee_id ? getStatusLabel(c.status) : '待认领' }}
                </template>
              </span>
              <span>{{ formatTime(c.updated_at) }}</span>
            </div>
          </div>
        </div>
      </section>

      <section v-if="done.length" id="done-section" class="mine-section">
        <button
          id="btn-toggle-done"
          type="button"
          class="collapse-toggle"
          @click="props.store.state.showDoneInMine = !props.store.state.showDoneInMine"
        >
          <svg class="i"><use href="#i-chevron" /></svg>
          <span>已完成 // ARCHIVED</span>
          <span class="collapse-count">(<span id="done-count">{{ done.length }}</span>)</span>
        </button>
        <div v-if="props.store.state.showDoneInMine" id="done-list" class="compact-list">
          <div v-for="c in done" :key="c.id" class="compact-row" @click="openCard(c.id)">
            <div class="compact-left">
              <span class="done-check"><svg class="i"><use href="#i-check" /></svg></span>
              <span class="compact-title">{{ c.title }}</span>
            </div>
            <div class="compact-right">
              <span>{{ c.creator_name }} → {{ c.assignee_name || props.store.getRole(c.assignee_role).label }}</span>
              <span>{{ formatTime(c.updated_at) }}</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  </main>
</template>
