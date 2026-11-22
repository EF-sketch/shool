import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// 开发期同域 /api 反代到后端，避免跨域与两套地址；
// 生产期由 Nginx 承担同样的 /api 反代（见 deploy/nginx/zhijue.conf）
export default defineConfig({
  plugins: [vue()],
  server: {
    // host: true 会同时监听 IPv4 与 IPv6：
    // 很多 Windows 机器上 localhost 只解析到 ::1，若固定绑 localhost，
    // 用 http://127.0.0.1:5173 打开会报「无法连接到远程服务器」
    host: true,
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
