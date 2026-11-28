import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

/** Helpers for the technician app's web build, shared by field.spec.ts and capture.spec.ts. */

/** Where the app's web build is served: `expo serve` on 8081, started by playwright.config.ts. */
export const fieldURL = process.env.TRUCKROLL_FIELD_URL ?? "http://localhost:8081";

/** A phone: the app's web build in a small window, signed in as Nadia, the demo technician. */
export async function nadiasPhone(browser: Browser, colorScheme: "light" | "dark" = "light"): Promise<{ phone: BrowserContext; app: Page }> {
  const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, hasTouch: true, colorScheme });
  const app = await phone.newPage();
  await app.goto(fieldURL);
  await app.getByLabel("Work email").fill("nadia@kestrel.test");
  await app.getByLabel("Password").fill("truckroll-demo");
  await app.getByRole("button", { name: "Sign in" }).click();
  await expect(syncBar(app)).toContainText("Everything is sent.");
  return { phone, app };
}

/** The line at the top of the day that says what's sent and what isn't. */
export const syncBar = (app: Page) => app.getByTestId("sync-bar");
