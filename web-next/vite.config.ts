import { defineConfig } from 'vite'
import solid from 'vite-plugin-solid'

export default defineConfig({
  plugins: [solid()],
  base: '/next/',
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/glyphs': 'http://127.0.0.1:8787',
      '/fonts': 'http://127.0.0.1:8787'
    }
  }
})
