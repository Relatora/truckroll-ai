import type { JobChanged } from "@/lib/dispatch";
import { loadCompany, today, type Call, type Company, type Customer, type Job, type Note, type Property, type Token, type Update } from "./company";

/**
 * What this visitor has changed, kept in their own browser. Only the changes are stored, so a
 * refresh keeps them and "Start over" is one write. They last for the day: tomorrow the company
 * moves to tomorrow's date, and yesterday's changes would land in the wrong place.
 */

export type StepId = "assign" | "rank" | "ask" | "call";

type Records = { jobs: Job; customers: Customer; properties: Property; calls: Call; tokens: Token };

type Changes = { [K in keyof Records]: Records[K][] } & {
  day: string;
  /** Who's signed in, by email. The tour starts signed in as the dispatcher. */
  user: string | null;
  notes: Note[];
  updates: Update[];
  done: StepId[];
  last: JobChanged | null;
};

const KEY = "truckroll.demo";
export const START_USER = "alex@kestrel.test";

const fresh = (): Changes => ({
  day: today(),
  user: START_USER,
  jobs: [],
  customers: [],
  properties: [],
  calls: [],
  tokens: [],
  notes: [],
  updates: [],
  done: [],
  last: null,
});

function readChanges(): Changes {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Changes | null;
    return saved?.day === today() ? { ...fresh(), ...saved } : fresh();
  } catch {
    return fresh(); // Storage blocked or unreadable: the demo still works, it just forgets.
  }
}

let changes: Changes | null = null;
let company: Promise<Company> | null = null;

const current = () => (changes ??= readChanges());

/** The company with this visitor's changes on top. */
export function openCompany(): Promise<Company> {
  if (changes && changes.day !== today()) {
    // Left open past midnight: everything moves to the new day together.
    changes = null;
    company = null;
    announce();
  }
  return (company ??= loadCompany().then((loaded) => {
    const mine = current();
    mine.jobs.forEach((job) => loaded.jobs.set(job.id, job));
    mine.customers.forEach((customer) => loaded.customers.set(customer.id, customer));
    mine.properties.forEach((property) => loaded.properties.set(property.id, property));
    mine.calls.forEach((call) => loaded.calls.set(call.id, call));
    mine.tokens.forEach((token) => loaded.tokens.set(token.id, token));
    loaded.notes.push(...mine.notes);
    loaded.updates.push(...mine.updates);
    return loaded;
  }));
}

function save(next: Partial<Changes>) {
  changes = { ...current(), ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(changes));
  } catch {
    // Private mode or a full disk: carry on in memory.
  }
  announce();
}

/** Writes a changed or new record to the company and to the visitor's own copy of it. */
export async function put<K extends keyof Records>(table: K, record: Records[K]) {
  const loaded = await openCompany();
  (loaded[table] as unknown as Map<number, Records[K]>).set(record.id, record);
  const mine = current()[table] as Records[K][];
  save({ [table]: [...mine.filter((r) => r.id !== record.id), record] } as Partial<Changes>);
}

export async function addNote(note: Note) {
  (await openCompany()).notes.push(note);
  save({ notes: [...current().notes, note] });
}

export async function addUpdate(update: Update) {
  (await openCompany()).updates.push(update);
  save({ updates: [...current().updates, update] });
}

export const signedInAs = () => current().user;
export const setUser = (email: string | null) => save({ user: email });

/** Everything back to how it was, signed in as the dispatcher again. */
export function startOver() {
  company = null;
  save(fresh());
}

// ------------------------------------------------------------------ the tour's ticks

const NONE: StepId[] = [];
export const stepsDone = () => current().done;
/** For server rendering, where nothing is known about the visitor. */
export const noStepsDone = () => NONE;

export function complete(step: StepId) {
  if (!current().done.includes(step)) save({ done: [...current().done, step] });
}

// ------------------------------------------------------------------ listening

const listeners = new Set<() => void>();
const jobListeners = new Set<(change: JobChanged) => void>();

function announce() {
  listeners.forEach((listener) => listener());
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The stand-in for the dispatch hub: hears job changes from this tab and any other one. */
export function onJobChanged(listener: (change: JobChanged) => void) {
  jobListeners.add(listener);
  return () => void jobListeners.delete(listener);
}

export function broadcast(change: JobChanged) {
  save({ last: change });
  jobListeners.forEach((listener) => listener(change));
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== KEY) return;
    const before = changes?.last?.at;
    changes = null;
    company = null;
    announce();
    const { last } = current();
    if (last && last.at !== before) jobListeners.forEach((listener) => listener(last));
  });
}
