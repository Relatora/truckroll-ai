import type { ApproveCall, CallDetail, CallListItem, CallProposal, CustomerOption } from "@/lib/calls";
import type { EquipmentKind } from "@/lib/customers";
import { date, iso, isoOrNull, now, type Call } from "./company";
import { byText, fail, forbidden, nextId, notFound, type Context } from "./context";
import { bookJob } from "./jobs";
import { recordings, type RecordedReading } from "./recordings";
import { fullName } from "./rules";
import { complete, put } from "./state";

/** Ported from CallEndpoints.cs and CallAnalyser.cs. Only the model's reading is recorded; the matching and safety rules run here. */

function open({ company, scope }: Context, id: number) {
  const call = company.calls.get(id);
  return call && scope.branches.some((b) => b.id === call.branchId) ? call : notFound();
}

const mayReview = ({ scope }: Context) => (scope.me.can.canReviewCalls ? undefined : forbidden());

export function listCalls(context: Context): CallListItem[] {
  mayReview(context);
  const { company, scope } = context;
  return [...company.calls.values()]
    .filter((call) => scope.branches.some((b) => b.id === call.branchId))
    .sort((a, b) => b.receivedAt - a.receivedAt || b.id - a.id)
    .map((call) => ({
      id: call.id,
      branchCode: company.branches.find((b) => b.id === call.branchId)!.code,
      receivedAt: iso(call.receivedAt),
      status: call.status,
      caller: call.proposal?.callerName ?? null,
      priority: call.proposal?.priority ?? null,
      preview: call.summary ?? firstCallerLine(call.transcript),
    }));
}

function firstCallerLine(transcript: string) {
  const line = transcript.split("\n").map((l) => l.trim()).find((l) => /^caller:/i.test(l)) ?? transcript;
  const said = line.replace(/^caller:/i, "").trim();
  return said.length > 110 ? `${said.slice(0, 110).trimEnd()}…` : said;
}

export function getCall(context: Context, id: number) {
  mayReview(context);
  return describe(context, open(context, id));
}

function describe({ company }: Context, call: Call): CallDetail {
  const branch = company.branches.find((b) => b.id === call.branchId)!;
  const job = call.createdJobId === null ? null : company.jobs.get(call.createdJobId);
  return {
    id: call.id,
    branch: { code: branch.code, name: branch.name, phone: branch.phone },
    receivedAt: iso(call.receivedAt),
    status: call.status,
    transcript: call.transcript,
    summary: call.summary,
    proposal: call.proposal,
    followUpSubject: call.followUpSubject,
    followUpBody: call.followUpBody,
    createdJob: job ? { id: job.id, number: job.number } : null,
    reviewedBy: call.reviewedBy,
    reviewedAt: isoOrNull(call.reviewedAt),
  };
}

export async function pasteCall(context: Context, body: { branchCode?: string; transcript: string }) {
  mayReview(context);
  const { company, scope } = context;
  const transcript = body.transcript?.trim() ?? "";
  if (transcript.length < 40 || transcript.length > 20_000) fail(400, "Paste the whole conversation (40 to 20000 characters).");
  const branch = body.branchCode ? scope.branches.find((b) => b.code === body.branchCode) : scope.branches.find((b) => b.id === scope.me.branch?.id);
  if (!branch) return fail(400, "Pick the branch that took the call.");
  const call: Call = {
    id: nextId(company.calls),
    branchId: branch.id,
    receivedAt: now(),
    transcript,
    status: "New",
    summary: null,
    proposal: null,
    followUpSubject: null,
    followUpBody: null,
    createdJobId: null,
    reviewedBy: null,
    reviewedAt: null,
  };
  await put("calls", call);
  return describe(context, call);
}

// ------------------------------------------------------------------ the model's part

