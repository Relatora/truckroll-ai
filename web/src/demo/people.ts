import type { CustomerDetail, CustomerListItem, CustomerPage, WarrantyState } from "@/lib/customers";
import type { Dashboard, Kpis } from "@/lib/dashboard";
import type { CreatedToken, TokenItem } from "@/lib/tokens";
import { date, dateOrNull, iso, isoOrNull, local, now, startOf, type Customer, type Days, type Equipment, type Job, type Token } from "./company";
import { byText, clamp, contains, fail, forbidden, groupBy, nextId, notFound, pageOf, words, type Context } from "./context";
import { fullName } from "./rules";
import { put } from "./state";

/** Ported from CustomerEndpoints.cs, DashboardEndpoints.cs and TokenEndpoints.cs. */

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;
const isOpen = (job: Job) => job.status !== "Completed" && job.status !== "Cancelled";

// ------------------------------------------------------------------ customers

const homesOf = ({ company }: Context, customer: Customer) => [...company.properties.values()].filter((p) => p.customerId === customer.id);

function find(context: Context, q: string | null) {
  const streets = groupBy(context.company.properties.values(), (p) => p.customerId);
  return [...context.company.customers.values()].filter(
    (c) =>
      context.scope.seesCustomer(c) &&
      words(q).every((word) => contains(c.firstName, word) || contains(c.lastName, word) || contains(c.phone, word) || (streets.get(c.id) ?? []).some((p) => contains(p.street, word))),
  );
}

const byName = (a: Customer, b: Customer) => byText(a.lastName, b.lastName) || byText(a.firstName, b.firstName);

export function listCustomers(context: Context, query: URLSearchParams): CustomerPage {
  const { company, scope } = context;
  const branch = company.branches.find((b) => b.code === query.get("branch"));
  const membership = query.get("membership");
  const jobs = groupBy([...company.jobs.values()].filter(scope.seesJob), (job) => job.customerId);
  const homes = groupBy(company.properties.values(), (p) => p.customerId);
  const units = groupBy(company.equipment.values(), (e) => e.propertyId);

  const rows = find(context, query.get("q"))
    .filter((c) => !query.get("branch") || c.branchId === branch?.id)
    .filter((c) => {
      if (membership === "active") return c.membershipStatus === "Active";
      if (membership === "lapsed") return c.membershipStatus !== null && c.membershipStatus !== "Active";
      if (membership === "none") return c.membershipStatus === null;
      return true;
    })
    .map((customer) => {
      const theirs = jobs.get(customer.id) ?? [];
      const visits = theirs.flatMap((job) => (job.completedAt === null ? [] : [job.completedAt]));
      const places = homes.get(customer.id) ?? [];
      return {
        customer,
        home: places[0],
        lastVisit: visits.length ? Math.max(...visits) : null,
        openJobs: theirs.filter(isOpen).length,
        equipment: places.reduce((sum, p) => sum + (units.get(p.id)?.length ?? 0), 0),
      };
    });

  const byLastName = (a: (typeof rows)[number], b: (typeof rows)[number]) => byText(a.customer.lastName, b.customer.lastName);
  const never = Number.NEGATIVE_INFINITY;
  rows.sort((a, b) => {
    switch (query.get("sort")) {
      case "lastVisit":
        return (a.lastVisit ?? never) === (b.lastVisit ?? never) ? byLastName(a, b) : (b.lastVisit ?? never) - (a.lastVisit ?? never);
      case "equipment":
        return b.equipment - a.equipment || byLastName(a, b);
      case "open":
        return b.openJobs - a.openJobs || byLastName(a, b);
      default:
        return byName(a.customer, b.customer);
    }
  });

  const { items, ...page } = pageOf(rows, query);
  return {
    ...page,
    items: items.map(
      ({ customer, home, lastVisit, openJobs, equipment }): CustomerListItem => ({
        id: customer.id,
        name: fullName(customer),
        phone: customer.phone,
        address: home ? `${home.street}, ${home.city}` : null,
        branchCode: company.branches.find((b) => b.id === customer.branchId)!.code,
        plan: customer.plan,
        membershipStatus: customer.membershipStatus,
        equipment,
        lastVisit: isoOrNull(lastVisit),
        openJobs,
      }),
    ),
  };
}

export function searchCustomers(context: Context, query: URLSearchParams) {
  const q = query.get("q") ?? "";
  if (q.replaceAll(" ", "").length < 2) return [];
  return find(context, q)
    .sort(byName)
    .slice(0, 8)
    .map((customer) => {
      const home = homesOf(context, customer)[0];
      return {
        id: customer.id,
        name: fullName(customer),
        address: home ? `${home.street}, ${home.city}` : null,
        branchCode: context.company.branches.find((b) => b.id === customer.branchId)!.code,
      };
    });
}

const KINDS = ["Furnace", "AirConditioner", "HeatPump", "Boiler", "WaterHeater", "TanklessWaterHeater", "Humidifier", "AirExchanger"];

function warrantyOf(unit: Equipment): WarrantyState {
  if (unit.warrantyExpiresOn === null) return "Unknown";
  return unit.warrantyExpiresOn < 0 ? "Expired" : unit.warrantyExpiresOn <= 90 ? "Expiring" : "Covered";
}

