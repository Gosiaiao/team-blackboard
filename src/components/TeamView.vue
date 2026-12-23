<script setup>
import { ref, computed, nextTick, onMounted } from 'vue';
import FilterBar from './FilterBar.vue';
import { getDmChannel } from '../composables/useBoardStore.js';
import { showToast } from '../composables/useToast.js';
import {
  getInitial,
  getStatusLabel,
  getMemberStateLabel,
  formatTime,
  canDragCard,
  filterCards,
  sortCards,
  isTouchOrMobile
} from '../utils/format.js';

const props = defineProps({
  store: { type: Object, required: true }
});

const columnsRef = ref(null);
const dragOverRole = ref('');
let scrollRaf = 0;

const allowDrag = computed(() => !isTouchOrMobile());

const roles = computed(() => props.store.state.meta?.roles || []);

const activeMobileRole = computed(() => {
  return props.store.state.activeTeamMobileRole || props.store.state.user?.role || roles.value[0]?.id || 'planner';
});

const allVisibleCards = computed(() => {
  return props.store.state.cards.filter((c) => props.store.state.showDoneInTeam || c.status !== 'done');
});

const filteredVisibleCards = computed(() => {
  return filterCards(allVisibleCards.value, props.store.state.filter);
});

const columns = computed(() => {
  return roles.value.map((roleDef) => {
    const role = props.store.getRole(roleDef.id);
    const roleMembers = props.store.state.members.filter((m) => m.role === role.id);
    const cards = sortCards(
      filteredVisibleCards.value.filter((c) => c.assignee_role === role.id),
      props.store.state.filter.sort
    );
    return { role, members: roleMembers, cards };
  });
});

function scrollToRole(roleId, behavior = 'smooth') {
  props.store.state.activeTeamMobileRole = roleId;
  const container = columnsRef.value;
  if (!container) return;
  const colEl = container.querySelector(`[data-col-role="${CSS.escape(roleId)}"]`);
  if (!colEl) return;
  container.scrollTo({
    left: Math.max(0, colEl.offsetLeft - container.offsetLeft),
    behavior
  });
}

function handleColumnsScroll() {
  if (!window.matchMedia('(max-width: 760px)').matches) return;
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    const container = columnsRef.value;
    if (!container) return;
    const cols = [...container.querySelectorAll('.team-col')];
    if (!cols.length) return;
    const viewCenter = container.scrollLeft + container.clientWidth / 2;
    let closestRole = cols[0].dataset.colRole;
    let minDist = Infinity;
    for (const col of cols) {
      const colCenter = col.offsetLeft - container.offsetLeft + col.offsetWidth / 2;
      const dist = Math.abs(colCenter - viewCenter);
      if (dist < minDist) {
        minDist = dist;
        closestRole = col.dataset.colRole;
      }
    }
    if (closestRole && closestRole !== props.store.state.activeTeamMobileRole) {
      props.store.state.activeTeamMobileRole = closestRole;
    }
  });
}

onMounted(async () => {
  await nextTick();
  if (window.matchMedia('(max-width: 760px)').matches && activeMobileRole.value) {
    scrollToRole(activeMobileRole.value, 'auto');
  }
});

function statusTagCls(status) {
  if (status === 'in_progress') return 'tag-ok tag-dot';
  if (status === 'review') return 'tag-accent tag-dot';
  if (status === 'todo') return 'tag-warn tag-dot';
  if (status === 'done') return 'tag-ok';
  return '';
}

function openDm(memberId) {
  if (!props.store.state.user) return;
  props.store.openChatChannel(getDmChannel(props.store.state.user.id, memberId));
}

async function openCard(id) {
  try {
    await props.store.openCardDetail(id);
  } catch (err) {
    showToast(err.message);
  }
}

function onDragStart(e, card) {
  if (!allowDrag.value || !canDragCard(card, props.store.state.user)) return;
  props.store.state.draggingCardId = card.id;
  e.dataTransfer.setData('text/plain', String(card.id));
}

function onDragEnd() {
  props.store.state.draggingCardId = null;
  dragOverRole.value = '';
}

function onDragOver(e, roleId) {
  if (!props.store.state.draggingCardId) return;
  e.preventDefault();
  dragOverRole.value = roleId;
}

function onDragLeave(e, roleId) {
  if (!e.currentTarget.contains(e.relatedTarget) && dragOverRole.value === roleId) {
    dragOverRole.value = '';
  }
}

async function onDrop(e, targetRole) {
  e.preventDefault();
  dragOverRole.value = '';
  const cardId = props.store.state.draggingCardId || Number(e.dataTransfer.getData('text/plain'));
  const card = props.store.state.cards.find((c) => c.id === cardId);
  if (!card || !canDragCard(card, props.store.state.user) || !targetRole || card.assignee_role === targetRole) {
    return;
  }
  try {
    await props.store.handoffCard(
      cardId,
      { to_role: targetRole },
      `${props.store.getRole(targetRole).label}组（待认领）`
    );
  } catch (err) {
    showToast(err.message);
  }
}
</script>

