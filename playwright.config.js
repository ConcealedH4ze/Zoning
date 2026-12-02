import { defineConfig, devices } from '@playwright/test'

const apiPort = 8099
const webPort = 5199
const baseURL = `http://127.0.0.1:${webPort}`

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      // Plain Node file calls instead of `rm -rf`/`mkdir -p` so the same
      // command starts the scratch server on Windows and on POSIX shells.
      command:
        'node -e "const fs=require(\'fs\');fs.rmSync(\'.test-data/e2e\',{recursive:true,force:true});fs.mkdirSync(\'.test-data/e2e/backups\',{recursive:true});fs.mkdirSync(\'.test-data/e2e/mirror\',{recursive:true})" && node server/index.js',
      port: apiPort,
      reuseExistingServer: false,
      timeout: 90_000,
      env: {
        PORT: String(apiPort),
        HOST: '127.0.0.1',
        BASE_URL: baseURL,
        DB_PATH: '.test-data/e2e/e2e.db',
        BACKUP_DIR: '.test-data/e2e/backups',
        BACKUP_MIRROR_DIR: '.test-data/e2e/mirror',
        BACKUP_RETENTION: '5',
      },
    },
    {
      command: `npx vite --port ${webPort} --strictPort`,
      port: webPort,
      reuseExistingServer: false,
      timeout: 90_000,
      env: { VITE_API_TARGET: `http://127.0.0.1:${apiPort}` },
    },
  ],
})
