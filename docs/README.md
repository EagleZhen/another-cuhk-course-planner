# Documentation

This directory keeps project notes for maintainers and agents. The goal is clear ownership, not exhaustive documentation.

## Start Here

- [development.md](development.md): local setup, commands, checks, and env vars
- [commit-conventions.md](commit-conventions.md): commit title types, scopes, and examples
- [issue-conventions.md](issue-conventions.md): issue types and labels
- [architecture.md](architecture.md): current system shape and key invariants
- [design.md](design.md): UI control structure, interaction principles, and design rationale
- [data-pipeline.md](data-pipeline.md): scraping, publishing, validation, logs, and data files
- [deployment.md](deployment.md): hosting, analytics, and deployment checks
- [decisions.md](decisions.md): optional rationale for project choices
- [improvements.md](improvements.md): cross-cutting known issues and architecture debt
- [components/course-search.md](components/course-search.md): CourseSearch invariants and search/filtering rationale
- [components/weekly-calendar.md](components/weekly-calendar.md): WeeklyCalendar invariants, week selection, and ICS export/undo rationale
- [components/shopping-cart.md](components/shopping-cart.md): ShoppingCart cycling constraints, meeting rows, and change detection
- [../web/README.md](../web/README.md): web package commands

## Principles

- Document why and what-breaks, not what the code visibly does.
- Keep docs concise; verify every claim against the implementation, not against other docs or memory.
- Put operational details near the workflow that uses them.
- Keep local rationale beside the behavior it explains.
- Use [decisions.md](decisions.md) as an optional appendix when rationale would distract from an operational doc.
- Prefer links to source files, logs, samples, or related docs over duplicating details.