export async function analyseCall(context: Context, id: number) {
  mayReview(context);
  const call = open(context, id);
  if (call.status === "Approved" || call.status === "Dismissed") fail(409, `This call was ${call.status.toLowerCase()} by ${call.reviewedBy}; it's closed.`);

  const reading = (await recordings()).calls[String(call.id)];
  if (!reading) {
    return fail(422, "This demo plays recorded readings, so it can't read this one. The real app reads any call you paste.");
  }

  // Long enough to see the reading happen; the real model takes several seconds.
  await new Promise((resolve) => setTimeout(resolve, 1600));

  const branch = context.company.branches.find((b) => b.id === call.branchId)!;
  const signOff = `Kestrel Home Comfort, ${branch.name}, ${branch.phone}`;
  const analysed: Call = {
    ...call,
    status: "AwaitingReview",
    summary: reading.summary,
    proposal: propose(context, call, reading),
    followUpSubject: reading.followUpSubject,
    followUpBody: reading.followUpBody.includes(branch.phone) ? reading.followUpBody : `${reading.followUpBody.trimEnd()}\n\n${signOff}`,
  };
  await put("calls", analysed);
  return describe(context, analysed);
}

const isWaterHeater = (kind: EquipmentKind | null) => kind === "WaterHeater" || kind === "TanklessWaterHeater";
const SAFETY = /\b(smell\w*\s+(of\s+)?gas|gas\s+smell|carbon\s+monoxide|CO\s+(alarm|detector))\b/i;

function propose({ company, scope }: Context, call: Call, reading: RecordedReading): CallProposal {
  const notes: string[] = [];
  const lastName = reading.callerName.split(" ").filter(Boolean).at(-1) ?? "";
  const candidates: CustomerOption[] = [...company.customers.values()]
    .filter((c) => c.branchId === call.branchId && scope.seesCustomer(c) && byText(c.lastName, lastName) === 0)
    .flatMap((c) =>
      [...company.properties.values()]
        .filter((p) => p.customerId === c.id)
        .map((p) => ({
          customerId: c.id,
          name: fullName(c),
          propertyId: p.id,
          address: `${p.street}, ${p.city}`,
          equipment: [...company.equipment.values()].filter((e) => e.propertyId === p.id).map((e) => ({ id: e.id, kind: e.kind, label: `${e.brand} ${e.model}` })),
        })),
    );

  // Several people with that last name: the street decides, then the full name, then who owns the
  // kind of unit the call is about. Anything still ambiguous goes to a person.
  const onStreet = candidates.filter((c) => sameStreet(c.address, reading.street));
  const byFullName = candidates.filter((c) => byText(c.name, reading.callerName) === 0);
  const withUnit = candidates.filter((c) => c.equipment.some((e) => e.kind === reading.equipment));
  const match =
    onStreet.length === 1
      ? onStreet[0]
      : candidates.length === 1
        ? candidates[0]
        : onStreet.length === 0 && byFullName.length === 1
          ? byFullName[0]
          : onStreet.length === 0 && withUnit.length === 1
            ? withUnit[0]
            : null;
  if (match) notes.push(`Matched to ${match.name} at ${match.address} by ${onStreet.length === 1 ? "name and street" : byFullName.length === 1 ? "full name" : "name"}.`);
  else if (candidates.length > 1) notes.push(`${candidates.length} homes match the name ${lastName}. Pick the right one.`);
  else notes.push("No customer with that name in this branch: likely a new caller.");

  const unit = match?.equipment.find((e) => e.kind === reading.equipment) ?? match?.equipment.find((e) => isWaterHeater(e.kind) && isWaterHeater(reading.equipment));

  // Policy P-103: a gas smell or CO alarm is never booked below Emergency, whatever the model said.
  const callerLines = call.transcript.split("\n").filter((l) => /^\s*caller:/i.test(l));
  const safety = reading.safetyConcern || SAFETY.test(callerLines.length ? callerLines.join("\n") : call.transcript);
  let priority = reading.priority;
  if (safety && priority !== "Emergency") {
    notes.push(`Raised from ${priority} to Emergency: gas smell or CO alarm (policy P-103).`);
    priority = "Emergency";
  }
  if (safety) notes.push("Safety call: confirm the utility or fire department has made the home safe before the visit.");

  return {
    callerName: reading.callerName,
    street: reading.street,
    callerEmail: reading.callerEmail,
    newCustomer: reading.newCustomer || (!match && candidates.length === 0),
    match,
    candidates,
    type: reading.jobType,
    priority,
    equipment: reading.equipment,
    equipmentId: unit?.id ?? null,
    symptoms: reading.symptoms.trim() || reading.summary,
    date: dayAgreed(reading.windowDay),
    windowStartHour: reading.windowStartHour,
    safetyConcern: safety,
    notes,
    model: reading.model,
    attempts: reading.attempts,
  };
}