<template>
  <main id="page-team" class="page-team">
    <div class="team-toolbar">
      <div class="team-toolbar-l">
        <span class="solid-tag">SECTION 02</span>
        <span class="muted-text">按职能展示全队进度，他人任务为只读，仅自己的任务可拖至其他职能列转派</span>
      </div>
      <label class="switch-row">
        <input id="team-show-done" v-model="props.store.state.showDoneInTeam" type="checkbox" />
        <span class="switch" aria-hidden="true"></span>
        <span>显示已完成</span>
      </label>
    </div>

    <FilterBar
      :filter="props.store.state.filter"
      :total-count="allVisibleCards.length"
      :matched-count="filteredVisibleCards.length"
    />

    <div id="team-mobile-tabs" class="team-mobile-tabs" role="tablist" aria-label="切换职能列">
      <button
        v-for="col in columns"
        :key="col.role.id"
        type="button"
        class="team-mobile-tab"
        :class="{ active: activeMobileRole === col.role.id }"
        role="tab"
        :aria-selected="activeMobileRole === col.role.id ? 'true' : 'false'"
        :data-team-tab="col.role.id"
        :style="{ '--role-color': col.role.color }"
        @click="scrollToRole(col.role.id, 'smooth')"
      >
        <span>{{ col.role.label }}</span>
        <span class="team-mobile-tab-count">{{ String(col.cards.length).padStart(2, '0') }}</span>
      </button>
    </div>

    <section id="team-columns" ref="columnsRef" class="team-columns" @scroll.passive="handleColumnsScroll">
      <div
        v-for="col in columns"
        :key="col.role.id"
        class="team-col"
        :class="{ 'drag-over': dragOverRole === col.role.id }"
        :data-col-role="col.role.id"
        :style="{ '--role-color': col.role.color }"
        @dragover="onDragOver($event, col.role.id)"
        @dragleave="onDragLeave($event, col.role.id)"
        @drop="onDrop($event, col.role.id)"
      >
        <div class="team-col-head">
          <div class="team-col-top">
            <div class="team-col-who">
              <span class="team-col-code">{{ col.role.code }}</span>
              <span>{{ col.role.label }}</span>
              <span class="team-col-head-meta">{{ col.members.length }}人</span>
            </div>
            <span class="team-col-count">{{ String(col.cards.length).padStart(2, '0') }}</span>
          </div>
          <div class="team-col-members">
            <div v-if="!col.members.length" class="muted-text" style="padding:10px 12px;">暂无成员</div>
            <div v-for="m in col.members" :key="m.id" class="team-member-row">
              <span
                class="op-avatar"
                :class="{ 'is-online': Boolean(props.store.state.onlineMembers[m.id]) }"
                :style="{ '--role-color': col.role.color }"
              >
                {{ getInitial(m.name) }}
              </span>
              <div class="team-member-info">
                <div class="team-member-top">
                  <div class="team-member-name">
                    <span>{{ m.name }}</span>
                    <span v-if="props.store.state.user?.id === m.id" class="tag tag-accent">我</span>
                  </div>
                  <div class="team-member-side">
                    <button
                      v-if="props.store.state.user?.id !== m.id"
                      type="button"
                      class="dm-link-btn"
                      @click.stop="openDm(m.id)"
                    >
                      私聊
                    </button>
                    <span class="state-pill" :class="`state-${m.state || 'working'}`">
                      {{ getMemberStateLabel(m.state || 'working') }}
                    </span>
                  </div>
                </div>
                <div class="team-col-focus" :title="m.today_focus || ''">
                  {{ m.today_focus || '暂未填写今日在做' }}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="team-col-body">
          <div v-if="!col.cards.length" class="team-empty">暂无待办</div>
          <article
            v-for="c in col.cards"
            :key="c.id"
            class="team-card"
            :class="{
              'is-blocked': c.is_blocked,
              'is-done': c.status === 'done',
              dragging: props.store.state.draggingCardId === c.id
            }"
            :draggable="allowDrag && canDragCard(c, props.store.state.user) ? 'true' : 'false'"
            :data-card-id="c.id"
            :style="{ '--role-color': col.role.color }"
            @click="openCard(c.id)"
            @dragstart="onDragStart($event, c)"
            @dragend="onDragEnd"
          >
            <h4 class="team-card-title">{{ c.title }}</h4>
            <div v-if="c.is_blocked && c.blocker_note" class="team-card-blocker">
              <svg class="i"><use href="#i-alert" /></svg>
              <span>卡点：{{ c.blocker_note }}</span>
            </div>
            <div class="team-card-meta">
              <div class="team-card-meta-left">
                <template v-if="!c.assignee_id && c.status === 'todo'">
                  <span class="tag tag-warn tag-dot">待认领</span>
                </template>
                <template v-else>
                  <span v-if="c.assignee_name" class="tag">{{ c.assignee_name }}</span>
                  <span class="tag" :class="statusTagCls(c.status)">{{ getStatusLabel(c.status) }}</span>
                </template>
                <span v-if="c.priority === 'urgent'" class="tag tag-danger">紧急</span>
                <span v-if="c.priority === 'high'" class="tag tag-warn">重要</span>
                <span v-if="c.comment_count" class="meta-item">
                  <svg class="i"><use href="#i-msg" /></svg>{{ c.comment_count }}
                </span>
                <span v-if="c.attachment_count" class="meta-item">
                  <svg class="i"><use href="#i-clip" /></svg>{{ c.attachment_count }}
                </span>
              </div>
              <span class="team-card-time">{{ formatTime(c.updated_at) }}</span>
            </div>
          </article>
        </div>
      </div>
    </section>
  </main>
</template>
