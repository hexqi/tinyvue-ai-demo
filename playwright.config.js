import { defineConfig } from '@playwright/test'

const baseURL = process.env.DEMO_URL || 'http://127.0.0.1:5174'

export default defineConfig({
  testDir: './tests',
  testMatch: '*.spec.js',
  use: {
    baseURL,
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {},
    headless: true
  },
  webServer: process.env.DEMO_URL
    ? undefined
    : {
        command: 'pnpm dev --port 5174 --strictPort',
        url: baseURL,
        reuseExistingServer: !process.env.CI
      }
})