function sameStreet(address: string, spoken: string | null) {
  if (!spoken?.trim()) return false;
  const split = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const [said, have] = [split(spoken), split(address)];
  const number = said.find((w) => /^\d+$/.test(w));
  const name = said.find((w) => !/^\d+$/.test(w));
  return name !== undefined && have.includes(name) && (number === undefined || have.includes(number));
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** The agreed day as a date. A weekday means the next one after today. */
function dayAgreed(day: string | null) {
  const said = day?.trim().toLowerCase();
  if (!said) return null;
  if (said === "today") return date(0);
  if (said === "tomorrow") return date(1);
  const weekday = WEEKDAYS.indexOf(said);
  return weekday < 0 ? null : date((weekday - new Date().getDay() + 7) % 7 || 7);
}

// ------------------------------------------------------------------ the person's part

export async function approveCall(context: Context, id: number, body: ApproveCall) {
  mayReview(context);
  const { company, scope } = context;
  const call = open(context, id);
  if (call.status === "New") fail(409, "Analyse the call first, then review the proposal.");
  if (call.status !== "AwaitingReview") fail(409, `This call was already ${call.status.toLowerCase()} by ${call.reviewedBy}.`);
  if ((body.propertyId === undefined) === (body.newCustomer === undefined)) fail(400, "Pick the caller's home, or add them as a new customer.");
  if (!body.followUpSubject?.trim() || !body.followUpBody?.trim()) fail(400, "The follow-up needs a subject and a message.");
  const fresh = body.newCustomer;
  if (fresh && (!fresh.firstName?.trim() || !fresh.lastName?.trim() || !fresh.street?.trim())) fail(400, "A new customer needs a first name, last name and street address.");

  let propertyId = body.propertyId;
  let undo = () => {};
  if (fresh) {
    // Placed at the branch until someone corrects it, as in the real app: there's no geocoder.
    const branch = company.branches.find((b) => b.id === call.branchId)!;
    const customerId = nextId(company.customers);
    propertyId = nextId(company.properties);
    const home = propertyId;
    company.customers.set(customerId, {
      id: customerId,
      branchId: branch.id,
      firstName: fresh.firstName.trim(),
      lastName: fresh.lastName.trim(),
      email: fresh.email?.trim() ?? "",
      phone: "",
      source: fresh.source ?? "Referral",
      createdAt: now(),
      plan: null,
      membershipStatus: null,
      startedOn: null,
      renewsOn: null,
      monthlyPrice: null,
    });
    company.properties.set(home, {
      id: home,
      customerId,
      street: fresh.street.trim(),
      city: branch.city,
      postalCode: "",
      latitude: branch.latitude,
      longitude: branch.longitude,
      kind: "Detached",
      yearBuilt: null,
      accessNotes: null,
    });
    undo = () => {
      company.customers.delete(customerId);
      company.properties.delete(home);
    };
  }

  // Booked exactly as the booking form books one. If it's refused, no new customer is left behind.
  let job;
  try {
    job = await bookJob(context, {
      propertyId: propertyId!,
      equipmentId: body.equipmentId ?? null,
      type: body.type,
      priority: body.priority,
      date: body.date,
      windowStartHour: body.windowStartHour,
      summary: body.summary,
    });
  } catch (error) {
    undo();
    throw error;
  }
  if (fresh) {
    await put("customers", company.customers.get(job.customer.id)!);
    await put("properties", company.properties.get(propertyId!)!);
  }

  const approved: Call = {
    ...call,
    status: "Approved",
    createdJobId: job.id,
    followUpSubject: body.followUpSubject.trim(),
    followUpBody: body.followUpBody.trim(),
    reviewedBy: scope.me.displayName,
    reviewedAt: now(),
  };
  await put("calls", approved);
  complete("call");
  return describe(context, approved);
}

export async function dismissCall(context: Context, id: number) {
  mayReview(context);
  const call = open(context, id);
  if (call.status === "Approved" || call.status === "Dismissed") fail(409, `This call was already ${call.status.toLowerCase()}.`);
  const dismissed: Call = { ...call, status: "Dismissed", reviewedBy: context.scope.me.displayName, reviewedAt: now() };
  await put("calls", dismissed);
  return describe(context, dismissed);
}
