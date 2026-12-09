import { defineConfig } from "@playwright/test";

const env = "VITE_SUPABASE_URL=http://127.0.0.1:54399 VITE_SUPABASE_ANON_KEY=test VITE_POLL_MS=700 VITE_REALTIME=off";

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 30_000,
  use: { baseURL: "http://127.0.0.1:5179", launchOptions: { executablePath: process.env.CHROMIUM_PATH } },
  webServer: [
    { command: "node e2e/mock-supabase.mjs", url: "http://127.0.0.1:54399/__state", reuseExistingServer: false },
    { command: `${env} npx vite --host 127.0.0.1 --port 5179 --strictPort`, url: "http://127.0.0.1:5179", reuseExistingServer: false },
  ],
});