function warrantyLeft({ installedOn, warrantyExpiresOn }: Equipment) {
  if (warrantyExpiresOn === null) return null;
  const term = warrantyExpiresOn - installedOn;
  return term <= 0 ? 0 : round(clamp(warrantyExpiresOn / term, 0, 1), 3);
}

/** Birthdays passed, the way people count age. */
function ageInYears(installedOn: Days) {
  const then = local(startOf(installedOn));
  const today = new Date();
  const hadBirthday = today.getMonth() > then.getMonth() || (today.getMonth() === then.getMonth() && today.getDate() >= then.getDate());
  return today.getFullYear() - then.getFullYear() - (hadBirthday ? 0 : 1);
}

export function getCustomer(context: Context, id: number): CustomerDetail {
  const { company, scope } = context;
  const customer = company.customers.get(id);
  if (!customer || !scope.seesCustomer(customer)) return notFound();

  const branch = company.branches.find((b) => b.id === customer.branchId)!;
  const jobs = [...company.jobs.values()]
    .filter((job) => job.customerId === id && scope.seesJob(job))
    .sort((a, b) => b.windowStart - a.windowStart)
    .slice(0, 60);
  const done = jobs.filter((job) => job.status === "Completed");
  const repairs = done.filter((job) => job.type === "Repair" && job.firstTimeFix !== null);

  return {
    id: customer.id,
    firstName: customer.firstName,
    lastName: customer.lastName,
    email: customer.email,
    phone: customer.phone,
    source: customer.source,
    customerSince: iso(customer.createdAt),
    branch: { code: branch.code, name: branch.name, phone: branch.phone },
    membership: customer.plan && {
      plan: customer.plan,
      status: customer.membershipStatus!,
      startedOn: date(customer.startedOn!),
      renewsOn: date(customer.renewsOn!),
      monthlyPrice: customer.monthlyPrice!,
    },
    properties: homesOf(context, customer).map((home) => ({
      id: home.id,
      street: home.street,
      city: home.city,
      postalCode: home.postalCode,
      kind: home.kind,
      yearBuilt: home.yearBuilt,
      accessNotes: home.accessNotes,
      equipment: [...company.equipment.values()]
        .filter((unit) => unit.propertyId === home.id)
        .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))
        .map((unit) => ({
          id: unit.id,
          kind: unit.kind,
          brand: unit.brand,
          model: unit.model,
          serialNumber: unit.serialNumber,
          installedOn: date(unit.installedOn),
          ageYears: ageInYears(unit.installedOn),
          installedByUs: unit.installedByUs,
          warrantyExpiresOn: dateOrNull(unit.warrantyExpiresOn),
          warranty: warrantyOf(unit),
          warrantyLeft: warrantyLeft(unit),
          manualCode: company.manuals.find((m) => unit.model.startsWith(m.prefix))?.code ?? null,
        })),
    })),
    stats: {
      visits: done.length,
      lifetimeRevenue: round(done.reduce((sum, job) => sum + (job.invoiceTotal ?? 0), 0), 2),
      firstTimeFixRate: repairs.length ? round(repairs.filter((job) => job.firstTimeFix).length / repairs.length, 2) : null,
      openJobs: jobs.filter(isOpen).length,
    },
    timeline: jobs.map((job) => {
      const unit = job.equipmentId === null ? null : company.equipment.get(job.equipmentId)!;
      const technician = company.technicians.find((t) => t.id === job.technicianId);
      return {
        id: job.id,
        number: job.number,
        type: job.type,
        priority: job.priority,
        status: job.status,
        windowStart: iso(job.windowStart),
        windowEnd: iso(job.windowEnd),
        summary: job.summary,
        resolution: job.resolution,
        technician: technician ? fullName(technician) : null,
        invoiceTotal: job.invoiceTotal,
        firstTimeFix: job.firstTimeFix,
        equipment: unit && `${unit.brand} ${unit.model}`,
        equipmentKind: unit?.kind ?? null,
        notes: company.notes
          .filter((note) => note.jobId === job.id)
          .sort((a, b) => a.createdAt - b.createdAt)
          .map((note) => ({ author: note.author, source: note.source, body: note.body, createdAt: iso(note.createdAt) })),
      };
    }),
  };
}

// ------------------------------------------------------------------ dashboard

const MONTHS = 12;

