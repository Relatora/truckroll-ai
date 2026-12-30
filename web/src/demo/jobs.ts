import type { JobStatus } from "@/lib/customers";
import type { Board, BoardJob } from "@/lib/dispatch";
import type { BookJob, ChangeStatus, CustomerUpdate, JobDetail, JobListItem, JobNote, JobPage } from "@/lib/jobs";
import type { Suggestions } from "@/lib/suggestions";
import { date, dateOrNull, daysTo, iso, isoOrNull, isOn, local, now, startOf, today, type Job } from "./company";
import { byText, contains, fail, forbidden, nextId, notFound, pageOf, words, type Context } from "./context";
import { clashFor, fullName, holds, licenceName, nextStatuses, rank, requirementsFor } from "./rules";
import { addNote, addUpdate, broadcast, complete, put } from "./state";

/** Ported from JobEndpoints.cs, DispatchEndpoints.cs, SuggestionEndpoints.cs and TechnicianAssignedDrafter.cs. */

function related({ company }: Context, job: Job) {
  return {
    branch: company.branches.find((b) => b.id === job.branchId)!,
    customer: company.customers.get(job.customerId)!,
    property: company.properties.get(job.propertyId)!,
    equipment: job.equipmentId === null ? null : company.equipment.get(job.equipmentId)!,
    technician: company.technicians.find((t) => t.id === job.technicianId) ?? null,
  };
}

function jobInView({ company, scope }: Context, id: number) {
  const job = company.jobs.get(id);
  return job && scope.seesJob(job) ? job : notFound();
}

function tellEveryone({ scope }: Context, job: Job, change: string) {
  broadcast({ jobId: job.id, number: job.number, branchId: job.branchId, status: job.status, technicianId: job.technicianId, change, changedBy: scope.me.displayName, at: new Date().toISOString() });
}

// ------------------------------------------------------------------ lists and details

export function listJobs(context: Context, query: URLSearchParams): JobPage {
  const day = query.get("day");
  const status = query.get("status");
  const technician = query.get("technician");
  const find = words(query.get("q"));

  const jobs = [...context.company.jobs.values()].filter((job) => {
    if (!context.scope.seesJob(job)) return false;
    if (day === "today" && !isOn(job.windowStart, 0)) return false;
    if (day === "upcoming" && job.windowStart < startOf(1)) return false;
    if (day === "past" && job.windowStart >= 0) return false;
    if (status === "open" ? job.status === "Completed" || job.status === "Cancelled" : status && job.status !== status) return false;
    if (technician && (job.technicianId ?? 0) !== Number(technician)) return false;
    const { customer, property } = related(context, job);
    return find.every((word) => [job.number, job.summary, customer.lastName, property.street].some((text) => contains(text, word)));
  });

  // Past jobs newest first; today and upcoming in the order they'll happen.
  const newestFirst = !day || day === "past" || day === "all";
  jobs.sort((a, b) =>
    newestFirst
      ? b.windowStart - a.windowStart || byText(a.number, b.number)
      : a.windowStart - b.windowStart || byText(a.priority, b.priority) || byText(a.number, b.number),
  );

  const { items, ...page } = pageOf(jobs, query);
  return { ...page, items: items.map((job) => describeInList(context, job)) };
}

function describeInList(context: Context, job: Job): JobListItem {
  const { branch, customer, property, equipment, technician } = related(context, job);
  return {
    id: job.id,
    number: job.number,
    type: job.type,
    priority: job.priority,
    status: job.status,
    windowStart: iso(job.windowStart),
    windowEnd: iso(job.windowEnd),
    summary: job.summary,
    customerId: customer.id,
    customer: fullName(customer),
    address: `${property.street}, ${property.city}`,
    branchCode: branch.code,
    equipmentKind: equipment?.kind ?? null,
    technician: technician && fullName(technician),
    technicianColor: technician?.color ?? null,
  };
}

export const getJob = (context: Context, id: number) => describe(context, jobInView(context, id));

