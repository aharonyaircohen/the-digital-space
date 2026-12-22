'use strict'
const {defineConfig} = require('playwright/test')
module.exports = defineConfig({
  testDir: __dirname,
  testMatch: 'pwa.spec.cjs',
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  reporter: [['list']],
  outputDir: process.env.PWA_TEST_OUTPUT || '/tmp/tds-pwa-playwright',
  use: {channel: 'chromium', headless: true, launchOptions: require('./browser-launch.cjs').chromiumLaunchOptions(), trace: 'off'},
})
