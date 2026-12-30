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
words of answers and call readings are the model's own, from real runs, in `recordings.json`. The
passages an answer cites are rebuilt from the sample company in the same wording. A question with
no recording gets a plain "this demo can't answer that", never an invented answer.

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
- Only what's been recorded can be asked: so far one question and one call. More need a run of the
  full stack.
- The rules exist twice. A change to scoring, licences or access in C# has to be made in
  `web/src/demo` too. `npm run e2e:demo` covers the tour, not every rule.
- Changes a visitor makes stay in their browser until midnight or **Start over**.
