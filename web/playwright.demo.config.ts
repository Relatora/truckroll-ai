import { defineConfig, devices } from "@playwright/test";

/**
 * The browser-only demo (docs/adr/012). It needs no stack:
 *
 *   NEXT_PUBLIC_DEMO=1 npm run build && npm run e2e:demo
 */
const baseURL = process.env.TRUCKROLL_DEMO_URL ?? "http://localhost:3200";

export default defineConfig({
  testDir: "./e2e-demo",
  workers: 3,
  fullyParallel: true,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: { baseURL, ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 }, trace: "retain-on-failure" },
  webServer: { command: "npx next start -p 3200", env: { NEXT_PUBLIC_DEMO: "1" }, url: baseURL, reuseExistingServer: true },
});