function describe(context: Context, job: Job): JobDetail {
  const { branch, customer, property, equipment, technician } = related(context, job);
  return {
    id: job.id,
    number: job.number,
    type: job.type,
    priority: job.priority,
    status: job.status,
    windowStart: iso(job.windowStart),
    windowEnd: iso(job.windowEnd),
    estimatedMinutes: job.estimatedMinutes,
    summary: job.summary,
    resolution: job.resolution,
    invoiceTotal: job.invoiceTotal,
    firstTimeFix: job.firstTimeFix,
    requiredSkill: job.requiredSkill,
    requiredCertification: job.requiredCertification,
    createdAt: iso(job.createdAt),
    dispatchedAt: isoOrNull(job.dispatchedAt),
    completedAt: isoOrNull(job.completedAt),
    branch: { code: branch.code, name: branch.name },
    customer: { id: customer.id, name: fullName(customer), phone: customer.phone },
    property: { street: property.street, city: property.city, accessNotes: property.accessNotes },
    equipment: equipment && {
      id: equipment.id,
      kind: equipment.kind,
      brand: equipment.brand,
      model: equipment.model,
      serialNumber: equipment.serialNumber,
      installedOn: date(equipment.installedOn),
      warrantyExpiresOn: dateOrNull(equipment.warrantyExpiresOn),
    },
    technician: technician && { id: technician.id, name: fullName(technician), color: technician.color },
    notes: context.company.notes
      .filter((note) => note.jobId === job.id)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((note): JobNote => ({ id: note.id, author: note.author, source: note.source, body: note.body, createdAt: iso(note.createdAt) })),
    nextStatuses: nextStatuses(context.scope.me, job),
    canAddNotes: true,
  };
}

export function customerUpdates(context: Context, id: number): CustomerUpdate[] {
  jobInView(context, id);
  return context.company.updates
    .filter((update) => update.jobId === id)
    .sort((a, b) => b.createdAt - a.createdAt || b.id - a.id)
    .map((update) => ({ id: update.id, kind: update.kind, subject: update.subject, body: update.body, createdAt: iso(update.createdAt) }));
}

// ------------------------------------------------------------------ booking and progress

const WINDOW_STARTS = [8, 10, 12, 14];

export async function bookJob(context: Context, booking: BookJob): Promise<JobDetail> {
  const { company, scope } = context;
  if (!scope.me.can.canBookJobs) forbidden();

  const property = company.properties.get(booking.propertyId);
  const customer = property && company.customers.get(property.customerId);
  const equipment = booking.equipmentId === null ? null : company.equipment.get(booking.equipmentId);
  const summary = booking.summary?.trim() ?? "";
  if (summary.length < 5) fail(400, "Describe the problem in a few words, the way the customer put it.");
  if (!WINDOW_STARTS.includes(booking.windowStartHour)) fail(400, "Pick one of the arrival windows: 8, 10, 12 or 2.");
  if (!booking.date || daysTo(booking.date) < 0) fail(400, "That day has passed. Pick today or later.");
  if (!property || !customer || !scope.seesCustomer(customer)) return fail(400, "Pick a home from this customer's list.");
  if (equipment === undefined || (equipment && equipment.propertyId !== property.id)) return fail(400, "That equipment isn't at this home.");

  // The form never asks which licence: it comes from the equipment.
  const needs = requirementsFor(equipment?.kind ?? null, booking.type);
  const windowStart = startOf(daysTo(booking.date)) + booking.windowStartHour * 60;
  const last = Math.max(...[...company.jobs.values()].map((job) => Number(job.number.slice(2))));
  const job: Job = {
    id: nextId(company.jobs),
    number: `J-${last + 1}`,
    branchId: customer.branchId,
    customerId: customer.id,
    propertyId: property.id,
    equipmentId: equipment?.id ?? null,
    type: booking.type,
    priority: booking.priority,
    status: "Scheduled",
    requiredSkill: needs.skill,
    requiredCertification: needs.certification,
    windowStart,
    windowEnd: windowStart + 120,
    estimatedMinutes: booking.type === "Installation" ? 360 : 90,
    technicianId: null,
    summary,
    resolution: null,
    invoiceTotal: null,
    firstTimeFix: null,
    createdAt: now(),
    dispatchedAt: null,
    completedAt: null,
  };
  await put("jobs", job);
  tellEveryone(context, job, "booked");
  return describe(context, job);
}

