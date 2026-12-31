# agent-workflow

**Skills that let coding agents carry a large piece of work from idea to pull request.**

English · [简体中文](README.zh-CN.md)

You settle the direction with one agent. It splits the work into tickets, hands them to other agents, accepts and merges what comes back, then arranges a trial run and an independent review. You get one pull request and a report.

It installs into your repository as a few agent skills. The work is written up as a GitHub issue, called a spec, and its tickets are sub-issues. You can talk to Claude Code, Codex or pi; the agents doing the work can also run in Antigravity CLI (`agy`). You choose which agent and model takes which job.

```mermaid
%%{init: {"theme": "base", "fontFamily": "Inter, -apple-system, Segoe UI, PingFang SC, Noto Sans CJK SC, Microsoft YaHei, DejaVu Sans, sans-serif", "flowchart": {"curve": "step", "nodeSpacing": 28, "rankSpacing": 46, "padding": 16, "wrappingWidth": 320}, "themeVariables": {"fontFamily": "Inter, -apple-system, Segoe UI, PingFang SC, Noto Sans CJK SC, Microsoft YaHei, DejaVu Sans, sans-serif", "fontSize": "14px", "primaryColor": "#ffffff", "primaryTextColor": "#1f1f1f", "primaryBorderColor": "#cfcbc1", "lineColor": "#b9b5ab", "clusterBkg": "#faf9f6", "clusterBorder": "#e2dfd7", "edgeLabelBackground": "#ffffff", "titleColor": "#5a5a5a"}}}%%
flowchart TB
  subgraph a["Decide first"]
    direction LR
    you1("`**You: set the direction**
    what to build, how to judge it`")
    proto("`**You: try the prototype**
    only when there is a UI`")
    plan("`**Split into tickets**
    the first batch runs end to end`")
    you1 --> proto --> plan
  end
  subgraph b["Build in batches"]
    direction LR
    work("`**Dispatch**
    several agents at once`")
    land("`**Accept and merge**
    each ticket, into the spec branch`")
    trial("`**Trial run, then review**
    on real data`")
    work --> land --> trial
    trial -. "trial run failed, or serious problems left" .-> work
  end
  subgraph c["Hand over"]
    direction LR
    rep("`**PR and report**
    what works, what is left`")
    you2("`**You: merge to main**
    or send it back`")
    rep --> you2
  end
  a --> b --> c
  classDef you fill:#e8f0fc,stroke:#2f6fd6,stroke-width:2px,color:#1f1f1f
  classDef row fill:#faf9f6,stroke:#e4e1d8,color:#6b675e
  class you1,proto,you2 you
  class a,b,c row
```

*The three blue steps wait for you; agents do the rest. They stop and ask before anything that costs money, is hard to undo, or changes the scope.*

## What it fixes

| The usual trouble | What happens here |
|---|---|
| One session writes the code and checks it, and misses its own mistakes | One agent sets direction and accepts, another writes the code, a third reviews |
| Every ticket is closed, yet the product does not work | A ticket in the first batch takes real data through the whole product, however crudely; every later batch gets a trial run before review |
| Review and rework never end | A finding has to be reproduced on the running code (risks to data and privacy are always checked), rework is reviewed only where it changed, and review ends when a round turns up nothing serious |
| The interface matches the text but not what you had in mind | You try a working prototype and approve it before any ticket is written |
| You have to keep asking how far along it is | The progress page shows it; the chat only brings decisions and results |

## Real runs

