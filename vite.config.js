import { defineConfig } from 'vite';

// base './' so the same build works at / locally and at /coral-reef/ on GitHub Pages.
export default defineConfig({
  base: './',
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 1500,
  },
  server: { port: 5173, strictPort: false },
});