export async function changeStatus(context: Context, id: number, change: ChangeStatus): Promise<JobDetail> {
  const job = jobInView(context, id);
  if (!nextStatuses(context.scope.me, job).includes(change.status)) fail(409, `${job.number} is ${job.status}; it can't move to ${change.status}.`);

  const changed: Job = { ...job, status: change.status };
  if (change.status === "Completed") {
    const resolution = change.resolution?.trim();
    if (!resolution) fail(400, "Say what you found and what you did. It's the first thing read on the next call.");
    changed.resolution = resolution!;
    changed.invoiceTotal = change.invoiceTotal ?? null;
    changed.firstTimeFix = change.firstTimeFix ?? true;
    changed.completedAt = now();
  }
  await put("jobs", changed);
  tellEveryone(context, changed, change.status.toLowerCase());
  return describe(context, changed);
}

export async function writeNote(context: Context, id: number, text: string): Promise<JobNote> {
  const job = jobInView(context, id);
  const body = text?.trim();
  if (!body) fail(400, "Write something first.");
  const { me } = context.scope;
  const note = {
    id: Math.max(0, ...context.company.notes.map((n) => n.id)) + 1,
    jobId: job.id,
    author: me.displayName,
    source: me.role === "Technician" ? ("Technician" as const) : ("Office" as const),
    body,
    createdAt: now(),
  };
  await addNote(note);
  tellEveryone(context, job, "noted");
  return { id: note.id, author: note.author, source: note.source, body, createdAt: iso(note.createdAt) };
}

// ------------------------------------------------------------------ the dispatch board

export function board(context: Context, query: URLSearchParams): Board {
  const { company, scope } = context;
  const wanted = query.get("branch");
  const branches = [...scope.branches].sort((a, b) => byText(a.name, b.name));
  const branch = wanted ? branches.find((b) => b.code === wanted) : (branches.find((b) => b.id === scope.me.branch?.id) ?? branches[0]);
  if (!branch) return notFound();

  const day = query.get("date") || today();
  const jobs = [...company.jobs.values()]
    .filter((job) => job.branchId === branch.id && scope.seesJob(job) && job.status !== "Cancelled" && isOn(job.windowStart, daysTo(day)))
    .sort((a, b) => a.windowStart - b.windowStart || a.id - b.id);

  // The branch's own people first, then anyone another branch has lent for the day.
  const lent = new Set(jobs.map((job) => job.technicianId));
  const staff = company.technicians.filter((t) => t.active).sort((a, b) => byText(a.firstName, b.firstName));
  const local = staff.filter((t) => t.branchId === branch.id);
  const visiting = staff.filter((t) => t.branchId !== branch.id && lent.has(t.id));

  return {
    date: day,
    branch: { id: branch.id, code: branch.code, name: branch.name, latitude: branch.latitude, longitude: branch.longitude },
    canDispatch: scope.me.can.canDispatch,
    technicians: [...local, ...visiting].map((t) => ({ id: t.id, name: fullName(t), color: t.color, skills: t.skills, certifications: t.certifications, visiting: t.branchId !== branch.id })),
    jobs: jobs.map((job) => onBoard(context, job)),
  };
}

function onBoard(context: Context, job: Job): BoardJob {
  const { customer, property, equipment } = related(context, job);
  return {
    id: job.id,
    number: job.number,
    type: job.type,
    priority: job.priority,
    status: job.status,
    windowStart: iso(job.windowStart),
    windowEnd: iso(job.windowEnd),
    estimatedMinutes: job.estimatedMinutes,
    summary: job.summary,
    customer: fullName(customer),
    street: property.street,
    latitude: property.latitude,
    longitude: property.longitude,
    equipmentKind: equipment?.kind ?? null,
    requiredCertification: job.requiredCertification,
    technicianId: job.technicianId,
  };
}

