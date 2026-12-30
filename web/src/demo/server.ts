import type { Explanation } from "@/lib/suggestions";
import { analyseCall, approveCall, dismissCall, getCall, listCalls, pasteCall } from "./calls";
import { byText, fail, notFound, open, type Context } from "./context";
import { assign, board, bookJob, changeStatus, customerUpdates, getJob, listJobs, rankFor, suggestions, unassign, writeNote } from "./jobs";
import { createToken, dashboard, getCustomer, listCustomers, listTokens, revokeToken, searchCustomers } from "./people";
import { recordings } from "./recordings";
import { fullName, meFor } from "./rules";
import { openCompany, setUser } from "./state";

/**
 * The API, in the browser. The demo build sends every request here instead of over the network,
 * so it needs no server, database or model, and each visitor gets a company of their own.
 */

const PASSWORD = "truckroll-demo";

// Every body was made by this same app, from the types in src/lib.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (context: Context, request: { id: number; query: URLSearchParams; body: any }) => unknown;

const ROUTES: [method: string, path: RegExp, handler: Handler][] = [
  ["GET", /^\/auth\/me$/, ({ scope }) => scope.me],
  ["GET", /^\/branches$/, ({ scope }) => [...scope.branches].sort((a, b) => byText(a.name, b.name)).map(({ code, name }) => ({ code, name }))],

  ["GET", /^\/dispatch\/board$/, (context, { query }) => board(context, query)],
  ["POST", /^\/dispatch\/assign$/, (context, { body }) => assign(context, body)],
  ["POST", /^\/dispatch\/unassign$/, (context, { body }) => unassign(context, body)],

  ["GET", /^\/jobs$/, (context, { query }) => listJobs(context, query)],
  ["POST", /^\/jobs$/, (context, { body }) => bookJob(context, body)],
  ["GET", /^\/jobs\/(\d+)$/, (context, { id }) => getJob(context, id)],
  ["POST", /^\/jobs\/(\d+)\/status$/, (context, { id, body }) => changeStatus(context, id, body)],
  ["POST", /^\/jobs\/(\d+)\/notes$/, (context, { id, body }) => writeNote(context, id, body.body)],
  ["GET", /^\/jobs\/(\d+)\/customer-updates$/, (context, { id }) => customerUpdates(context, id)],
  ["GET", /^\/jobs\/(\d+)\/suggestions$/, (context, { id }) => suggestions(context, id)],
  ["POST", /^\/jobs\/(\d+)\/suggestions\/explain$/, (context, { id }) => explain(context, id)],

  ["GET", /^\/customers$/, (context, { query }) => listCustomers(context, query)],
  ["GET", /^\/customers\/search$/, (context, { query }) => searchCustomers(context, query)],
  ["GET", /^\/customers\/(\d+)$/, (context, { id }) => getCustomer(context, id)],

  ["GET", /^\/calls$/, (context) => listCalls(context)],
  ["POST", /^\/calls$/, (context, { body }) => pasteCall(context, body)],
  ["GET", /^\/calls\/(\d+)$/, (context, { id }) => getCall(context, id)],
  ["POST", /^\/calls\/(\d+)\/analyse$/, (context, { id }) => analyseCall(context, id)],
  ["POST", /^\/calls\/(\d+)\/approve$/, (context, { id, body }) => approveCall(context, id, body)],
  ["POST", /^\/calls\/(\d+)\/dismiss$/, (context, { id }) => dismissCall(context, id)],

  ["GET", /^\/dashboard$/, (context, { query }) => dashboard(context, query)],

  ["GET", /^\/tokens$/, (context) => listTokens(context)],
  ["POST", /^\/tokens$/, (context, { body }) => createToken(context, body)],
  ["POST", /^\/tokens\/(\d+)\/revoke$/, (context, { id }) => revokeToken(context, id)],
];

export async function handle(path: string, init?: RequestInit): Promise<unknown> {
  const method = init?.method ?? "GET";
  const [pathname, search] = path.split("?");
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
  const query = new URLSearchParams(search);
  // A breath, so buttons show they're working and lists don't flicker.
  await new Promise((resolve) => setTimeout(resolve, method === "GET" ? 60 : 180));

  if (pathname === "/auth/sign-in") return signIn(body);
  if (pathname === "/auth/sign-out") return setUser(null);

  for (const [verb, pattern, handler] of ROUTES) {
    const match = verb === method && pathname.match(pattern);
    // A copy, as a network would give: nothing on screen may change the company behind its back.
    if (match) return structuredClone(await handler(await open(), { id: Number(match[1]), query, body }));
  }
  return notFound();
}

async function signIn({ email, password }: { email: string; password: string }) {
  const me = meFor(email, await openCompany());
  if (!me || password !== PASSWORD) return fail(401, "Unauthorized");
  setUser(me.email);
  return me;
}

/** The model's sentences where they were recorded about exactly these facts; the rules' own otherwise. */
async function explain(context: Context, id: number) {
  const { job, top } = rankFor(context, id);
  const { model, sentences } = await recordings();
  const explanations = top.map(({ technician, signature, sentence }): Explanation => {
    const recorded = sentences[`${job.number}: ${fullName(technician)}`];
    return recorded?.signature === signature
      ? { technicianId: technician.id, sentence: recorded.sentence, writtenBy: "model" }
      : { technicianId: technician.id, sentence, writtenBy: "rules" };
  });
  await new Promise((resolve) => setTimeout(resolve, 700));
  return { explanations, model: explanations.some((e) => e.writtenBy === "model") ? model : null };
}
