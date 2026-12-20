import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  // 保留旧版 public/ 目录作为回退备份，禁止 Vite 将其覆盖复制到 dist/
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: true
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3080',
        changeOrigin: true
      },
      '/uploads': {
        target: 'http://127.0.0.1:3080',
        changeOrigin: true
      }
    }
  }
});
