import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  base: './',
  plugins: [vue()],
  define: {
    'process.env.TINY_MODE': JSON.stringify('pc')
  }
})
