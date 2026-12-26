# Decisions

Optional rationale for project choices. Operational docs should stay concise and link here when extra context would distract from the workflow.

Keep entries short and focused on real "why not another option?" questions.

## Frontend-Only Static App

The planner mostly serves scraped course data and runs interactive planning in the browser. A backend would add maintenance, deployment complexity, fragility, and cost without solving a current core problem.

Decision: publish static JSON files to [web/public/data/](../web/public/data/) and keep planner state in the browser.

Why it fits:

- hosting stays simple and cheap
- development, debugging, and iteration stay easier because there is no app server to operate
- searching a loaded catalog requires no server queries
- the app is less fragile to backend/network availability after static data has loaded

Tradeoffs / watchouts:

- startup loading needs care because the browser fetches many JSON files
- features that require private server-side state would need a new architecture

## Cloudflare Pages Over Vercel

The app is mostly static after build, but Vercel Edge requests consumed the free quota quickly.

Decision: host the app on Cloudflare Pages.

Why it fits:

- Cloudflare's static-asset request and bandwidth model suits a static frontend, with a generous free tier
- deployment stays aligned with the frontend-only/static architecture

Caveat (since resolved): this only holds once the site is a true static export. The original `@cloudflare/next-on-pages` setup routed every request through a Worker, so the ~400-file course-data fan-out was billed as Function requests — nearly the opposite of the static-asset model this rationale assumed. See [Static Export Over The next-on-pages Adapter](#static-export-over-the-next-on-pages-adapter).

## Static Export Over The next-on-pages Adapter

`@cloudflare/next-on-pages` (now deprecated) generated a worker-first `_routes.json` (`include: ["/*"]`, excluding only `/_next/static/*`), so nearly every request invoked the Worker. The ~400 `public/data/<year>/*.json` files eager-loaded each session were billed as Function requests, hitting ~78% of the 100k/day free limit during add-drop. Caching didn't help — the quota counts requests, not bytes, so even `304` revalidations were billed.

Decision: migrate to static export (`output: 'export'`). Cloudflare then serves assets first, so HTML, data, and images are free; only the PostHog `/x8m2k/*` proxy stays a Function.

Why it fits:

- makes the [Cloudflare Pages rationale](#cloudflare-pages-over-vercel) true — the catalog is served as static assets, not billed Function requests
- drops a deprecated dependency and the `legacy-peer-deps` workaround it required

Invariant: never route the course catalog through a Function. A `middleware.ts`, a `rewrites()`/`headers()` rule on data paths, or a dashboard misconfig would silently re-bill it at ~10× cost while the app still works. [#178](https://github.com/EagleZhen/another-cuhk-course-planner/issues/178) tracks automated guards.

Tradeoffs:

- no SSR or middleware (fine — the app is frontend-only anyway)
- `next/image` ships unoptimized (`images.unoptimized`) without a server
- the proxy moved from a `next.config` rewrite to a Function (`web/functions/x8m2k/[[path]].ts`)

## PostHog Over Vercel Analytics

Vercel Analytics was too limited for this project's free-plan analytics needs, especially around date ranges, breakdowns, and event analysis.

Decision: use PostHog for product analytics.

Why it fits:

- PostHog gives more useful ways to understand how students use planner features
- flexible breakdowns and date ranges are more useful than Vercel Analytics for current product questions

Where:

- analytics initializes in [web/src/instrumentation-client.ts](../web/src/instrumentation-client.ts)
- event helpers live in [web/src/lib/analytics.ts](../web/src/lib/analytics.ts)

## Encode PostHog Paths Behind The Proxy

Ad-block lists match PostHog's request paths (`/i/v0/e/`) on any domain, so hiding the domain wasn't enough.

Decision: `rewriteRequestPath` sends each path as one scrambled token, which the proxy decodes ([posthogProxy.ts](../web/src/lib/posthogProxy.ts)).

Not readable names instead: PostHog's servers pick the event path at runtime, and names like `/track` already match list rules.

## Keep Volatile Text Out Of Prerendered HTML

A formatted date/time in the static export is a magnet for anything that rewrites text before React hydrates — timezone drift (build renders UTC, browser renders local), iOS data detectors, page translation, extensions — and each mismatch is a hydration error (React #418). The app is prerendered but almost entirely client-rendered, so such text buys little and risks this.

Decision: keep volatile, rewritable text out of the prerendered HTML. The "Last data sync" time renders only after mount (a brief "Loading…" ships instead); its formatter is also timezone-pinned so our own output is deterministic.

Why it fits:

- removes the whole class at once — detectors and translators get nothing to act on, rather than patching each cause
- the gate looks removable but isn't; deleting it reopens React #418

Where:

- render gate in [web/src/components/CourseSearch.tsx](../web/src/components/CourseSearch.tsx), timezone pin in `formatSyncTimestamp` ([web/src/lib/courseUtils.ts](../web/src/lib/courseUtils.ts))

## Regression-First Testing

Add regression coverage at the lowest layer that can observe the failure. Use colocated Vitest tests for logic and [Playwright](../web/e2e/README.md) for browser behavior such as keyboard access, nested actions, and responsive overflow. Assert the outcome that matters, rather than mirroring the implementation; prove the test fails with the fix undone.

Automate repeatable failures with a clear expected result. Use manual review for visual hierarchy and motion quality; a passing functional test does not establish those. Add screenshot comparisons only when a stable visual baseline justifies their maintenance.

Prefer targeted coverage over retroactive full coverage. See [development checks](development.md#common-checks) for commands.

## Pin The Node Version Via .nvmrc

A lockfile that satisfied one local npm install still failed on Cloudflare's — nothing pinned which Node/npm version is authoritative, so installing cleanly locally wasn't proof the lockfile was actually complete. Cloudflare's build system also ignores `engines`/`packageManager` entirely; it only reads `NODE_VERSION` (env var, or `.nvmrc`), with npm bundled to whichever Node version is chosen.

Decision: pin Node exactly via [web/.nvmrc](../web/.nvmrc), rather than relying on Cloudflare's current default or a contributor's local version.

Why it fits:

- the only lever Cloudflare's build system respects for this
- pinned to Node 24 (Active LTS, supported to April 2028), not Cloudflare's aging default (22) or a contributor's local version, which can silently drift onto an already-EOL release

`engines.node` matches the pin: the build runs `scripts/finalize-source-maps.mts` through Node's type stripping, unavailable before 22.18, so a wider range would promise builds that cannot work.

Dependabot cannot see `.nvmrc`, so bump it by hand when a new 24.x LTS lands.

## Hold ESLint At v9

ESLint v10 removed `context.getFilename()`, which `eslint-plugin-react` still calls, so `npm run lint` crashes outright. The plugin has no v10-compatible release, and `eslint-config-next` depends on it anyway — its own `eslint: >=9.0.0` peer range overpromises.

Decision: hold `eslint` at `^9` in [web/package.json](../web/package.json).

Lift once `eslint-config-next` ships a v10-compatible `eslint-plugin-react`. Until then [dependabot.yml](../.github/dependabot.yml) ignores the major, so no PR reappears.

## Hold TypeScript Below v7

TypeScript 7 crashes `npm run lint`, because `typescript-eslint` doesn't support it yet. Everything else already works on it, and the only gain is a typecheck about a second faster.

Decision: stay below 7 for now. [dependabot.yml](../.github/dependabot.yml) skips 7 and up but still offers 6.

Lift once `typescript-eslint` lists `typescript` 7 in its peer dependencies and `eslint-config-next` uses that version. Its experimental TypeScript 7 mode doesn't count, since it still needs 6 installed.

## Leave Python Dependencies Uncapped

Dependabot updates `uv.lock` within an upper cap but never proposes widening one, so a capped release arrives as silence — `<2026.0` blocked every 2026 `tzdata` release.

Decision: no upper caps on dependencies in [pyproject.toml](../pyproject.toml). `uv.lock` pins exact versions and CI runs ruff and pytest on every pull request, so a major arrives as a PR to review rather than as nothing at all.

This is an application (`package = false`); a library, whose caps become its consumers' problem, would weigh it differently.

## Strip Unrendered Fields At Publish

Scraped course data carries fields the app doesn't render (`course_syllabus`, required/recommended readings, feedback) — some with base64-embedded images. Serving them cost roughly two-thirds of the gzipped transfer for data no one sees (~12MB → ~4MB on the wire as of mid-2026; both figures grow with each added year of data).

Decision: strip these at publish (`STRIPPED_COURSE_FIELDS` in [scripts/publish_course_data.py](../scripts/publish_course_data.py)), not at scrape. [data/](../data/) keeps the full raw data, so a field can be published again by removing it from the list once the app renders it well (see [issue #27](https://github.com/EagleZhen/another-cuhk-course-planner/issues/27)). Stripping at the publish boundary keeps the source complete while shrinking only what ships.

## Partition Course Data By Academic Year At Scrape Time

CUHK's catalog now shows 2025-26 and 2026-27 simultaneously, and will eventually drop 2025-26. Each scrape overwrites `data/<subject>.json` wholesale, so a flat layout would silently lose 2025-26 the moment CUHK stops serving it.

Decision: split each subject's courses by academic year (parsed from `term_name`) at scrape time, into `data/<year>/<subject>.json`, with dormant/no-term courses in `data/no-terms/`.

Why it fits:

- splitting at scrape, not publish, keeps `data/` itself complete and regenerable instead of flat and overwritten
- year, not term: a term freezes and thaws with its year, not on its own — splitting further would turn today's instant term switching into a network fetch, for no preservation gain
- a year freezes for free once CUHK stops serving it (a scrape only overwrites what it currently produces) — no archive step needed. `no-terms` is the exception: the subject keeps being scraped regardless, so a stale entry there has no archival meaning and is actively pruned (`partition_subject_by_year` in [scripts/data_utils.py](../scripts/data_utils.py))

## Generate Data Manifests, Keep The Default Term By Hand

The app needs subject and term indexes that stay aligned with the published yearly data. Maintaining either index by hand creates a second source of truth.

Decision: after source validation, publish generates `subjects.ts` and `terms.ts` in [web/src/lib/generated/](../web/src/lib/generated/). The default term (`DEFAULT_CURRENT_TERM` in [constants.ts](../web/src/lib/constants.ts)) stays hand-set.

Why it fits:

- validated yearly data is authoritative; using an older generated file as a validation gate would duplicate state and block expected additions
- generation runs after validation, and dry runs do not write manifests
- publish warns when either manifest changes so its Git diff remains part of data review
- which term is "current" isn't in the data — the terms aren't a timeline (Term 3/4 postgraduate; Summer, Medicine special) — so it stays a human call.
- no fallback for a stale default: it would hide the mistake and force an arbitrary pick. A test ([constants.test.ts](../web/src/lib/constants.test.ts)) fails if the default isn't a generated term.

Limitation: bump `DEFAULT_CURRENT_TERM` by hand on rollover; the test catches a stale one.

## Stamp Each Data Directory With Its Scrape Time

Each course file used to carry its own `scraped_at`. Since a scrape rewrites every file, ~90% of the files in a scrape commit differed only by that timestamp (883 of 969 in `5ff71fd8`), burying the real course changes.

Decision: drop the per-file timestamp. A full scrape writes `data/<dir>/_scraped_at.txt`, and publishing reads those into `scrape-times.ts` for the app.

Why it fits:

- one timestamp per directory instead of ~900 per scrape, so a data diff shows course changes
- **per directory, not per subject**: a scrape only writes the years CUHK still serves, so a dropped year's timestamp freezes with its data. Anything derived from per-subject times, or from the run's start, keeps advancing instead, because those subjects are still scraped for the live year — it would advertise frozen data as fresh
- full runs and resumes only: a partial scrape can't speak for the subjects it never touched, so it leaves the stamps alone. A resume stamps with the interrupted scrape's start, not its own
- a build-time constant, not another fetch: data and code deploy together, and the app already generates `subjects.ts` / `terms.ts` this way. The module stays purely derived, so deleting `generated/` and re-publishing round-trips

Watchouts:

- `schema_version` gates the file shape at publish, but stays optional in the app's Zod schema: a tab open across a deploy can fetch data from a different version, and that must degrade rather than fail to load
- freshness is not completeness — see [Data Pipeline](data-pipeline.md#freshness)
- enrollment counters still churn every scrape, so diffs are quieter, not quiet

## Record The Scrape Apart From The Run

A full scrape takes ~9 hours, so a killed one gets finished by a later run. Nothing recorded that the two were one scrape: on 2026-09-08 a run died at UGFN, a catch-up run finished the last 10 subjects, and the directories kept the previous scrape's timestamp — correctly, since neither run alone could speak for the catalog.

Decision: the progress log records `latest_full_scrape` (`started_at`, `remaining`, `directories`), and directory stamps come from it rather than from whichever run wrote them.

Why not fold it into `latest_run`, or derive it:

- a run is one invocation, a scrape is one pass over the catalog and may span several. `latest_run` is overwritten by every run, a one-subject smoke run included
- `started_at` equals the run's start only when a single run does the whole scrape — the case that never needed it
- `directories` must accumulate across the scrape's runs: one run's writes are only part of it, and walking `data/` would stamp years CUHK has dropped ([why](#stamp-each-data-directory-with-its-scrape-time))
- an empty `remaining` _is_ the finish, so no separate "completed" flag can disagree with it
- subjects leave `remaining` when attempted, not when they succeed. Otherwise one subject CUHK drops keeps every future scrape unfinished, freezing freshness with nothing to explain why — a full run with failures still stamps, and publishing still blocks on them

Limitation: `remaining` fixes the catalog as of `started_at`, so a subject CUHK adds mid-scrape waits for the next one. `--resume` warns past 24h rather than refusing — a 12-hour scrape has already drifted, so age is a matter of degree.

## Save Each Subject Immediately

A full scrape covers ~260 subjects over ~10 hours. Accumulating every course in memory until the end risks losing the entire run to one crash.

Decision: write each subject's files as soon as it finishes, then `del` its courses and force a `gc.collect()` before the next one (`scrape_all_subjects` in [scripts/cuhk_scraper.py](../scripts/cuhk_scraper.py)).

Why it fits:

- a crash costs the remaining time, not the results: finished subjects are already written, and their previous data stays valid until a later run overwrites it
- peak memory stays flat in the number of subjects instead of growing across the run
- the progress log records what each subject produced and when, which is what publishing validates against

Limitation: `--resume` skips subjects an interrupted scrape already covered, but there is no resume within a subject.

## Eager Current Year, Lazy Archived Years

`CURRENT_ACADEMIC_YEAR` (from `DEFAULT_CURRENT_TERM`) is the single knob for the live year. The app eager-loads it at startup and fetches other years only when selected; a non-live year shows a persistent "archived, for reference only" bar.

Why it fits:

- archived years are worth keeping (last year's catalog predicts next year's, which CUHK hides at rollover) but rarely opened — so fetch on demand, not upfront.
- the reference bar and one-click return keep a frozen year from being mistaken for the live one and edited by accident.
- deriving the live year from `DEFAULT_CURRENT_TERM` makes rollover a single edit that flips both the eager year and the archived set.

## Record The Catalog Status Verbatim

`availability.status` was computed from available seats and waitlist total, which is wrong wherever a full class has an open wait list — CHLT 1001 CD-LEC reads `Closed` where CUHK and CUSIS say `Wait List`. 2,429 sections share that shape.

Decision: store `uc_class_lbl_class_status` as printed, and derive nothing. An instance of [Derive Display Forms, Keep Scraped Values](#derive-display-forms-keep-scraped-values) one layer earlier — the derivation did not merely answer worse, it replaced the fact that would have exposed it.

Three simplifications it has to resist:

- **The grid's status icon is not a substitute.** SPED 2010 AP01-PRA shows the _Closed_ icon in the schedule grid while its class details page says `Wait List`. Reading the grid would cut a scrape from ~9h to minutes, so it will keep being proposed.
- **The spelling is adopted, not translated.** Upstream uses `Wait List` for the status and `waitlist` as a modifier (`Waitlist Capacity`); the app follows both, so there is no invented third form to keep in sync. Rewriting the value at publish would put a string we authored into published data looking scraped — [Where A Transformation Belongs](#where-a-transformation-belongs).
- **Nothing enumerates the allowed words.** An unrecognized one becomes a gray `Unknown` badge, not a blocked publish. The scraper logs when the status icon and the word disagree, which is where a change in CUHK's wording surfaces.

Published data is therefore mixed by year: a year CUHK still serves carries the catalog's own status, while an archived year keeps the derived one. Those cannot be corrected — CUHK no longer serves the year, and we never recorded its word, so they are unverifiable rather than known-good. A derived `Closed` in an archived year is not the fix having failed.

## Derive Display Forms, Keep Scraped Values

Instructors are scraped as "Professor CHAN Tai Man" and shown as "Prof. CHAN Tai Man". Converting once at the boundary would spare every consumer from remembering, but enrollments persist whole to `localStorage`, which would freeze whatever we parsed in every browser.

Decision: store scraped values as scraped, derive display forms where they are shown (`splitInstructorsCompact` in [courseUtils.ts](../web/src/lib/courseUtils.ts)). Keep only the source and a parser fix reaches every user on their next load — [Strip Unrendered Fields At Publish](#strip-unrendered-fields-at-publish), one layer in.

The `localStorage` freeze is this rule's cost, not its reason: a wrong abbreviation shows on screen at once, and the map grows every time CUSIS spells a title a new way — [Where A Transformation Belongs](#where-a-transformation-belongs).

Nothing enforces this: a lint rule flags only correct call sites, since reading the field to pass it into the helper is the intended use.

## Read The Cohort From The Section-Code Grammar

CUHK writes a section as `<cohort-or-dash><type-letter><index>-<COMPONENT> (<classNbr>)`. Every component except LEC adds one letter standing for itself, then an index. A leading dash is a cohort whose name is empty, not a wildcard — CUSIS pairs PHYS5330's `--LEC` only with `-L01`/`-L02`, never with `ML01`.

Decision: `cohortOf` strips the trailing `<letter><digits>` from the label. A pure function of one section code — no roots, no section-type order, no dependency on `SECTION_TYPE_CONFIG` — so a component CUHK adds later still reads correctly.

Two earlier readings failed and should not return. The label's first letter merges `AA` with `AB`. Reducing a label to whichever "root" prefixes it breaks wherever each component carries its own marker: `AF01-FLD` cannot prefix `AT01-TUT` though both are cohort A (#294).

Verified across all 36,288 sections of both years; [publish_course_data.py](../scripts/publish_course_data.py) keeps it true of new data.

## Identify By The Class Number, Not A Reconstructed Cohort

The `.ics` UID was built from cohort prefix + section type. The cohort was a lossy first-letter parse (`AE` read as `A`), and two same-type sections at the same time reconstructed the _same_ UID — a silent collision that drops an event on import (#294).

Decision: key the UID on the section's **class number**, CUHK's own per-section identity, term-unique with no collisions. A code without one means the publish gate failed, so the export raises and reports rather than inventing a UID that would collide.

The lesson behind #294: identify by what the source states, not a lossy reconstruction; and derive a value like the cohort in the browser (`cohortOf`), never persisted — same rule as [Derive Display Forms, Keep Scraped Values](#derive-display-forms-keep-scraped-values).

## Replace html-to-image With modern-screenshot

`html-to-image` read `rule.style.fontFamily`, which came back `undefined` for an `@font-face` rule on Firefox/Android and threw, killing the export. The package has not shipped since April 2025.

Decision: rasterize with `modern-screenshot` in [screenshotUtils.ts](../web/src/lib/screenshotUtils.ts) — actively released, and it reads that value through `getPropertyValue`, which always returns a string, so the crash cannot recur. Same SVG-`foreignObject` technique, so output is unchanged; `html2canvas-pro` paints to canvas itself, which would not have been.

Watch out: `skipAutoScale: true` has no counterpart and needs none — `modern-screenshot` downscales only when `maximumCanvasSize` is set, and it defaults to `0`. Setting it would blur every export without changing its size, since the capture is stretched back to the layout dimensions by `drawImage`. No test catches that.

## Thin Enrollment Information At Publish

The scraper dropped a course's attribute lines from each of its sections before the first save, to leave the teaching language. Where both levels state the same line — MUSC 3530's `Cantonese and English` — the section was stored blank: 493 sections, uncorrectable without a re-scrape ([#323](https://github.com/EagleZhen/another-cuhk-course-planner/issues/323)).

Decision: the scraper stores what the class page states, and publishing drops the lines the course repeats ([publish_course_data.py](../scripts/publish_course_data.py)).

Not at scrape — that is what [#323](https://github.com/EagleZhen/another-cuhk-course-planner/issues/323) cost, and it is why the class page's own words now reach [data/](../data/) intact.

Publish is where it landed, and by [Where A Transformation Belongs](#where-a-transformation-belongs) that is the wrong side of the line: the published `class_attributes` is no longer what the class page states, and which course lines a section repeated cannot be recovered from the file. It belongs in the browser, which already has both levels. Not moved yet — `data/` holds 2026-27's untouched values, so it costs a re-publish and a cart migration whenever we decide, and the rule is new enough to deserve a second case first.

Both `class_attributes` and `enrollment_requirement` are thinned ([#327](https://github.com/EagleZhen/another-cuhk-course-planner/issues/327)). The published fields keep CUHK's names; it is the two functions that differ, because an empty result means opposite things:

- `lines_the_class_adds` — a requirement cell is the class's own rules followed by its course's, so what is left is what the section adds. Empty means it adds nothing.
- `lines_the_class_states` — attributes say what a section is, and no class page states none. Empty would be our doing, so the class page's words stand instead.

2025-26 was thinned before its first save, so its blank sections stay blank. `class_attributes` keeps CUHK's name: sections also carry a teaching mode or an SDG-GE tag there, so calling it a language would claim more than we know.

## Save What CUSIS Errors On As Empty

A CUSIS system error can keep coming back for days, and only CUHK can fix it. Failing the subject would block every publish until then.

Decision: the term or outcome that errors retries on its own, then is saved empty. The subject is recorded as `incomplete`, with what is missing under `unavailable`. Publishing goes ahead and prints the list.

Why not:

- leave the term out: the course would vanish from a term CUSIS still lists it in
- keep the last published copy: it mixes data from different scrapes, and that copy can be wrong too (ELTU's already showed 0 sections)
- treat every bad page this way: only the system error is known to be CUHK's to fix, so any other bad page still fails the subject
- mark the gap in `data/`: it is only publishing's input, and publishing is where gaps are caught

Limitation: the data alone reads as a term with no sections. Only the progress log says why, until the app can show it.

## Where A Transformation Belongs

CUSIS gives us a cell holding `Cantonese and English` on one line and `Service Learning Course` on the next. Do we split it in the scraper, the publisher, or the browser? Same for dropping the lines a course already states, or showing `Professor CHAN` as `Prof. CHAN`.

Every value here is either CUHK's or ours, and we have to be able to tell which — so we never put our own wording where CUHK's belongs ([Record The Catalog Status Verbatim](#record-the-catalog-status-verbatim)). What each step may do to a value follows from what that step is for, and from what a mistake there costs ([Layers](data-pipeline.md#layers)).

### The scrape may not throw away what it cannot rebuild

It is the one step we cannot redo. CUHK has stopped serving 2025-26, so whatever that scrape missed is gone — [#323](https://github.com/EagleZhen/another-cuhk-course-planner/issues/323) left 493 sections blank that way.

Not "derive nothing", which the scraper does not follow: it turns HTML into text and collapses whitespace. Two of those cannot be undone, and both are open debts — descriptions become Markdown and the HTML is discarded ([#27](https://github.com/EagleZhen/another-cuhk-course-planner/issues/27)), and `clean_html_text` collapses the blank line CUSIS writes between instructor names.

### Publishing is a gate, so it may omit but never alter

The publish step exists because scraping is fragile and has no ground truth: a bad scrape must not reach production unexamined. That is what it is for. Transforming data is not.

So the line is **omission versus alteration**. [Stripping unrendered fields](#strip-unrendered-fields-at-publish) omits — every field that survives is what the scrape recorded, and `data/` keeps the rest. Publishing `["Cantonese and English", "Service Learning Course"]` where CUSIS wrote two lines alters nothing either; it records structure CUSIS marked. Rewriting `Professor CHAN` as `Prof. CHAN` alters, and so does dropping the lines a course repeats.

|                                            | did the source state it?            | where   |
| ------------------------------------------ | ----------------------------------- | ------- |
| `class_attributes` as lines                | yes — its own line breaks           | publish |
| the section code's type and cohort         | yes — its own delimiter             | publish |
| `time` as a day and two times              | yes — a day and a range in one cell | publish |
| `credits` as one or two numbers            | yes — its own delimiter             | publish |
| `Professor CHAN` → `Prof. CHAN`            | no — substitutes our word           | use     |
| merge meeting rows differing only by dates | no — our judgment of sameness       | use     |
| a meeting's year                           | no — a timed row never states it    | use     |

One limit, or this becomes "publish the page": record structure the source **marked** — delimiters, cells, rows — never structure we **infer**, like where a title ends and a name begins.

Four of those are not yet where they belong: the `class_attributes` split ([#332](https://github.com/EagleZhen/another-cuhk-course-planner/issues/332)), the `time` decomposition, the section code's parts and the `credits` range ([#331](https://github.com/EagleZhen/another-cuhk-course-planner/issues/331)) are all still read out of a string in the browser. All four wait on one obstacle: `SCHEMA_VERSION` versions the scraped and the published shape together, so a publish-only change would force a pointless re-scrape. And [thinning](#thin-enrollment-information-at-publish) sits on the wrong side of this rule: what it publishes as `class_attributes` is no longer what the class page states. Recorded rather than fixed — `data/` still holds 2026-27's untouched values, so it costs a re-publish whenever we decide.

**What publishing costs.** A cart's warning says _CUHK changed something you saved_, so a reshape of ours that trips it goes out under CUHK's name. It must not:

|  | when | example |
| --- | --- | --- |
| migrate exactly | the old snapshot determines the new value | `renameStoredClassAttributes` |
| backfill from current | it does not, but the row is still identifiable | `recordSeenSections` |
| tolerate, with a stated end | neither works | `sameText`, ended by [#332](https://github.com/EagleZhen/another-cuhk-course-planner/issues/332) |

Backfilling is what ends the tolerance in `sameDates` and `sameRequirement`: a snapshot missing either gets it from the current data on the next sync. `sameText` cannot do that — nothing identifies a snapshot as predating the line breaks — so its end had to be filed rather than coded.

### Publishing is where an assumption can still be checked

A check persists nothing, so it costs none of the above. `INSTRUCTOR_TITLE` in [courseUtils.ts](../web/src/lib/courseUtils.ts) matches `Prof`, `Dr`, `Mrs`, `Miss`, `Mr`, `Ms` and `Rev` — not `Professor`, half of all instructor names, which only sorts right because the abbreviation runs first. `Rev` got into the list because someone happened to notice it.

Warn, do not block: the list is our assumption about CUHK's data, so a surprise is theirs to produce and ours to absorb. We fail loudly on our own output and tolerate theirs.

Unless it is our last chance to notice: `unknown_credit_shapes` aborts ([#331](https://github.com/EagleZhen/another-cuhk-course-planner/issues/331)). It is stricter than `parseCredits` on purpose — an unpadded `3` the browser reads fine still stops — because nothing downstream reports a credit string we did not expect, and clearing a false alarm costs one pattern update.

### What this replaces

"Reshape at publish, reduce at use", which its own examples broke. Rebuilding is the test at the scrape, where nothing stands behind us — not at publish, where [data/](../data/) does.

Three later attempts to say when publishing is worth its cost — that it delivers agreement, that it produces a reviewable diff, that a mistake would otherwise reach a user first — were all benefits of publishing mistaken for reasons to publish. A shared helper delivers agreement; a check over the catalog delivers most of the diff. What decides it is what the gate may do: omit, never alter.
