import { devices, expect, test, type Page } from "@playwright/test";
import { boardIsLive, drag, signIn, type Person } from "../e2e/helpers";

const bubble = (page: Page, id: string) => page.locator(`[data-tour-bubble=${id}]`);
const emergency = (page: Page, lane: string) => page.getByRole("group", { name: lane }).locator("button.bg-ember");

test.beforeEach(({ page }) => {
  // The whole point: nothing behind it. Any call to a server is a bug.
  page.on("request", (request) => {
    expect(new URL(request.url()).pathname).not.toMatch(/^\/(api|hubs|mcp)(\/|$)/);
  });
});

for (const [device, came] of [["light", "dark"], ["dark", "light"]] as const) {
  test(`opens in ${came} mode on a ${device} device, with no flash of the other`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: device });
    await page.addInitScript(() => {
      const seen = ((window as unknown as { seen: string[] }).seen = [] as string[]);
      const look = () => {
        if (document.body) seen.push(getComputedStyle(document.body).backgroundColor);
        requestAnimationFrame(look);
      };
      look();
    });
    await page.goto(`/dispatch?theme=${came}`);
    await boardIsLive(page);
    expect(new Set(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).size).toBe(1);
    await expect(page.locator("html")).toHaveClass(new RegExp(came));
    expect(page.url()).not.toContain("theme=");
    await page.goto("/sign-in");
    await expect(page.locator("html")).toHaveClass(new RegExp(came));
  });
}

for (const [size, use] of [["laptop", {}], ["phone", { viewport: { width: 412, height: 839 }, hasTouch: true, isMobile: true, userAgent: devices["Pixel 7"].userAgent }]] as const) {
  test.describe(size, () => {
    test.use(use);
    test("points at a person, then at Sign in", async ({ page }) => {
      await page.goto("/sign-in");
      await expect(bubble(page, "pick")).toBeInViewport({ ratio: 1 });
      const alex = page.getByRole("button", { name: /^Use Alex Romero/ });
      await expect(alex).toBeInViewport({ ratio: 1 });
      await alex.click();
      await expect(bubble(page, "pick")).toHaveCount(0);
      await expect(bubble(page, "sign-in")).toBeInViewport({ ratio: 1 });
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(bubble(page, "start")).toBeVisible();
    });
  });
}

// The board is always late morning or later, so try it early, mid-afternoon and at night.
for (const hour of ["07:10", "14:30", "23:20"]) {
  test(`the four steps at ${hour}, a refresh, and starting over`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(`2027-01-12T${hour}:00`));
    await page.goto("/dispatch");
    await boardIsLive(page);
    await expect(bubble(page, "assign")).toBeVisible();
    await expect(emergency(page, "Waiting lane")).toBeInViewport({ ratio: 1 });

    await drag(page, emergency(page, "Waiting lane"), page.getByRole("group", { name: "Ben Okoro's lane" }));
    // Ben has no gas licence, so his lane never takes it. The same drag onto Nadia's, next, works.
    await page.waitForTimeout(500);
    await expect(emergency(page, "Ben Okoro's lane")).toHaveCount(0);
    await expect(emergency(page, "Waiting lane")).toHaveCount(1);

    await drag(page, emergency(page, "Waiting lane"), page.getByRole("group", { name: "Nadia Kowalczyk's lane" }));
    await expect(emergency(page, "Nadia Kowalczyk's lane")).toHaveCount(1);
    await expect(page.getByText("1 of 4 done")).toBeVisible();

    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("1 of 4 done")).toHaveCount(0);
    await bubble(page, "rank").getByRole("button", { name: "Got it" }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(bubble(page, "ask")).toBeVisible();
    await page.getByRole("button", { name: "What did we install at 14 Maple St?" }).click();
    await expect(page.getByText("CAL80-20-04417")).toBeVisible();
    await expect(page.getByText("3 of 4 done")).toBeVisible();
    await page.getByLabel("Your question").fill("Who won the hockey game?");
    await page.keyboard.press("Enter");
    await expect(page.getByText(/can't answer new questions/).first()).toBeVisible();

    await page.getByRole("navigation", { name: "Four things to try" }).getByRole("button", { name: /phone call/ }).click();
    await bubble(page, "analyse").waitFor();
    await page.getByRole("button", { name: "Analyse the call" }).click();
    await expect(bubble(page, "approve")).toBeVisible();
    await page.getByRole("button", { name: /^Approve/ }).click();
    await expect(page.getByText("That's all four.")).toBeVisible();

    await page.reload();
    await expect(page.getByText("(done)")).toHaveCount(4);
    await page.getByRole("button", { name: "Start over" }).click();
    await expect(bubble(page, "assign")).toBeVisible();
    await expect(page.getByText("(done)")).toHaveCount(0);
  });
}

test("signing out, and coming back signed out, both lead to the pointer", async ({ page }) => {
  await page.goto("/dispatch");
  await boardIsLive(page);
  await page.getByRole("button", { name: /Alex|account/i }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL("**/sign-in**");
  await expect(bubble(page, "pick")).toBeVisible();

  // The link on another site opens the board, whoever was signed in last time.
  await page.goto("/dispatch?theme=dark");
  await page.waitForURL("**/sign-in**");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(bubble(page, "pick")).toBeVisible();
  await page.getByRole("button", { name: /^Use Alex Romero/ }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await boardIsLive(page);
  await expect(bubble(page, "assign")).toBeVisible();
});

test("a second tab follows the first", async ({ page, context }) => {
  const other = await context.newPage();
  for (const tab of [other, page]) {
    await tab.goto("/dispatch");
    await boardIsLive(tab);
  }
  await page.bringToFront();
  await expect(bubble(page, "assign")).toBeVisible();
  await drag(page, emergency(page, "Waiting lane"), page.getByRole("group", { name: "Nadia Kowalczyk's lane" }));
  await expect(emergency(page, "Nadia Kowalczyk's lane")).toHaveCount(1);
  await expect(emergency(other, "Nadia Kowalczyk's lane")).toHaveCount(1);
});

for (const who of ["dispatcher", "csr", "manager", "owner", "technician"] as Person[]) {
  test(`everything suggested to the ${who} has an answer with sources`, async ({ page }) => {
    await signIn(page, who, "/assistant");
    const suggested = page.locator("main button", { hasText: /\?$/ });
    await expect(suggested).toHaveCount(4);
    for (const question of await suggested.allInnerTexts()) {
      await page.goto("/assistant");
      await page.getByRole("button", { name: question }).click();
      await expect(page.getByText("Answer ready.")).toBeAttached({ timeout: 20_000 });
      await expect(page.locator("main")).not.toContainText("{{");
      await expect(page.getByText(/can't answer new questions/)).toHaveCount(0);
    }
  });
}

test("never offers to read a call it has no recording of", async ({ page }) => {
  await signIn(page, "owner", "/calls");
  for (const [caller, recorded] of [["Doug Hartley", true], ["Kwame Mensah", true], ["Andre Fontaine", false], ["my tankless thing", false], ["I smell gas", false]] as const) {
    await page.locator("main button, main a").filter({ hasText: caller }).first().click();
    const analyse = page.getByRole("button", { name: "Analyse the call" });
    if (recorded) {
      await analyse.click();
      await expect(page.getByRole("button", { name: /^Approve/ })).toBeVisible();
    } else {
      await expect(analyse).toBeDisabled();
      await expect(page.getByText("no recorded reading of this call")).toBeVisible();
    }
  }
});
