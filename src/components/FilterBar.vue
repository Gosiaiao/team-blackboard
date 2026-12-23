<script setup>
import { computed } from 'vue';

const props = defineProps({
  filter: { type: Object, required: true },
  totalCount: { type: Number, default: 0 },
  matchedCount: { type: Number, default: 0 }
});

const priorityOptions = [
  { id: 'all', label: '全部' },
  { id: 'urgent', label: '紧急' },
  { id: 'high', label: '重要' },
  { id: 'normal', label: '常规' }
];

const hasActiveFilter = computed(() => {
  return Boolean(
    props.filter.query.trim() ||
    props.filter.priority !== 'all' ||
    props.filter.blockedOnly ||
    props.filter.sort !== 'priority'
  );
});

function reset() {
  props.filter.query = '';
  props.filter.priority = 'all';
  props.filter.blockedOnly = false;
  props.filter.sort = 'priority';
}
</script>

<template>
  <div class="filter-bar" role="region" aria-label="任务搜索筛选与排序">
    <div class="filter-search-wrap">
      <input
        v-model="filter.query"
        type="text"
        class="filter-search-input"
        placeholder="搜索标题、说明、负责人、卡点或 #编号..."
        aria-label="搜索任务"
      />
      <button
        v-if="filter.query"
        type="button"
        class="filter-clear-btn"
        aria-label="清空搜索"
        @click="filter.query = ''"
      >
        ×
      </button>
    </div>

    <div class="filter-chips">
      <button
        v-for="opt in priorityOptions"
        :key="opt.id"
        type="button"
        class="filter-chip"
        :class="{ active: filter.priority === opt.id }"
        @click="filter.priority = opt.id"
      >
        {{ opt.label }}
      </button>
      <button
        type="button"
        class="filter-chip is-danger"
        :class="{ active: filter.blockedOnly }"
        @click="filter.blockedOnly = !filter.blockedOnly"
      >
        仅看卡点
      </button>
    </div>

    <select v-model="filter.sort" class="filter-sort-select" aria-label="排序方式">
      <option value="priority">重要度优先</option>
      <option value="updated">最近更新</option>
      <option value="created">最新创建</option>
      <option value="priority_asc">低优先级优先</option>
    </select>

    <div v-if="hasActiveFilter" class="filter-meta">
      <span>匹配 {{ matchedCount }}/{{ totalCount }}</span>
      <button type="button" class="btn-ghost btn-sm" @click="reset">重置</button>
    </div>
  </div>
</template>
