import type { EquipmentKind, JobStatus, JobType } from "@/lib/customers";
import type { Me } from "@/lib/session";
import { WEIGHTS, type ScoreParts, type SuggestionFacts } from "@/lib/suggestions";
import { iso, startOf, type Branch, type Company, type Customer, type Job, type Property, type Technician } from "./company";

/**
 * The company's rules, as the API applies them. The demo has no server, so these are ported from
 * AccessScope.cs, JobRules.cs and DispatchScorer.cs, and run for real on every click. Change a
 * rule there and it needs changing here.
 */

// ------------------------------------------------------------------ who may see what (AccessScope.cs)

export const ACCOUNTS = [
  { id: "demo-morgan", email: "morgan@kestrel.test", displayName: "Morgan Reid", role: "Owner", branch: null },
  { id: "demo-pat", email: "pat@kestrel.test", displayName: "Pat Gallagher", role: "BranchManager", branch: "KIT" },
  { id: "demo-alex", email: "alex@kestrel.test", displayName: "Alex Romero", role: "Dispatcher", branch: "GUE" },
  { id: "demo-dana", email: "dana@kestrel.test", displayName: "Dana Whitfield", role: "Csr", branch: "GUE" },
  { id: "demo-nadia", email: "nadia@kestrel.test", displayName: "Nadia Kowalczyk", role: "Technician", branch: "GUE" },
] as const;

export const fullName = (person: { firstName: string; lastName: string }) => `${person.firstName} ${person.lastName}`;

export function meFor(email: string, company: Company): Me | null {
  const account = ACCOUNTS.find((a) => a.email === email.trim().toLowerCase());
  if (!account) return null;
  const { role } = account;
  const branch = company.branches.find((b) => b.code === account.branch) ?? null;
  const canDispatch = role === "Owner" || role === "BranchManager" || role === "Dispatcher";
  return {
    id: account.id,
    displayName: account.displayName,
    email: account.email,
    role,
    branch: branch && { id: branch.id, code: branch.code, name: branch.name },
    technicianId: role === "Technician" ? (company.technicians.find((t) => fullName(t) === account.displayName)?.id ?? null) : null,
    can: {
      canDispatch,
      canReviewCalls: canDispatch || role === "Csr",
      canBookJobs: canDispatch || role === "Csr",
      canSeeFinancials: role === "Owner" || role === "BranchManager",
    },
  };
}

export type Scope = { me: Me; branches: Branch[]; technicians: Technician[]; seesJob: (job: Job) => boolean; seesCustomer: (customer: Customer) => boolean };

export function scopeFor(me: Me, company: Company): Scope {
  const owner = me.role === "Owner";
  const mine = (branchId: number) => owner || branchId === me.branch?.id;
  const seesJob = me.role === "Technician" ? (job: Job) => job.technicianId === me.technicianId : (job: Job) => mine(job.branchId);

  // A technician sees the customers they've been sent to.
  let visited: Set<number> | null = null;
  if (me.role === "Technician") visited = new Set([...company.jobs.values()].filter(seesJob).map((job) => job.customerId));

  return {
    me,
    branches: company.branches.filter((b) => mine(b.id)),
    technicians: company.technicians.filter((t) => t.active && mine(t.branchId)),
    seesJob,
    seesCustomer: (customer) => (visited ? visited.has(customer.id) : mine(customer.branchId)),
  };
}

// ------------------------------------------------------------------ jobs (JobRules.cs)

const REPAIR: Record<EquipmentKind, [skill: string, certification: string]> = {
  Furnace: ["Furnaces", "GasG2"],
  Boiler: ["Boilers", "GasG2"],
  WaterHeater: ["WaterHeaters", "GasG2"],
  TanklessWaterHeater: ["WaterHeaters", "GasG2"],
  AirConditioner: ["AirConditioning", "Refrigeration313A"],
  HeatPump: ["HeatPumps", "Refrigeration313A"],
  Humidifier: ["IndoorAirQuality", "None"],
  AirExchanger: ["IndoorAirQuality", "None"],
};

