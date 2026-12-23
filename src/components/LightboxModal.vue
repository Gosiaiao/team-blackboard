<script setup>
import { computed } from 'vue';

const props = defineProps({
  store: { type: Object, required: true }
});

const downloadUrl = computed(() => {
  const url = props.store.state.lightbox.url || '';
  if (!url || url.startsWith('blob:') || url.startsWith('data:')) return url;
  return `${url}?download=1`;
});
</script>

<template>
  <div
    v-if="props.store.state.lightbox.open"
    id="lightbox"
    class="lightbox"
    @click.self="props.store.closeLightbox()"
  >
    <button
      id="lightbox-close"
      type="button"
      class="lightbox-close"
      aria-label="关闭"
      @click="props.store.closeLightbox()"
    >
      <svg class="i"><use href="#i-x" /></svg>
    </button>
    <img id="lightbox-img" :src="props.store.state.lightbox.url" alt="预览" />
    <div class="lightbox-bar">
      <span id="lightbox-caption">{{ props.store.state.lightbox.caption }}</span>
      <a id="lightbox-download" class="btn-action-cta btn-sm" :href="downloadUrl" download>
        <svg class="i"><use href="#i-download" /></svg>下载原图
      </a>
    </div>
  </div>
</template>