- **A film.** [*After the Rain*](https://github.com/JinhaoFang/video-studio), a 65-second animated short drawn and scored entirely in code: 37 tickets in about a day. [Spec](https://github.com/JinhaoFang/video-studio/issues/168)
- **This repository.** Version 8 of these skills was built with the skills themselves: 26 tickets in under a day. [Spec](https://github.com/JinhaoFang/agent-workflow/issues/85), [pull request](https://github.com/JinhaoFang/agent-workflow/pull/96)

Both specs are in Chinese, which brings up the main limitation:

> [!IMPORTANT]
> **Not ready for English-only teams yet.** The skills, their templates, command output, reports and progress page are written in Chinese. Some ticket fields are recognized only in Chinese: `工作类型: backend` picks the right model, while `Work type: backend` is silently ignored.

## Install

**Before you start**

- Node.js 22, version 22.20 or later, and the [GitHub CLI](https://cli.github.com/) (`gh`) 2.83 or later, logged in.
- A GitHub repository you administer. Setup adds up to four labels, allows only merge commits, and turns on deleting branches after merge. If your team squashes, agree on this first.
- The agent CLIs you plan to use, logged in. By default Codex writes and reviews code, and Claude Code reviews specs before dispatch. You can reassign any of these, with one limit: only Claude Code or pi can review specs. You need at least one of the two, or the check in step 4 fails.

**Four steps**

1. Install the skills from the root of your repository:

   ```bash
   npx skills add mattpocock/skills -a claude-code -a codex -y \
     --skill setup-matt-pocock-skills --skill grill-with-docs --skill grilling \
     --skill domain-modeling --skill to-spec --skill to-tickets \
     --skill prototype --skill code-review --skill pr
   npx skills add JinhaoFang/agent-workflow#workflow-v8.1 -a claude-code -a codex -y \
     --skill run-spec --skill setup-run-spec
   ```

2. In your agent, run `/setup-matt-pocock-skills` and choose GitHub as the issue tracker.
3. Run `/setup-run-spec`. It studies your repository, shows you drafts of the role documents and configuration, writes them once you agree, and opens a pull request for you to merge.
4. Run the self-check. You are done when the last line reads `自检结束：全部通过。` (all checks passed):

   ```bash
   node .claude/skills/run-spec/scripts/tickets.ts doctor
   ```

**Good to know**

- Keep the installed skill folders out of git until step 3 has set up `.gitignore`. After that, what gets committed is `skills-lock.json` plus the generated documents and configuration. On another machine, install the skills again.
- Slash commands are written the Claude Code way. In Codex type `$setup-run-spec`, in pi `/skill:setup-run-spec`.
- If your repository has a UI, add `--skill ui-design` to the second command. Add `--skill verification` for a repeatable way to test the real product.
- Keep `-a claude-code`, because the script paths depend on it. Drop `-a codex` only if Claude Code is the one agent you use; pi and agy need it too.
- `#workflow-v8.1` is a version tag, so your copy does not move with `main`. To upgrade, see [docs/upgrading.md](docs/upgrading.md) (in Chinese).

## Daily use

1. Talk through what you want to build: `/grill-with-docs`.
2. If it has a UI, ask for a prototype and try it until it is what you want. Then turn the plan into a spec and tickets: `/to-spec`, `/to-tickets`.
3. In a new session, say "You are the design lead. Run spec #12", where `#12` is the spec's issue number. The agent goes from picking tickets to opening the pull request. Tickets merge only into the `spec/12-…` branch; `main` is yours to merge.
4. To see progress, open <http://127.0.0.1:47185/>. The page starts by itself when the first ticket is dispatched.

![Local progress page: tickets finished at the top, recent events on the left, each seat's agent, model and status on the right](docs/assets/progress.webp)

The first two steps use Matt Pocock's skills, the last two use `run-spec`. Which agent and model takes which role is set in your own `seats.json`, by default in `~/.config/agent-workflow/`; the format is in [seats.md](.claude/skills/setup-run-spec/seats.md).

## Skills

| Skill | What it does | |
|---|---|---|
| [`run-spec`](.claude/skills/run-spec/SKILL.md) | Runs a spec: picks tickets, dispatches, accepts, merges, trial-runs, reviews, opens the PR and writes the report | Required |
| [`setup-run-spec`](.claude/skills/setup-run-spec/SKILL.md) | Connects a repository: role documents, configuration, labels | Required |
| [`ui-design`](.claude/skills/ui-design/SKILL.md) | Interface design: decides how much visual polish the screen needs, then content, emphasis and style | For repositories with a UI |
| [`verification`](.claude/skills/verification/SKILL.md) | Writes down how to start the real product, use it as a user would, and collect evidence | Optional |

## Documentation

- [Changelog](CHANGELOG.md): what changed in each version.
- [Contributing](CONTRIBUTING.md): how to report a problem or send a change.

The rest is in Chinese: [the five principles](.claude/skills/run-spec/principles.md) behind the process, the [observations](docs/observations/README.md) each rule came from, and the [documentation map](docs/README.md).

## Credits

- The writing style and ticket flow build on [Matt Pocock's skills](https://github.com/mattpocock/skills). The approach to verification borrows from pstack, a plugin in [cursor/plugins](https://github.com/cursor/plugins); see the [comparison notes](docs/research/pstack-notes.md).
- Split out of [video-studio](https://github.com/JinhaoFang/video-studio) with its history on 2026-10-31. Versions up to v3.1 were released there, and most `#` numbers in older commits refer to its issues.

## License

[MIT](LICENSE)
