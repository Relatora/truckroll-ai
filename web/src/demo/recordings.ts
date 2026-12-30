import type { AnswerDone, PassageSource } from "@/lib/assistant";
import type { EquipmentKind, JobPriority, JobType } from "@/lib/customers";
import { local, startOf } from "./company";

/**
 * What the real model said, copied from runs of the full stack: the words of every answer, and of
 * every call's summary and follow-up, are the model's own. The passages an answer cites are rebuilt
 * from company.json in PassageBuilder.cs's wording. Add to it only from a real run. Job and equipment dates are stored as {{day:-120}}, days from
 * today, because the demo company moves with the calendar and its answers have to move with it.
 */

export type RecordedSource = {
  source: PassageSource;
  title: string;
  text: string;
  /** What the citation opens: a job by its number, or the home of a unit by its serial number. */
  job?: string;
  serial?: string;
  document?: string;
};
export type RecordedAnswer = { sources: RecordedSource[]; answer: string; done: AnswerDone };

/** The model's reading of a call, before the company's rules are applied to it (CallAnalysis.cs). */
export type RecordedReading = {
  model: string;
  attempts: number;
  summary: string;
  callerName: string;
  street: string | null;
  callerEmail: string | null;
  newCustomer: boolean;
  jobType: JobType;
  priority: JobPriority;
  equipment: EquipmentKind | null;
  symptoms: string;
  windowDay: string | null;
  windowStartHour: number | null;
  safetyConcern: boolean;
  followUpSubject: string;
  followUpBody: string;
};

export type RecordedSentence = { signature: string; sentence: string };

export type Recordings = {
  model: string;
  /** By "email: question". Two people can get different answers: each only sees their own branch. */
  answers: Record<string, RecordedAnswer>;
  /** By the call's id in company.json. */
  calls: Record<string, RecordedReading>;
  /** By "job number: technician". Used only while the facts it was written about still hold. */
  sentences: Record<string, RecordedSentence>;
};

let loaded: Promise<Recordings> | null = null;
export const recordings = () => (loaded ??= import("./recordings.json").then((file) => file.default as unknown as Recordings));

export const withDates = (text: string) =>
  text.replace(/\{\{day:(-?\d+)\}\}/g, (_, days) => local(startOf(Number(days))).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }));

export const plain = (question: string) => question.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