export async function assign(context: Context, { jobId, technicianId }: { jobId: number; technicianId: number }): Promise<BoardJob> {
  const { company, scope } = context;
  if (!scope.me.can.canDispatch) forbidden();
  const job = jobInView(context, jobId);
  const technician = scope.technicians.find((t) => t.id === technicianId) ?? notFound();
  if (job.status !== "Scheduled" && job.status !== "Dispatched") fail(409, `${job.number} is ${job.status}; only waiting or assigned jobs can be moved.`);
  if (!holds(technician, job.requiredCertification)) fail(400, `${fullName(technician)} doesn't hold the ${licenceName(job.requiredCertification)} this job needs.`);
  const clash = clashFor(company, technicianId, job);
  if (clash) fail(409, `${fullName(technician)} already has ${clash.number} in that window.`);

  const assigned: Job = { ...job, technicianId, status: "Dispatched", dispatchedAt: now() };
  await put("jobs", assigned);
  await draftUpdate(context, assigned);
  tellEveryone(context, assigned, `assigned to ${fullName(technician)}`);
  if (assigned.priority === "Emergency") complete("assign");
  // Sent from the job's own page: they've read the ranking.
  if (window.location.pathname.startsWith("/jobs/")) complete("rank");
  return onBoard(context, assigned);
}

export async function unassign(context: Context, { jobId }: { jobId: number }): Promise<BoardJob> {
  if (!context.scope.me.can.canDispatch) forbidden();
  const job = jobInView(context, jobId);
  if (job.status !== "Dispatched") fail(409, "Only an assigned job that hasn't started can go back to the waiting lane.");
  const waiting: Job = { ...job, technicianId: null, status: "Scheduled" as JobStatus, dispatchedAt: null };
  await put("jobs", waiting);
  tellEveryone(context, waiting, "unassigned");
  return onBoard(context, waiting);
}

/** The message drafted for the customer when a technician is assigned. Drafted, never sent. */
async function draftUpdate(context: Context, job: Job) {
  const { branch, customer, technician } = related(context, job);
  const day = local(job.windowStart).toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric" });
  const hour = (minutes: number) => {
    const h = local(minutes).getHours();
    return h === 0 ? "midnight" : h === 12 ? "noon" : h < 12 ? `${h} a.m.` : `${h - 12} p.m.`;
  };
  await addUpdate({
    id: Math.max(0, ...context.company.updates.map((u) => u.id)) + 1,
    jobId: job.id,
    kind: "technician-assigned",
    subject: `Your visit on ${day}: ${technician!.firstName} is booked`,
    body:
      `Hi ${customer.firstName}, ${fullName(technician!)} from Kestrel Home Comfort will arrive between ${hour(job.windowStart)} and ${hour(job.windowEnd)} ` +
      `on ${day}. We'll call if anything changes. Questions? Call ${branch.name} at ${branch.phone}. Job ${job.number}.`,
    createdAt: now(),
  });
}

// ------------------------------------------------------------------ who should go

export function rankFor(context: Context, id: number) {
  if (!context.scope.me.can.canDispatch) forbidden();
  const job = jobInView(context, id);
  if (job.status !== "Scheduled" && job.status !== "Dispatched") fail(409, `${job.number} is ${job.status.toLowerCase()}; suggestions are for jobs still to be done.`);
  const { ranked, ruledOut } = rank(context.company, context.scope, job);
  return { job, top: ranked.slice(0, 3), ruledOut, considered: ranked.length + ruledOut.length };
}

export function suggestions(context: Context, id: number): Suggestions {
  const { job, top, ruledOut, considered } = rankFor(context, id);
  return {
    jobId: job.id,
    number: job.number,
    canAssign: true,
    currentTechnicianId: job.technicianId,
    top: top.map(({ technician, score, parts, facts, sentence }, i) => ({ rank: i + 1, technicianId: technician.id, name: fullName(technician), color: technician.color, score, parts, facts, sentence })),
    ruledOut,
    considered,
  };
}
