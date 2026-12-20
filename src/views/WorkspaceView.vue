<script setup>
defineProps({
  demoMode: { type: Boolean, default: false },
  page: { type: String, default: 'mine' }
});
</script>

<template>
  <main class="home-shell">
    <div class="home-main">
      <div class="home-panel">
        <h1>{{ demoMode ? '演示沙盒' : '工作台' }}（{{ page }}）</h1>
      </div>
    </div>
  </main>
</template>
