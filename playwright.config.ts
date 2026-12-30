import { defineConfig } from "@playwright/test";

const port = 3417;
const baseURL = "http://127.0.0.1:" + port;
export default defineConfig({
  testDir: "./e2e",
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 850 } } },
    { name: "mobile", use: { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true } },
  ],
  webServer: {
    command: "node server.js --no-scheduler",
    url: baseURL,
    env: { PORT: String(port), DATABASE_URL: "" },
    reuseExistingServer: false,
  },
});