export function dashboard({ company, scope }: Context, query: URLSearchParams): Dashboard {
  if (!scope.me.can.canSeeFinancials) forbidden();
  const days = Number(query.get("days") ?? 30);
  if (![30, 90, 365].includes(days)) fail(400, "Use 30, 90 or 365 days.");

  // Only the owner can narrow to a branch; a manager always gets their own.
  const filter = scope.me.role === "Owner" ? query.get("branch") : null;
  const branches = scope.branches.filter((b) => !filter || b.code === filter);
  const [from, to, previousFrom] = [startOf(1 - days), startOf(1), startOf(1 - 2 * days)];

  const jobs = [...company.jobs.values()].filter(scope.seesJob);
  const completed = jobs.filter((job) => job.status === "Completed" && job.completedAt !== null && job.completedAt < to);
  const dispatched = jobs.filter((job) => job.type === "Repair" && job.dispatchedAt !== null && job.dispatchedAt < to);
  const members = [...company.customers.values()].filter((c) => scope.seesCustomer(c) && c.membershipStatus !== null);

  const within = (jobs: Job[], at: "completedAt" | "dispatchedAt", start: number, end: number) => jobs.filter((job) => job[at]! >= start && job[at]! < end);
  const revenue = (jobs: Job[]) => round(jobs.reduce((sum, job) => sum + (job.invoiceTotal ?? 0), 0), 2);

  function kpis(ids: number[]): Kpis {
    const mine = completed.filter((job) => ids.includes(job.branchId));
    const sent = dispatched.filter((job) => ids.includes(job.branchId));
    const people = members.filter((c) => ids.includes(c.branchId));
    const current = within(mine, "completedAt", from, to);
    const previous = within(mine, "completedAt", previousFrom, from);
    return {
      completed: { current: current.length, previous: previous.length },
      firstTimeFix: { current: firstTimeFix(current), previous: firstTimeFix(previous) },
      revenue: { current: revenue(current), previous: revenue(previous) },
      hoursToDispatch: { current: medianHours(within(sent, "dispatchedAt", from, to)), previous: medianHours(within(sent, "dispatchedAt", previousFrom, from)) },
      members: {
        active: people.filter((c) => c.membershipStatus === "Active").length,
        lapsed: people.filter((c) => c.membershipStatus === "Lapsed").length,
        renewingSoon: people.filter((c) => c.membershipStatus === "Active" && c.renewsOn! >= 0 && c.renewsOn! <= 30).length,
      },
    };
  }

  const monthOf = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}`;
  const byMonth = groupBy(completed, (job) => `${monthOf(local(job.completedAt!))}/${job.branchId}`);
  const today = new Date();

  return {
    window: { from: date(1 - days), to: date(0), days },
    branches: branches.map(({ id, code, name }) => ({ id, code, name })),
    total: kpis(branches.map((b) => b.id)),
    byBranch: branches.map((b) => ({ code: b.code, name: b.name, kpis: kpis([b.id]) })),
    months: Array.from({ length: MONTHS }, (_, i) => {
      const month = monthOf(new Date(today.getFullYear(), today.getMonth() + 1 - MONTHS + i, 1));
      return {
        month,
        branches: branches.map((b) => {
          const theirs = byMonth.get(`${month}/${b.id}`) ?? [];
          return { code: b.code, revenue: revenue(theirs), completed: theirs.length };
        }),
      };
    }),
  };
}

function firstTimeFix(jobs: Job[]) {
  const repairs = jobs.filter((job) => job.type === "Repair" && job.firstTimeFix !== null);
  return repairs.length ? round((100 * repairs.filter((job) => job.firstTimeFix).length) / repairs.length, 1) : null;
}

function medianHours(jobs: Job[]) {
  const hours = jobs.map((job) => (job.dispatchedAt! - job.createdAt) / 60).sort((a, b) => a - b);
  if (hours.length === 0) return null;
  const middle = Math.floor(hours.length / 2);
  return round(hours.length % 2 ? hours[middle] : (hours[middle - 1] + hours[middle]) / 2, 1);
}

// ------------------------------------------------------------------ MCP tokens

const LIFETIME = 90 * 24 * 60;
/** Not a secret and it opens nothing: there's no server behind the demo to use it on. */
const NOT_A_TOKEN = "trk_demo_only_this_opens_nothing";

const describeToken = (token: Token): TokenItem => ({
  id: token.id,
  name: token.name,
  prefix: "trk_demo",
  createdAt: iso(token.createdAt),
  expiresAt: iso(token.createdAt + LIFETIME),
  lastUsedAt: null,
  revokedAt: isoOrNull(token.revokedAt),
  live: token.revokedAt === null,
});

const tokensOf = ({ company, scope }: Context) => [...company.tokens.values()].filter((token) => token.owner === scope.me.id);

export const listTokens = (context: Context) => tokensOf(context).sort((a, b) => b.id - a.id).map(describeToken);

export async function createToken(context: Context, { name }: { name: string }): Promise<CreatedToken> {
  const trimmed = name?.trim() ?? "";
  if (!trimmed || trimmed.length > 60) fail(400, 'Name the token after where you\'ll use it, like "Work laptop" (up to 60 characters).');
  if (tokensOf(context).filter((t) => t.revokedAt === null).length >= 10) fail(400, "You already have 10 live tokens. Revoke one you no longer use first.");
  const token: Token = { id: nextId(context.company.tokens), owner: context.scope.me.id, name: trimmed, createdAt: now(), revokedAt: null };
  await put("tokens", token);
  return { item: describeToken(token), token: NOT_A_TOKEN };
}

export async function revokeToken(context: Context, id: number) {
  const token = tokensOf(context).find((t) => t.id === id) ?? notFound();
  const revoked = { ...token, revokedAt: token.revokedAt ?? now() };
  await put("tokens", revoked);
  return describeToken(revoked);
}
