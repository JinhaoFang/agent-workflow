/**
 * 单份辅助派发的共同入口：在给定工作目录启动已解析的席位，把实际记录名写回批次及评分表。
 * 临时工作区由父进程持有。作为其 fork 的工作进程时，先在本进程环境中安装，再派发。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { run as dispatchTask } from "./dispatch/run.ts";
import { registerRecordBindings } from "./scorecard-bindings.ts";
import { reportError } from "./shared.ts";
import { installWorktree } from "./worktree-preparation.ts";

export type SeatJob = { args: string[]; recordsRoot: string; manifest: string; index: number; spec?: number; tickets: number[] };

export const runSeat = (job: SeatJob, cwd: string, onHung?: () => void) => dispatchTask(job.args, cwd, {
  onHung,
  recordsRoot: job.recordsRoot,
  onRecord(name) {
    const batch = JSON.parse(readFileSync(job.manifest, "utf8"));
    batch.records[job.index] = name;
    writeFileSync(job.manifest, JSON.stringify(batch, null, 2) + "\n");
    if (job.spec !== undefined) registerRecordBindings(job.recordsRoot, job.spec, new Set(job.tickets), [name]);
  },
});

if (import.meta.main && process.channel) {
  process.once("message", async ({ job, install }: { job: SeatJob; install: string[] }) => {
    try {
      installWorktree(process.cwd(), install, process.env, "临时工作区安装命令失败");
      console.log("安装命令已完成");
      process.exitCode = await runSeat(job, process.cwd(), () => process.send!({ type: "dispatch-hung" }));
    } catch (error) { reportError(error); }
  });
}
