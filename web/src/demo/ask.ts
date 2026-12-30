import type { AnswerDone, Citation } from "@/lib/assistant";
import type { Company } from "./company";
import { open, type Context } from "./context";
import { plain, recordings, withDates, type RecordedAnswer, type RecordedSource } from "./recordings";
import { complete } from "./state";

/** The same events the API streams (AssistantEndpoints.cs), played back from a recording. */
type AskEvent = { type: "sources"; data: Citation[] } | { type: "delta"; data: { text: string } } | { type: "done"; data: AnswerDone } | { type: "error"; data: { message: string } };

const NO_RECORDING =
  "This demo plays recorded answers, so it can't answer new questions. The real app can. Start a new conversation to try one of the suggested questions, or run Truckroll from GitHub.";

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });

/**
 * The recorded answers this person could have been given: theirs, or a colleague's when every
 * source behind it is one they may open too.
 */
async function answersFor({ company, scope }: Context) {
  const { answers } = await recordings();
  const mayOpen = ({ job, serial }: RecordedSource) => {
    if (job) return [...company.jobs.values()].some((j) => j.number === job && scope.seesJob(j));
    if (!serial) return true;
    const unit = [...company.equipment.values()].find((e) => e.serialNumber === serial);
    const customer = unit && company.customers.get(company.properties.get(unit.propertyId)!.customerId);
    return !!customer && scope.seesCustomer(customer);
  };

  const found = new Map<string, { question: string; answer: RecordedAnswer; own: boolean }>();
  for (const [key, answer] of Object.entries(answers)) {
    const [email, question] = [key.slice(0, key.indexOf(": ")), key.slice(key.indexOf(": ") + 2)];
    const own = email === scope.me.email;
    if (own || (!found.has(plain(question)) && answer.sources.every(mayOpen))) found.set(plain(question), { question, answer, own });
  }
  return found;
}

/** Four to suggest, like the real page: this person's own first, then a colleague's they may see. */
export const recordedQuestions = async () =>
  [...(await answersFor(await open())).values()]
    .sort((a, b) => Number(b.own) - Number(a.own))
    .slice(0, 4)
    .map(({ question }) => question);

export async function* playAnswer(question: string, signal: AbortSignal): AsyncGenerator<AskEvent> {
  const context = await open();
  const { company } = context;
  const recorded = (await answersFor(context)).get(plain(question))?.answer;

  await wait(500, signal);
  if (!recorded) {
    yield { type: "error", data: { message: NO_RECORDING } };
    return;
  }

  yield { type: "sources", data: recorded.sources.map((source, i) => ({ number: i + 1, record: source.document ?? source.job ?? source.serial ?? source.title, source: source.source, title: withDates(source.title), text: withDates(source.text), link: linkTo(company, source) })) };
  await wait(400, signal);

  // A few words at a time, about as fast as the model wrote it.
  const pieces = withDates(recorded.answer).match(/\S+\s*/g) ?? [];
  for (let i = 0; i < pieces.length; i += 2) {
    yield { type: "delta", data: { text: pieces.slice(i, i + 2).join("") } };
    await wait(45, signal);
  }
  yield { type: "done", data: recorded.done };
  complete("ask");
}

function linkTo(company: Company, { job, serial }: RecordedSource) {
  if (job) {
    const found = [...company.jobs.values()].find((j) => j.number === job);
    return found ? `/jobs/${found.id}` : null;
  }
  if (serial) {
    const unit = [...company.equipment.values()].find((e) => e.serialNumber === serial);
    return unit ? `/customers/${company.properties.get(unit.propertyId)!.customerId}` : null;
  }
  return null;
}
