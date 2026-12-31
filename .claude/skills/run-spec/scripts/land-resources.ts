/**
 * 批量 land 与 cleanup 按同一日志键定位临时资源，用只读 update-ref 事务互斥。
 * 发布后的工作区只往主工作区补验收产物；不覆盖已有条目。其余忽略文件沿用
 * 工单保留策略，归首张工单，cleanup 无需猜测保留目录属于哪个 spec。
 */
import { spawn } from "node:child_process";
import { cpSync, lstatSync, mkdirSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { createInterface } from "node:readline";
import { keepIgnoredArtifacts } from "./ignored-artifacts.ts";
import { CheckFailure, type DispatchConfig } from "./shared.ts";

export const batchResources = (root: string, key: string) => ({
  stage: `${root}.worktrees/.land-${key.slice(0, 16)}`, pin: `refs/run-spec-land/${key}`,
});

export const withBatchLock = async (root: string, run: () => void | Promise<void>) => {
  const child = spawn("git", ["update-ref", "--stdin"], { cwd: root, stdio: ["pipe", "pipe", "inherit"] });
  const closed = new Promise<void>((done, fail) => { child.once("error", fail); child.once("close", () => done()); });
  const lines = createInterface({ input: child.stdout });
  child.stdin.on("error", () => {});
  child.stdin.write("start\nverify refs/run-spec-land/batch-owner\nprepare\n");
  try {
    for await (const line of lines) if (line === "prepare: ok") return await run();
    throw new CheckFailure("未能独占批量工作区；请等正在运行的批量 land 或 cleanup 结束后重跑");
  } finally {
    child.stdin.end();
    await closed;
  }
};

export const recoverStage = (config: DispatchConfig, root: string, stage: string, spec: number, first: number, published: boolean, dryRun = false) => {
  const qa = join(config.acceptanceRoot, `spec-${spec}`).split(sep).join("/");
  const kept = `${root}.worktrees/.kept/${first}`;
  keepIgnoredArtifacts(stage, config.symlinkDirectories, kept, dryRun, [], config.disposableIgnored, [".codex-runs", qa], (file) => {
    if (!published || !(file === qa || file.startsWith(`${qa}/`))) return false;
    const path = file.replace(/\/$/, "");
    const target = join(root, path);
    try {
      for (let parent = dirname(target); parent !== root; parent = dirname(parent)) {
        const entry = lstatSync(parent, { throwIfNoEntry: false });
        if (entry && !entry.isDirectory()) throw new Error(`父路径不是目录：${parent}`);
      }
      if (lstatSync(target, { throwIfNoEntry: false })) throw new Error("主工作区已有同名条目");
      if (!dryRun) {
        mkdirSync(dirname(target), { recursive: true });
        cpSync(join(stage, path), target, { force: false, errorOnExist: true, verbatimSymlinks: true, recursive: true });
      }
      console.log(`${dryRun ? "将收回" : "已收回"}批量验收产物：${target}`);
      return true;
    } catch (error) {
      console.log(`批量验收产物不覆盖主工作区，另存到 ${join(kept, path)}（${(error as Error).message}）`);
      return false;
    }
  });
};
