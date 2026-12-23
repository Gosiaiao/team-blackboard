<script setup>
import { useToast } from '../composables/useToast.js';

const { toasts, removeToast } = useToast();

function handleAction(toast) {
  removeToast(toast.id);
  if (typeof toast.onAction === 'function') {
    toast.onAction();
  }
}
</script>

<template>
  <div id="toast-container" class="toast-container">
    <div
      v-for="toast in toasts"
      :key="toast.id"
      class="toast"
      :class="{ 'is-leaving': toast.leaving }"
    >
      <span>{{ toast.message }}</span>
      <button
        v-if="toast.actionText && toast.onAction"
        type="button"
        class="btn-secondary btn-sm"
        @click="handleAction(toast)"
      >
        {{ toast.actionText }}
      </button>
    </div>
  </div>
</template>
