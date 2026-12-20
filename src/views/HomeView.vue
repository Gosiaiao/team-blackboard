<script setup>
import { RouterLink } from 'vue-router';
</script>

<template>
  <main class="home-shell">
    <div class="home-main">
      <div class="home-panel">
        <h1 class="home-title">需求黑板 // WORKSPACE OS</h1>
        <p class="home-lead">Vue 3 + Vue Router + Vite 脚手架已就绪。</p>
        <div class="home-cta-row">
          <RouterLink to="/" class="btn-primary">工作台</RouterLink>
          <RouterLink to="/demo" class="btn-secondary">演示沙盒</RouterLink>
          <RouterLink to="/admin" class="btn-secondary">管理控制台</RouterLink>
        </div>
      </div>
    </div>
  </main>
</template>
