import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// Dev proxy: browser gọi /deepseek/* và /anthropic/* → forward server-side (tránh CORS),
// header auth nhúng phía server nên KEY không lọt vào bundle.
// Mặc định: DeepSeek (rẻ) trước, fallback Claude. Thứ tự đổi qua AI_ORDER trong .env.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const dsBase = env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com';
  const anBase = env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com';

  // Chỉ giữ provider có key → tránh gọi vô ích rồi mới fallback.
  const order = (env.AI_ORDER || 'deepseek,claude').split(',').map((s) => s.trim()).filter(Boolean);
  const hasKey = (p: string) => (p === 'deepseek' ? !!env.DEEPSEEK_API_KEY : p === 'claude' ? !!env.ANTHROPIC_API_KEY : false);
  const available = order.filter(hasKey);
  const effective = available.length ? available : order;

  // Proxy AI dùng chung cho cả dev (server) lẫn bản tối ưu (preview) → chấm Writing/Speaking
  // chạy được ở cả hai chế độ.
  const proxy = {
    // DeepSeek — OpenAI-compatible, auth Bearer.
    '/deepseek': {
      target: dsBase,
      changeOrigin: true,
      rewrite: (p: string) => p.replace(/^\/deepseek/, ''),
      configure: (proxy: { on: (e: string, cb: (req: { setHeader: (k: string, v: string) => void }) => void) => void }) => {
        proxy.on('proxyReq', (proxyReq) => {
          if (env.DEEPSEEK_API_KEY) proxyReq.setHeader('authorization', `Bearer ${env.DEEPSEEK_API_KEY}`);
        });
      },
    },
    // Claude — Anthropic API chính thức (console.anthropic.com), auth x-api-key.
    '/anthropic': {
      target: anBase,
      changeOrigin: true,
      rewrite: (p: string) => p.replace(/^\/anthropic/, ''),
      configure: (proxy: { on: (e: string, cb: (req: { setHeader: (k: string, v: string) => void }) => void) => void }) => {
        proxy.on('proxyReq', (proxyReq) => {
          if (env.ANTHROPIC_API_KEY) proxyReq.setHeader('x-api-key', env.ANTHROPIC_API_KEY);
          proxyReq.setHeader('anthropic-version', '2023-06-01');
        });
      },
    },
  };

  return {
    plugins: [react()],
    define: {
      __AI_ORDER__: JSON.stringify(effective),
      __DEEPSEEK_MODEL__: JSON.stringify(env.DEEPSEEK_MODEL || 'deepseek-chat'),
      __ANTHROPIC_MODEL__: JSON.stringify(env.ANTHROPIC_MODEL || 'claude-sonnet-4-6'),
    },
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    server: {
      port: 5173,
      open: false, // start.bat tự mở cửa sổ app-mode; chạy `npm run dev` thủ công thì tự vào localhost:5173
      strictPort: true,
      proxy,
    },
    // Bản tối ưu: `npm run preview` (sau khi build) — load tức thì, vẫn proxy AI.
    preview: {
      port: 4173,
      strictPort: true,
      proxy,
    },
  };
});
