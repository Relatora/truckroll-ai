import type { CallProposal, CallStatus } from "@/lib/calls";
import type { EquipmentKind, JobPriority, JobStatus, JobType, MembershipPlan, MembershipStatus } from "@/lib/customers";
import type { CustomerUpdate } from "@/lib/jobs";

/**
 * The demo company, as plain tables. company.json is written by tools/Truckroll.DemoExport from
 * the same generator that seeds the real database.
 *
 * Moments are minutes from the visitor's own midnight today, and days are whole days from today,
 * so the board always shows this morning, wherever and whenever the demo is opened.
 */

export type Minutes = number;
export type Days = number;

export type Branch = { id: number; code: string; name: string; city: string; phone: string; latitude: number; longitude: number };

export type Technician = {
  id: number;
  branchId: number;
  firstName: string;
  lastName: string;
  skills: string;
  certifications: string;
  color: string;
  active: boolean;
};

export type Customer = {
  id: number;
  branchId: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  source: string;
  createdAt: Minutes;
  plan: MembershipPlan | null;
  membershipStatus: MembershipStatus | null;
  startedOn: Days | null;
  renewsOn: Days | null;
  monthlyPrice: number | null;
};

export type Property = {
  id: number;
  customerId: number;
  street: string;
  city: string;
  postalCode: string;
  latitude: number;
  longitude: number;
  kind: string;
  yearBuilt: number | null;
  accessNotes: string | null;
};

export type Equipment = {
  id: number;
  propertyId: number;
  kind: EquipmentKind;
  brand: string;
  model: string;
  serialNumber: string;
  installedOn: Days;
  warrantyExpiresOn: Days | null;
  installedByUs: boolean;
};

export type Job = {
  id: number;
  number: string;
  branchId: number;
  customerId: number;
  propertyId: number;
  equipmentId: number | null;
  type: JobType;
  priority: JobPriority;
  status: JobStatus;
  requiredSkill: string;
  requiredCertification: string;
  windowStart: Minutes;
  windowEnd: Minutes;
  estimatedMinutes: number;
  technicianId: number | null;
  summary: string;
  resolution: string | null;
  invoiceTotal: number | null;
  firstTimeFix: boolean | null;
  createdAt: Minutes;
  dispatchedAt: Minutes | null;
  completedAt: Minutes | null;
};

export type Note = { id: number; jobId: number; author: string; source: "Office" | "Technician" | "Mcp"; body: string; createdAt: Minutes };

export type Call = {
  id: number;
  branchId: number;
  receivedAt: Minutes;
  transcript: string;
  status: CallStatus;
  summary: string | null;
  proposal: CallProposal | null;
  followUpSubject: string | null;
  followUpBody: string | null;
  createdJobId: number | null;
  reviewedBy: string | null;
  reviewedAt: Minutes | null;
};

export type Token = { id: number; owner: string; name: string; createdAt: Minutes; revokedAt: Minutes | null };
export type Update = Omit<CustomerUpdate, "createdAt"> & { jobId: number; createdAt: Minutes };

export type Company = {
  branches: Branch[];
  technicians: Technician[];
  customers: Map<number, Customer>;
  properties: Map<number, Property>;
  equipment: Map<number, Equipment>;
  jobs: Map<number, Job>;
  notes: Note[];
  calls: Map<number, Call>;
  manuals: { code: string; prefix: string }[];
  tokens: Map<number, Token>;
  updates: Update[];
};

type Table = { fields: string[]; rows: unknown[][] };

const read = <T>(table: Table): T[] => table.rows.map((row) => Object.fromEntries(table.fields.map((field, i) => [field, row[i]])) as T);
const byId = <T extends { id: number }>(items: T[]) => new Map(items.map((item) => [item.id, item]));

/** A fresh company, as it is before anyone touches it. */
export async function loadCompany(): Promise<Company> {
  const file = (await import("./company.json")).default as unknown as Record<string, Table>;
  return {
    branches: read(file.branches),
    technicians: read(file.technicians),
    customers: byId(read<Customer>(file.customers)),
    properties: byId(read<Property>(file.properties)),
    equipment: byId(read<Equipment>(file.equipment)),
    jobs: byId(read<Job>(file.jobs)),
    notes: read<Omit<Note, "id">>(file.notes).map((note, i) => ({ id: i + 1, ...note })),
    calls: byId(
      read<Pick<Call, "id" | "branchId" | "receivedAt" | "transcript">>(file.calls).map((call) => ({
        ...call,
        status: "New" as const,
        summary: null,
        proposal: null,
        followUpSubject: null,
        followUpBody: null,
        createdJobId: null,
        reviewedBy: null,
        reviewedAt: null,
      })),
    ),
    manuals: read(file.manuals),
    tokens: new Map(),
    updates: [],
  };
}

// ------------------------------------------------------------------ time

const DAY = 24 * 60;

/** The visitor's calendar day, as yyyy-MM-dd. */
export const today = () => new Date().toLocaleDateString("en-CA");

/** Built from calendar parts, so 8 am stays 8 am across a daylight-saving change. */
export function local(minutes: Minutes) {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, minutes);
}

export const iso = (minutes: Minutes) => local(minutes).toISOString();
export const isoOrNull = (minutes: Minutes | null) => (minutes === null ? null : iso(minutes));
export const date = (days: Days) => local(days * DAY).toLocaleDateString("en-CA");
export const dateOrNull = (days: Days | null) => (days === null ? null : date(days));

/**
 * The time on the board. Today is laid out as a late morning (some jobs done, some on site), so a
 * visitor at 6 am still acts at 11, after the calls and jobs already on screen.
 */
export function now(): Minutes {
  const time = new Date();
  return Math.max(11 * 60, time.getHours() * 60 + time.getMinutes());
}

/** Whole days from today to a yyyy-MM-dd date. Noon to noon, so a 23-hour day still counts as one. */
export function daysTo(day: string): Days {
  const [year, month, dayOfMonth] = day.split("-").map(Number);
  const noon = new Date();
  noon.setHours(12, 0, 0, 0);
  return Math.round((new Date(year, month - 1, dayOfMonth, 12).getTime() - noon.getTime()) / 86_400_000);
}

export const startOf = (day: Days): Minutes => day * DAY;
export const isOn = (minutes: Minutes, day: Days) => minutes >= startOf(day) && minutes < startOf(day + 1);
