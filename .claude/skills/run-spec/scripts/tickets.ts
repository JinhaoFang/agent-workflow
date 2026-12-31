/**
 * Designer-only ticket CLI: run `node .claude/skills/run-spec/scripts/tickets.ts
 * <frontier|link|review-spec|dispatch|run|slots|verify|land|accept|review|pr-check|cleanup|doctor|report-check>
 * --help` from a clone.
 * Register each command once; modules provide help, options, required/optional
 * numeric positional counts, optional raw `--` passthrough and a handler.
 * Shared helpers load optional configuration defaults/sources; restricted seats
 * limit tools, disable MCP/session persistence and report structured usage.
 * Shared parsing and diagnostics dispatch commands locally so
 * copying this skill needs no repository helpers or dependencies.
 */
import { progressCommand } from "./progress/server.ts";
import { cleanupCommand } from "./cleanup.ts";
import { scorecardCommand } from "./scorecard.ts";
import { landCommand } from "./land.ts";
import { verifyCommand } from "./verify.ts";
import { prCheckCommand } from "./pr-check.ts";
import { dispatchCommand } from "./dispatch.ts";
import { frontierCommand } from "./frontier.ts";
import { linkCommand } from "./link.ts";
import { acceptCommand } from "./accept.ts";
import { doctorCommand } from "./doctor.ts";
import { reviewCommand } from "./review.ts";
import { reviewSpecCommand } from "./review-spec.ts";
import { slotsCommand } from "./slots.ts";
import { runCommand } from "./run.ts";
import { probeTestsCommand } from "./probe-tests.ts";
import { reportCheckCommand } from "./report-check.ts";
import { reportError, runCommands, type Command } from "./shared.ts";

const commands: Record<string, Command> = {
  progress: progressCommand,
  doctor: doctorCommand,
  scorecard: scorecardCommand,
  cleanup: cleanupCommand,
  land: landCommand,
  verify: verifyCommand,
  "pr-check": prCheckCommand,
  dispatch: dispatchCommand,
  slots: slotsCommand,
  frontier: frontierCommand,
  link: linkCommand,
  accept: acceptCommand,
  review: reviewCommand,
  "review-spec": reviewSpecCommand,
  run: runCommand,
  "probe-tests": probeTestsCommand,
  "report-check": reportCheckCommand,
};

try {
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX"]) delete process.env[key];
  await runCommands(commands);
} catch (error) {
  reportError(error);
}
