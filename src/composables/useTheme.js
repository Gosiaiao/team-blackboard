import { ref, computed } from 'vue';
import { THEME_KEY } from '../utils/format.js';

const theme = ref('light');
let initialized = false;

export function applyTheme(next) {
  const isDark = next === 'dark';
  theme.value = isDark ? 'dark' : 'light';
  if (isDark) {
    document.documentElement.dataset.theme = 'dark';
  } else {
    delete document.documentElement.dataset.theme;
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', isDark ? '#0b0b0c' : '#e7e5e1');
  try {
    localStorage.setItem(THEME_KEY, theme.value);
  } catch {}
}

export function useTheme() {
  if (!initialized) {
    initialized = true;
    let saved = 'light';
    try {
      saved = localStorage.getItem(THEME_KEY) || 'light';
    } catch {}
    applyTheme(saved);
  }

  const themeLabel = computed(() => (theme.value === 'dark' ? 'LOCKDOWN' : 'DAY'));
  const toggleTheme = () => applyTheme(theme.value === 'dark' ? 'light' : 'dark');

  return { theme, themeLabel, applyTheme, toggleTheme };
}
