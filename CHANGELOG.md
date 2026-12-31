# Changelog

Each version is a `workflow-v<N>` tag. Upgrade steps are in [docs/upgrading.md](docs/upgrading.md), and the reason behind each change is in the [observations](docs/observations/README.md). Those documents and the linked reports are in Chinese.

## Unreleased

- Fixed: the ticket conventions template now allows trial-run results in spec comments, as `run-spec` requires.

## workflow-v8.1 (2026-12-31)

- **One real action in a prototype**: when a product relies on agents, a real agent carries out the action the user cares about most, on whatever the user asks at that moment. The rest may be preset.
- **Trying out a product without a spec**: before each round, agree with the user which action they will try afterwards and what they will judge it by.
- Fixed: `land` moved the same file twice and then stopped with "file does not exist".
- Fixed: `accept` failed on dispatch logs longer than about 500 million characters.
- Fixed: the setup instructions left out `/setup-matt-pocock-skills`, and did not say which skills to install or for which agents. The template no longer claims that `doctor` checks logins. Setup now creates the `ready-for-human` label, which `doctor` requires.
- Docs: new README in English and Chinese, MIT license, contributing guide. The changelog, upgrade steps and observations each have their own place. Private repositories are referred to by code names.

## workflow-v8 (2026-12-31)

Based on a month of real use in two engineering repositories. [Report](docs/reports/spec-85-trial-and-review-exit.html)

- **Trial run before review**: after each batch is merged, real data goes through the target scenario from the real entry point.
- **Review has an exit**: a finding counts only if it can be reproduced, rework is checked only where it changed, and it stops when nothing serious is new.
- **Prototype before tickets**: for new pages and large redesigns, you try a working prototype and approve it before anything is dispatched.
- **The first batch runs end to end**: one of its tickets takes a thin path through the whole product.
- **Progress page**: starts locally on dispatch, one address for all your repositories.
- `land` can take several tickets and verify them once. A dispatch that hangs ends by itself. `run --ref` does reviews and trial runs in a temporary worktree.
- New optional skill `ui-design`. New command `probe-tests`, which breaks code at random places to see whether the tests notice.
- The scripts are a third larger than in v7.

## workflow-v7 (2026-11-16)

Removals only. [Report](docs/reports/spec-74-subtract.html)

- Removed `watch` and its seat, subagent usage and batch folding in the scorecard, text spec ids, and `review --session`.
- Fixed `run` rejecting absolute paths, and `report-check` shutting down unreliably on GitHub Actions.

## workflow-v6 (2026-11-15)

- agy is the fourth supported agent. [Report](docs/reports/spec-50-agy-integration.html)
- Reports have a collapsible outline and tabs, and compare time and usage in charts. [Report](docs/reports/spec-51-report-v6.html)
- The scorecard counts correctly across midnight, after an interruption, and when there is only a main session.

## workflow-v5 (2026-11-06)

- **Roles no longer depend on one tool**: agent and model are set per seat and work type, with a built-in dispatcher for Codex, Claude Code and pi. [Report](docs/reports/spec-22-agent-seats.html)
- New `report-check` command and optional `verification` skill. [Report](docs/reports/spec-23-verification.html)
- Corrected authorization limits and usage counts after a full audit. The review before dispatch became the user's choice. [Report](docs/reports/spec-16-workflow-v5.html)

## workflow-v4 (2026-10-31)

The first version after the split from video-studio. [Report](docs/reports/spec-2-workflow-v4.html)

- The rules were condensed into five principles.
- Layered testing: related tests while developing, full verification on merge.
- New verification ledger and scorecard, and a rebuilt report template.

## Earlier versions

Released in [video-studio](https://github.com/JinhaoFang/video-studio). Both repositories carry the same tags with the same content.

- **workflow-v3.1** (2026-10-31): verification environment and queue, `accept` checks commits, goals are re-measured at the end. [Report](docs/reports/spec-94-workflow-v3-1.html), [evaluation](docs/reports/workflow-v3-1-evaluation.html)
- **workflow-v3** (2026-10-29): dispatch queue and resume; new `verify`, `pr-check`, `watch` and `review-spec`. [Report](docs/reports/spec-77-workflow-v3.html)
- **workflow-v2** (2026-10-21): `setup-run-spec` studies the target repository and generates role documents from templates.
- **workflow-v1** (2026-10-15): the first stable version. [Skill](docs/reports/spec-17-run-spec.html), [installation](docs/reports/spec-37-run-spec-install.html), [script hardening](docs/reports/spec-54-script-hardening.html)
