# ADR-012: Run the online demo entirely in the visitor's browser

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

People want to click around Truckroll without installing it. The full stack needs MySQL, Redis,
Kafka, an API and a 7B model, which means a server bill, upkeep, and strangers running up model
usage. The demo has to cost nothing to keep online.

## Decision

**A build flag swaps the server for the browser.** With `NEXT_PUBLIC_DEMO=1`, `api()` and `ask()`
call `web/src/demo` instead of the network. The screens are the real ones. A normal build doesn't
load any of it.

**Rules run; only the model is recorded.** Access scopes, licence checks, clashes, the dispatch
ranking, customer matching and the gas-safety rule are ported to TypeScript and run live. The
words of answers and call readings are the model's own, in `recordings.json`. A question with no
recording gets a plain "this demo can't answer that", never an invented answer.

**The recordings are unedited, and picked.** The first answer, about 14 Maple St, and Priya's call
came from the full stack. The rest came from the same model (`qwen2.5:7b`) through Truckroll's own
prompts, checks and settings, called directly, with a script that follows `KnowledgeSearch.cs`
choosing the passages. For 56 of the 61 questions in `evals/results.md` it put the first right
passage at the same rank in hybrid mode, so a full run may cite something else now and then. Answers
that got a fact wrong or claimed more than their sources do, and call readings that
`evals/extraction.json` would fail, were left out. So the demo shows what good output looks like, not how often it
happens. The passages an answer cites are stored with it.

**The company comes from the seed generator.** `tools/Truckroll.DemoExport` writes
`web/src/demo/company.json` from the same generator and seed as the database. Times are stored
relative to today, so the board is always this morning's.

```
dotnet run --project tools/Truckroll.DemoExport -c Release -- web/src/demo/company.json 2026-12-29
```

**The tour points at the next thing to press.** Four steps, each finished by doing it, and a bubble
on the sign-in screen. `?theme=light` or `?theme=dark` opens the demo in the mode the visitor came
from.

## Consequences

- Hosting is the Next.js app alone, with no database, API or model behind it, and one visitor
  can't affect another.
- Only what's been recorded can be asked: a few questions for each person, and some of the calls.
- The rules exist twice. A change to scoring, licences or access in C# has to be made in
  `web/src/demo` too. `npm run e2e:demo` covers the tour, not every rule.
- Changes a visitor makes stay in their browser until midnight or **Start over**.
