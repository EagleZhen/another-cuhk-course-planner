# Issue Conventions

Each fact about an issue has one home:

| Fact                   | Home                            |
| ---------------------- | ------------------------------- |
| Kind of work           | Issue type                      |
| Part of the app        | Scope label                     |
| What must happen first | Blocked-by relationship         |
| Parts of a larger task | Sub-issues                      |
| How much it matters    | Priority in the private project |

Titles are plain sentence case, with code names in backticks and no `[scope]` prefix.

## Types

Pick by the work the issue describes:

| Type     | Meaning                                    | Usual commit                           |
| -------- | ------------------------------------------ | -------------------------------------- |
| Bug      | Something is wrong, visual defects too     | `fix`                                  |
| Feature  | The app or pipeline does something new     | `feat`                                 |
| Polish   | Same behavior, looks, feels or runs better | `style`, `perf`                        |
| Refactor | Same behavior, cleaner code                | `refactor`                             |
| Chore    | Maintenance, docs, tests, tooling          | `chore`, `docs`, `test`, `build`, `ci` |

Real data the app mishandles, however rare, is a Bug; put the sample (course code, screenshot, error report) in the body.

## Labels

Issues carry only scope labels; the other labels are archived. Name scope labels exactly as the scopes in [commit-conventions.md](commit-conventions.md). Use the scope the fixing commit would take; omit the label when it would take none. Create the label the first time a scope needs one.
