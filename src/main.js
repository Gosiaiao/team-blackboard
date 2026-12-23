import { createApp } from 'vue';
import App from './App.vue';
import router from './router/index.js';
import { useTheme } from './composables/useTheme.js';
import { registerDemoAdapterFactory } from './composables/useBoardStore.js';
import { createDemoAdapter } from './composables/useDemoAdapter.js';
import './styles/styles.css';
import './styles/admin.css';
import './styles/enhancements.css';

useTheme();
registerDemoAdapterFactory(createDemoAdapter);

createApp(App).use(router).mount('#app');
