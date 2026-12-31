# Contributing

Issues and pull requests are welcome in English or Chinese.

## Report a problem

Open an issue with what you ran, what happened, and what you expected. Add the version from your `skills-lock.json` and the output of:

```bash
node .claude/skills/run-spec/scripts/tickets.ts doctor
```

Remove anything private first: this repository is public, and logs and reports often contain names, paths or ticket titles from your own project.

## Suggest a change to the process

Tell us what went wrong in real use rather than which rule to add. This repository does not add a rule for every problem. It records what happened, looks for the cause, and picks the lightest fix, which is often to delete something. The records are in [docs/observations/](docs/observations/README.md) (in Chinese).

## Send a pull request

```bash
pnpm install
pnpm verify
```

- For anything larger than a small fix, open an issue first.
- Script changes need a test that fails without the change.
- Code files carry one header comment that says what the file does and how to use it. There are no comments in the body.
- The commit check currently requires a Chinese summary and a `Role` line. You do not need to write either. Say so in the pull request, and the maintainer will reword the commits before merging.
- [AGENTS.md](AGENTS.md) holds the full rules for agents working here (in Chinese).

By contributing, you agree that your work is released under the [MIT License](LICENSE).
