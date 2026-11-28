import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { nadiasPhone, syncBar } from "./field";
import { signIn } from "./helpers";

/**
 * The technician app with no signal, end to end (#22, docs/adr/011).
 *
 * The phone is the app's web build at phone size, in a browser context of its own. Its network is
 * cut with `context.setOffline`, so the browser really has no connection: every request the app
 * makes fails the way it would in a basement, and nothing is stubbed. The office is the dispatcher,
 * signed in to the web app in a second context that stays online, and the test reads the
 * office's side through the same API the web app uses.
 *
 * The app is served by Playwright's webServer (playwright.config.ts) unless it's already running.
 */

/** The office: the dispatcher, signed in on the web app, with its API calls on their cookie. */
async function theOffice(browser: Browser): Promise<{ office: BrowserContext; api: APIRequestContext }> {
  const office = await browser.newContext();
  const page = await office.newPage();
  await signIn(page, "dispatcher", "/dispatch");
  return { office, api: page.request };
}

type OfficeJob = {
  id: number;
  number: string;
  status: string;
  completedAt: string | null;
  resolution: string | null;
  technician: { name: string } | null;
  notes: { body: string }[];
};

async function officeJob(api: APIRequestContext, id: number): Promise<OfficeJob> {
  const response = await api.get(`/api/jobs/${id}`);
  expect(response.ok()).toBeTruthy();
  return response.json();
}

/** The job id from the app's address, /job/1135. */
const jobId = (app: Page) => Number(new URL(app.url()).pathname.split("/").pop());

test.describe("the technician app with no signal", () => {
  test("work done offline reaches the office once the phone is back, with the time it was done", async ({ browser }) => {
    const { phone, app } = await nadiasPhone(browser);
    const { office, api } = await theOffice(browser);

    // The job Nadia is working on: the row for it says "In progress".
    await app.getByRole("link", { name: /In progress$/ }).first().click();
    await expect(app.getByRole("button", { name: "Back to your day" })).toBeVisible();
    const id = jobId(app);

    // Into the basement.
    await phone.setOffline(true);

    await app.getByRole("button", { name: "Complete job" }).click();
    await app.getByLabel("What did you find, and what did you do?").fill("Flame sensor coated. Cleaned it and ran three heat cycles.");
    const tappedAt = Date.now();
    await app.getByRole("button", { name: "Complete job" }).click();

    await app.getByLabel("New note").fill("Homeowner asked about a humidifier. Quote next visit.");
    await app.getByRole("button", { name: "Add note" }).click();

    // Both changes are on the phone, and the phone says so.
    await app.getByRole("button", { name: "Back to your day" }).click();
    await expect(syncBar(app)).toContainText("No signal. 2 changes saved on this phone");

    // The office hasn't heard a thing.
    const before = await officeJob(api, id);
    expect(before.status).toBe("InProgress");
    expect(before.notes.map((n) => n.body)).not.toContain("Homeowner asked about a humidifier. Quote next visit.");

    // A few seconds in the basement, so "when it was done" and "when it arrived" differ.
    await app.waitForTimeout(3_000);
    const backAt = Date.now();
    await phone.setOffline(false);

    // Back in range: the browser says it's online, the app syncs, and the bar settles.
    await expect(syncBar(app)).toContainText("Everything is sent.", { timeout: 30_000 });

    const after = await officeJob(api, id);
    expect(after.status).toBe("Completed");
    expect(after.resolution).toBe("Flame sensor coated. Cleaned it and ran three heat cycles.");
    expect(after.notes.filter((n) => n.body === "Homeowner asked about a humidifier. Quote next visit.")).toHaveLength(1);

    // Completed when she tapped Complete, by the phone's clock, not when the change arrived.
    const completedAt = Date.parse(after.completedAt!);
    expect(completedAt).toBeGreaterThanOrEqual(tappedAt - 1_000);
    expect(completedAt).toBeLessThan(backAt);

    await office.close();
    await phone.close();
  });

  test("when the office takes a job back while the phone is offline, the office wins and nothing is lost", async ({ browser }) => {
    const { phone, app } = await nadiasPhone(browser);
    const { office, api } = await theOffice(browser);

    // The dispatcher gives Nadia a job from today's waiting list: the first one she's licensed and free for.
    const board = await (await api.get("/api/dispatch/board?branch=GUE")).json();
    const nadia = board.technicians.find((t: { name: string }) => t.name === "Nadia Kowalczyk");
    const waiting = board.jobs.filter((j: { technicianId: number | null; status: string }) => j.technicianId === null && j.status === "Scheduled");
    let given: { id: number; number: string } | undefined;
    for (const job of waiting) {
      const response = await api.post("/api/dispatch/assign", { data: { jobId: job.id, technicianId: nadia.id } });
      if (response.ok()) {
        given = job;
        break;
      }
    }
    expect(given, "No waiting job in Guelph today that Nadia can take").toBeDefined();

    // Tapping the sync bar fetches the day: the new job is on it.
    await syncBar(app).click();
    const row = app.getByRole("link", { name: new RegExp(`^${given!.number},`) });
    await expect(row).toBeVisible();

    // She loses the signal before she's even opened it. The job screen has never been shown in
    // this session, so it must already be on the phone: the web build used to fetch each screen's
    // code on first use, and this was a blank page (found by this test).
    await phone.setOffline(true);
    await row.click();
    await app.getByRole("button", { name: "Start job" }).click();
    await app.getByRole("button", { name: "Complete job" }).click();
    await app.getByLabel("What did you find, and what did you do?").fill("Replaced the condensate pump. Drains clean.");
    await app.getByRole("button", { name: "Complete job" }).click();

    // Meanwhile the office moves the job to someone else's problem.
    expect((await api.post("/api/dispatch/unassign", { data: { jobId: given!.id } })).ok()).toBeTruthy();

    await phone.setOffline(false);

    // The phone hears the office's answer, in words, and the job leaves her day.
    await app.getByRole("button", { name: "Back to your day" }).click();
    await expect(app.getByText(`${given!.number} was taken off your day while you were offline.`, { exact: false })).toBeVisible({ timeout: 30_000 });
    await expect(row).toHaveCount(0);
    await expect(syncBar(app)).toContainText("Everything is sent.");

    // The office kept its decision, and has her resolution as a note.
    const after = await officeJob(api, given!.id);
    expect(after.technician).toBeNull();
    expect(after.status).not.toBe("Completed");
    expect(after.notes.some((n) => n.body.includes("Replaced the condensate pump. Drains clean."))).toBeTruthy();

    await office.close();
    await phone.close();
  });
});
