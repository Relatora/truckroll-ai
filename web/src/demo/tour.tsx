"use client";

import { ArrowRight, Check, Code2, RotateCcw } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useHydrated } from "@/lib/use-hydrated";
import { cn } from "@/lib/utils";
import { Coach, type Hint } from "./coach";
import { complete, noStepsDone, openCompany, setUser, signedInAs, START_USER, startOver, stepsDone, subscribe, type StepId } from "./state";

const REPO = "https://github.com/Relatora/truckroll-ai";

const STEPS: { id: StepId; title: string; path: string }[] = [
  { id: "assign", title: "Send someone to the emergency", path: "/dispatch" },
  { id: "rank", title: "See who the rules would send, and why", path: "/jobs" },
  { id: "ask", title: "Ask the assistant a question", path: "/assistant" },
  { id: "call", title: "Turn a phone call into a job", path: "/calls" },
];

/** Each step opens on the thing it's about, not just the page. */
async function addressOf(step: StepId) {
  if (step === "assign") return "/dispatch";
  if (step === "ask") return "/assistant";
  if (step === "call") return "/calls?call=1";
  const { jobs } = await openCompany();
  const emergency = [...jobs.values()].find((job) => job.priority === "Emergency" && job.windowStart >= 0 && job.status !== "Completed" && job.status !== "Cancelled");
  return emergency ? `/jobs/${emergency.id}` : "/jobs";
}

const nobody = () => null;
const PROGRESS = "tour-progress";

/** A full page load, so nothing cached for the last person, or before starting over, stays. */
function openAfresh(address: string) {
  window.location.href = new URL(address, window.location.origin).href;
}

/**
 * The frame around the free demo: what this is, four things to try, and a bubble that points at
 * the next thing to press, on the sign-in screen above all.
 */