export function requirementsFor(kind: EquipmentKind | null, type: JobType) {
  const [skill, certification] = kind ? REPAIR[kind] : ["Plumbing", "None"];
  return { skill: type === "Installation" || type === "Estimate" ? "Installations" : skill, certification };
}

const NEXT: Record<JobStatus, JobStatus[]> = {
  New: ["Scheduled", "Cancelled"],
  Scheduled: ["Cancelled"],
  Dispatched: ["InProgress", "Cancelled"],
  InProgress: ["Completed", "Cancelled"],
  Completed: [],
  Cancelled: [],
};

export function nextStatuses(me: Me, job: Job) {
  return NEXT[job.status].filter((to) => {
    if (me.role === "Technician") return job.technicianId === me.technicianId && (to === "InProgress" || to === "Completed");
    return to === "Cancelled" || to === "Scheduled" ? me.can.canBookJobs : me.can.canDispatch || me.can.canBookJobs;
  });
}

const has = (flags: string, flag: string) => flag === "None" || flags.split(", ").includes(flag);
export const holds = (technician: Technician, certification: string) => has(technician.certifications, certification);

export function licenceName(certification: string) {
  switch (certification) {
    case "GasG1":
      return "G1 gas licence";
    case "GasG2":
      return "G2 gas licence";
    case "GasG3":
      return "G3 gas licence";
    case "Refrigeration313A":
      return "313A refrigeration licence";
    case "Plumber306A":
      return "306A plumber's licence";
    default:
      return "licence";
  }
}

/** The other job a technician already has in this window, if any. */
export function clashFor(company: Company, technicianId: number, job: Job) {
  return [...company.jobs.values()].find(
    (other) => other.technicianId === technicianId && other.id !== job.id && other.status !== "Cancelled" && other.windowStart < job.windowEnd && other.windowEnd > job.windowStart,
  );
}

// ------------------------------------------------------------------ who should go (DispatchScorer.cs)

const FAR_KM = 40;
const FULL_DAY = 5;
const DAY_STARTS = 8 * 60;

type Point = { latitude: number; longitude: number };

function kmBetween(a: Point, b: Point) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const travelMinutes = (km: number) => 10 + Math.round((km / 50) * 60);
const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/** "12:42", the way the rules write a time. */
export function clock(minutes: number) {
  const ofDay = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hour = Math.floor(ofDay / 60);
  return `${hour > 12 ? hour - 12 : hour}:${String(ofDay % 60).padStart(2, "0")}`;
}

export type Ranked = { technician: Technician; score: number; parts: ScoreParts; facts: SuggestionFacts; sentence: string; signature: string };

export function rank(company: Company, scope: Scope, job: Job) {
  const place = company.properties.get(job.propertyId)!;
  const day = Math.floor(job.windowStart / 1440);
  const ranked: Ranked[] = [];
  const ruledOut: { technicianId: number; name: string; reason: string }[] = [];

  for (const technician of scope.technicians) {
    const name = fullName(technician);
    if (!holds(technician, job.requiredCertification)) {
      ruledOut.push({ technicianId: technician.id, name, reason: `No ${licenceName(job.requiredCertification)}` });
      continue;
    }

    const booked = [...company.jobs.values()].filter(
      (j) => j.technicianId === technician.id && j.id !== job.id && j.status !== "Cancelled" && j.windowStart < startOf(day + 1) && j.windowEnd > startOf(day),
    );
    const clash = booked.find((j) => j.windowStart < job.windowEnd && j.windowEnd > job.windowStart);
    if (clash) {
      ruledOut.push({ technicianId: technician.id, name, reason: `Already has ${clash.number}, ${clock(clash.windowStart)} to ${clock(clash.windowEnd)}` });
      continue;
    }

    ranked.push(score(company, job, place, day, technician, booked));
  }

  ranked.sort((a, b) => b.score - a.score || a.facts.kilometres - b.facts.kilometres || a.technician.id - b.technician.id);
  ruledOut.sort((a, b) => (a.name < b.name ? -1 : 1));
  return { ranked, ruledOut };
}

