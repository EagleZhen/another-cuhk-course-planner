# Agent Notes

## Next.js

This is not the Next.js you know. This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant version-matched guide in `web/node_modules/next/dist/docs/` before writing any code, and heed deprecation notices.

Next.js recreates `web/AGENTS.md` with this warning, and a `web/CLAUDE.md` pointing at it, on any agent-run `next dev`; `agentRules: false` in `web/next.config.ts` turns that off in favour of this section.

## Project Docs

- `README.md`: overview and repo map
- `docs/README.md`: documentation map (start here for project docs)
- `docs/design.md`: read before changing UI primitives or interaction styling
- `docs/commit-conventions.md`: required types and scopes; read before proposing or creating a commit title or PR
- `docs/issue-conventions.md`: issue types and labels; read before filing or editing an issue

## Working Style

Use judgment. Refactor when it improves clarity, maintainability, or correctness, and challenge assumptions when there is a clear technical reason — explain the tradeoff briefly.

### Changing Code

Before designing a shared abstraction, inspect consumers and related implementations, including deferred ones. Identify what should stay shared or separate; mark uninspected cases as unknown. Repeated overrides are a reason to reassess the abstraction, not add another layer.

Separate behavior-preserving refactors from visual redesign. Before a broad UI migration, trial contrasting consumers against their original appearance and behavior, including nested controls and keyboard access. Review that trial before extending it; preserve intentional differences unless a change is agreed.

Build a producer only together with its consumer. A computed value nothing reads hides that the feature was never finished, and a validation that cannot fail is the same thing wearing a safety vest.

Tolerate malformed values from outside our control — scraped HTML, a hand-edited file — but let a missing key from our own output raise. Degrading quietly on what we wrote ourselves hides the break for months.

Check whether the source states a value before computing one. A derived value stored beside scraped ones looks exactly like them, and can never be checked afterwards.

Record a value at every level the source states it. Keep one and assume the rest agree, and nobody can ever check.

Give a parser defaults a real value could never take. Empty strings that become zero turn a failed fetch into a plausible record.

Name a function for the scope it operates on, and fix the name in the change that notices the gap. A wrong name outlives whoever still remembers which half was right.

The scrape may not throw away what it cannot rebuild, and may not derive before it records. It is the one step we cannot redo; everything after it is fixed by publishing again.

Publishing is a gate against a fragile scrape: it may omit, and may record structure the source itself marked — a delimiter it wrote, a compound it built — but it may never change what a field says. Omit what the app never renders, and leave everything we decide ourselves to the browser, where changing our mind costs no migration. See [Where A Transformation Belongs](docs/decisions.md#where-a-transformation-belongs).

For generated or tool-managed files, prefer commands over manual edits.

### Tests and Checks

Run checks proportional to the change. Avoid full scrapes or full builds unless they are relevant, requested, or needed.

Passing static or functional checks does not establish visual preservation. Have the user review changed UI states on desktop and touch, including hover, press, selection, and focus; report anything unchecked before calling it ready.

Confirm each new test fails with its change undone, and each new guard fires on data it should reject. A guard that passes on a known break is checking something other than its name claims.

When a change adds a limit or threshold, test both sides: that it stops past the limit, and that normal work still happens below it. A one-sided test stays green against a badly wrong limit.

Where one module hands data to another, test the seam with the real producer. Hand-building the input tests the consumer against a fiction, and stays green while the two drift apart.

A gate needs at least one check on its result, not only on the shape of its input. Shape checks share the assumptions of the code they protect, so they stay green when those assumptions are wrong.

### Docs

When writing or editing docs, verify each claim against the current implementation — not against other docs, CLAUDE.md history, or memory. A wrong claim is worse than a missing one.

When changing code, check whether a doc in `docs/` describes the affected behavior and update it in the same change.

### Deferred Work

`TODO(#N):` marks deferred work with a filed issue; a bare `TODO:` is an unfiled note. When editing near one, mention it, and propose the fix if it is small or blocking — as its own commit, never folded into the current diff. Don't act unasked.

When filing an issue for deferred work, add the marker in the same change, at every site a future editor would have to understand it from. Skip it when the issue is repo-wide rather than localized — a marker on each of a hundred call sites is noise, not a pointer.

Remove the marker when closing its issue (grep for its number). Pointers to closed issues train readers to ignore markers.
