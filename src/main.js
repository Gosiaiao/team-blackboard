import { createApp } from 'vue';
import App from './App.vue';
import router from './router/index.js';
import { useTheme } from './composables/useTheme.js';
import './styles/styles.css';
import './styles/admin.css';
import './styles/enhancements.css';

useTheme();

createApp(App).use(router).mount('#app');