function score(company: Company, job: Job, place: Property, day: number, technician: Technician, booked: Job[]): Ranked {
  // Where they'll be coming from: the job before this one, or their branch.
  const inOrder = [...booked].sort((a, b) => a.windowStart - b.windowStart);
  const before = inOrder.filter((j) => j.windowStart < job.windowStart).at(-1);
  const after = inOrder.find((j) => j.windowStart > job.windowStart);
  const branch = company.branches.find((b) => b.id === technician.branchId)!;
  const from = before ? company.properties.get(before.propertyId)! : branch;

  const km = kmBetween(from, place);
  const freeFrom = before ? before.windowStart + before.estimatedMinutes : startOf(day) + DAY_STARTS;
  const arrives = freeFrom + travelMinutes(km);
  const late = arrives - job.windowStart;

  // On time scores 1; arriving late eats into the window proportionally.
  let fit = late <= 0 ? 1 : Math.max(0, 1 - late / Math.max(1, job.windowEnd - job.windowStart));

  // Taking this job must not wreck the next one: finishing here, then driving on.
  let makesLateFor: string | null = null;
  if (after) {
    const reachesNext = Math.max(arrives, job.windowStart) + job.estimatedMinutes + travelMinutes(kmBetween(place, company.properties.get(after.propertyId)!));
    const overrun = reachesNext - after.windowStart;
    if (overrun > 0) {
      fit *= Math.max(0, 1 - overrun / 60);
      makesLateFor = after.number;
    }
  }

  const hasSkill = has(technician.skills, job.requiredSkill);
  const parts: ScoreParts = {
    skill: hasSkill ? 1 : 0,
    distance: Math.max(0, 1 - Math.min(km, FAR_KM) / FAR_KM),
    fit: round(fit, 4),
    workload: 1 - Math.min(booked.length, FULL_DAY) / FULL_DAY,
  };
  const minutesLate = Math.max(0, late);
  const kilometres = round(km, 1);
  const comingFrom = before ? company.properties.get(before.propertyId)!.street : `the ${branch.name} branch`;

  const skill = SKILLS[job.requiredSkill] ?? "this kind of";
  const others = booked.length;
  const said = [
    hasSkill ? `Does ${skill} work` : `Licensed, but ${skill} isn't one of their skills`,
    `${kilometres} km from ${comingFrom}`,
    minutesLate === 0 ? `free by ${clock(freeFrom)} and there before the window opens` : `would arrive around ${clock(arrives)}, ${minutesLate} min into the window`,
    others === 0 ? "nothing else booked that day" : others === 1 ? "1 other job that day" : `${others} other jobs that day`,
  ];
  if (makesLateFor) said.push(`it would make them late for ${makesLateFor}`);

  return {
    technician,
    score: round(WEIGHTS.skill * parts.skill + WEIGHTS.distance * parts.distance + WEIGHTS.fit * parts.fit + WEIGHTS.workload * parts.workload, 4),
    parts,
    facts: { hasSkill, kilometres, comingFrom, jobsThatDay: others, freeFrom: iso(freeFrom), arrives: iso(arrives), minutesLate, makesLateFor },
    sentence: `${said.join(", ")}.`,
    // What a recorded sentence was written about. If any of it changes, the recording no longer fits.
    signature: [hasSkill, kilometres, comingFrom, others, clock(freeFrom), clock(arrives), minutesLate, makesLateFor ?? "-"].join("|"),
  };
}

const SKILLS: Record<string, string> = {
  Furnaces: "furnace",
  AirConditioning: "air conditioning",
  HeatPumps: "heat pump",
  Boilers: "boiler",
  WaterHeaters: "water heater",
  Plumbing: "plumbing",
  Drains: "drain",
  IndoorAirQuality: "indoor air quality",
  Installations: "installation",
};
