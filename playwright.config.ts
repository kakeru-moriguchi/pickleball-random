import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser", workers: 1, timeout: 60000,
  use: { baseURL: "http://127.0.0.1:3100", browserName: "chromium", launchOptions: process.platform === "win32" ? { executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe" } : {}, trace: "retain-on-failure" },
  reporter: [["list"], ["json", { outputFile: "test-results/browser-results.json" }]],
});
