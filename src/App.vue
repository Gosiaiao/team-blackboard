<script setup>
import { RouterView } from 'vue-router';
import SvgSprites from './components/SvgSprites.vue';
import ToastStack from './components/ToastStack.vue';
</script>

<template>
  <SvgSprites />
  <RouterView />
  <ToastStack />
</template>
