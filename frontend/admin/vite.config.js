import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// 开发期同域 /api 反代到后端，避免跨域与两套地址；
// 生产期由 Nginx 承担同样的 /api 反代（见 deploy/nginx/zhijue.conf）
export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1200,
  },
});
