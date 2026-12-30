import { ApiError } from "@/lib/api";
import type { Company } from "./company";
import { meFor, scopeFor, type Scope } from "./rules";
import { openCompany, signedInAs } from "./state";

/** What a request gets to work with: the company, who's asking, and what they may see. */
export type Context = { company: Company; scope: Scope };

export async function open(): Promise<Context> {
  const company = await openCompany();
  const me = meFor(signedInAs() ?? "", company);
  if (!me) throw new ApiError(401, "Unauthorized");
  return { company, scope: scopeFor(me, company) };
}

export function fail(status: number, message: string): never {
  throw new ApiError(status, message);
}

export const notFound = () => fail(404, "Not Found");
export const forbidden = () => fail(403, "Forbidden");

/** Text order, the way the database sorts it. */
export const byText = (a: string, b: string) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0);
export const contains = (text: string, word: string) => text.toLowerCase().includes(word.toLowerCase());
export const words = (q: string | null) => (q ?? "").split(" ").filter(Boolean).slice(0, 4);
export const nextId = (records: Map<number, unknown>) => Math.max(0, ...records.keys()) + 1;
export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function pageOf<T>(items: T[], query: URLSearchParams) {
  const pageSize = clamp(Number(query.get("pageSize")) || 25, 5, 100);
  const page = Math.max(Number(query.get("page")) || 1, 1);
  return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize };
}

/** Map.groupBy, for browsers from before 2024. */
export function groupBy<T, K>(items: Iterable<T>, keyOf: (item: T) => K) {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}