export function Tour() {
  const pathname = usePathname();
  const router = useRouter();
  const hydrated = useHydrated();
  const done = useSyncExternalStore(subscribe, stepsDone, noStepsDone);
  const user = useSyncExternalStore(subscribe, signedInAs, nobody);
  const next = STEPS.find((step) => !done.includes(step.id));

  async function go(step: StepId) {
    const address = await addressOf(step);
    if (signedInAs() === START_USER) return router.push(address);
    // The steps are a dispatcher's morning.
    setUser(START_USER);
    openAfresh(address);
  }

  // A tick on its own is easy to miss, so say what's done and offer what's next.
  const seen = useRef<number | null>(null);
  const announce = useRef((count: number) => void count);
  useEffect(() => {
    announce.current = (count) => {
      if (!next) return void toast.success("That's all four.", { description: "Look around, or sign out and try it as someone else.", duration: 8000, id: PROGRESS });
      toast.success(`${count} of ${STEPS.length} done`, { description: `Next: ${next.title}`, duration: 12_000, id: PROGRESS, action: { label: "Next", onClick: () => void go(next.id) } });
    };
  });
  useEffect(() => {
    if (!hydrated) return;
    const more = seen.current !== null && done.length > seen.current;
    seen.current = done.length;
    if (!more) return;
    // After the app's own "Assigned" or "Booked", so this one lands on top.
    const timer = setTimeout(() => announce.current(done.length), 900);
    return () => clearTimeout(timer);
  }, [done.length, hydrated]);

  // "Next: ..." has nothing to say once they're there.
  useEffect(() => () => void toast.dismiss(PROGRESS), [pathname]);

  if (pathname === "/") return null; // The landing page explains itself.

  const signedIn = hydrated && user !== null && pathname !== "/sign-in";
  return (
    <>
      <aside aria-label="About this demo" className="relative z-[35] bg-[#0e1526] text-white dark:border-b dark:border-white/10">
        <div className="flex items-center gap-x-4 gap-y-1 px-4 py-2 text-sm md:px-8">
          <p className="mr-auto leading-snug">
            <span className="font-semibold">Demo with sample data.</span> <span className="text-white/75">AI answers are recorded.</span>
          </p>
          <button
            type="button"
            onClick={() => {
              startOver();
              openAfresh("/dispatch");
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-medium text-white/85 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-3 focus-visible:ring-white/50"
          >
            <RotateCcw className="size-3.5" aria-hidden /> Start over
          </button>
          <a href={REPO} className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-medium text-white/85 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-3 focus-visible:ring-white/50">
            <Code2 className="size-3.5" aria-hidden /> <span className="max-sm:sr-only">See the code</span>
          </a>
        </div>

        {signedIn && (
          <nav aria-label="Four things to try" className="border-t border-white/10 px-4 py-2 md:px-8">
            <ol className="flex gap-1 md:flex-wrap lg:gap-2">
              {STEPS.map((step, i) => {
                const ticked = done.includes(step.id);
                const isNext = step === next;
                return (
                  // On a phone only the next one shows: the board needs the room.
                  <li key={step.id} className={cn("max-md:hidden", isNext && "max-md:block max-md:w-full")}>
                    <button
                      type="button"
                      onClick={() => void go(step.id)}
                      data-tour-next={isNext || undefined}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-full py-1.5 pr-3 pl-1.5 text-left text-sm md:max-lg:text-[0.8rem] outline-none transition-colors focus-visible:ring-3 focus-visible:ring-white/50",
                        isNext ? "bg-white/15 font-semibold hover:bg-white/25" : "text-white/75 hover:bg-white/10 hover:text-white",
                      )}
                    >
                      <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold", ticked ? "bg-emerald-500 text-[#0e1526]" : isNext ? "bg-white text-[#0e1526]" : "bg-white/15")}>
                        {ticked ? <Check className="size-3.5" aria-hidden /> : i + 1}
                      </span>
                      <span className="flex-1">{step.title}</span>
                      {ticked && <span className="sr-only">(done)</span>}
                      {isNext && <ArrowRight className="size-3.5 md:hidden" aria-hidden />}
                    </button>
                  </li>
                );
              })}
              {!next && <li className="py-1.5 text-sm text-white/75 md:hidden">All four done. Have a look around.</li>}
            </ol>
            {user !== START_USER && next && <p className="mt-1 text-xs text-white/65">These are a dispatcher&apos;s jobs, so choosing one signs you in as Alex.</p>}
          </nav>
        )}
      </aside>
      {hydrated && <Bubbles key={pathname} pathname={pathname} done={done} user={user} />}
    </>
  );
}

const find = (selector: string) => () => document.querySelector<HTMLElement>(selector);
const button = (label: string) => () => [...document.querySelectorAll<HTMLButtonElement>("main button")].find((b) => !b.disabled && b.textContent?.trim().startsWith(label)) ?? null;

/** The person cards while nobody's picked; then the button that signs them in. */
const ALEX = 'button[aria-label^="Use Alex Romero"]';
const readyToSignIn = find("main form button[type=submit]:not(:disabled)");

const SIGN_IN: Hint[] = [
  { id: "sign-in", target: readyToSignIn, text: "Now press Sign in.", places: ["below", "above"], scroll: true },
  {
    id: "pick",
    target: () => (document.querySelector("main button[aria-pressed=true]") || readyToSignIn() ? null : document.querySelector<HTMLElement>(ALEX)),
    text: "Start here: pick Alex, the dispatcher. It fills in the email and password for you.",
    places: ["right", "left", "below", "above"],
    scroll: true,
  },
];

const ON_PAGE: Record<StepId, Hint[]> = {
  assign: [
    {
      id: "assign",
      target: find('[aria-label="Waiting lane"] button.bg-ember'),
      text: "This emergency has no one yet. Drag it onto Nadia's lane, or press it and pick Nadia.",
      touchText: "This emergency has no one yet. Tap it, then pick Nadia.",
      places: ["above", "below"],
      scroll: true,
    },
  ],
  rank: [
    {
      id: "rank",
      target: find("#who-should-go"),
      text: "The rules rank everyone who's licensed and free, and say why. Open \"Why not the others\" to see who can't go.",
      places: ["above", "below"],
      scroll: true,
      confirm: "Got it",
      onClose: () => complete("rank"),
    },
  ],
  ask: [{ id: "ask", target: button("What did we install"), text: "Pick this one. The answer numbers every claim back to its source.", places: ["below", "above"], scroll: true }],
  call: [
    { id: "approve", target: button("Approve"), text: "Check what it understood, then approve it. Nothing is booked until you do.", places: ["above", "below"] },
    { id: "analyse", target: button("Analyse the call"), text: "Let it read Priya's call and draft the job.", places: ["right", "below", "above"], scroll: true },
  ],
};

function Bubbles({ pathname, done, user }: { pathname: string; done: StepId[]; user: string | null }) {
  const [closed, setClosed] = useState<string[]>([]);

  let hints: Hint[] = [];
  if (pathname === "/sign-in") hints = SIGN_IN;
  else if (user !== null) {
    const step = STEPS.find(({ path }) => pathname === path || (path === "/jobs" && pathname.startsWith("/jobs/")));
    if (step && !done.includes(step.id)) hints = ON_PAGE[step.id];
    else if (pathname === "/dashboard" && user === START_USER && done.length === 0) hints = [{ id: "start", target: find("[data-tour-next]"), text: "Start with this one.", places: ["below"] }];
  }

  return (
    <Coach
      hints={hints.filter((hint) => !closed.includes(hint.id))}
      onClose={(hint) => {
        setClosed((all) => [...all, hint.id]);
        hint.onClose?.();
      }}
    />
  );
}
