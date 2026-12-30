/**
 * run --ref 的短命工作区。每份独占一个新目录，父进程负责回收，安装与派发在可中断的工作进程中执行。
 * 只复制验收目录中的普通文件及目录，不跟随链接；同名文件独占另存，不覆盖并发写入或旧证据。
 */
import { fork, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { commandText } from "./dispatch/watchdog.ts";
import { disposableFiles } from "./ignored-artifacts.ts";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import type { SeatJob } from "./run-seat.ts";
import { git, verificationEnvironment, type DispatchConfig } from "./shared.ts";
import { connectLinks, planLinks } from "./worktree-preparation.ts";

const directory = (root: string, path: string, create: boolean) => {
  let current = root;
  for (const part of relative(root, path).split(sep).filter(Boolean)) {
    current = join(current, part);
    if (create) mkdirSync(current, { recursive: true });
    const entry = lstatSync(current, { throwIfNoEntry: false });
    if (!entry) return false;
    if (!entry.isDirectory()) throw new Error(`需要真实目录，不能经过文件或软链接：${current}`);
  }
  return true;
};

const discardedArtifacts = (root: string, source: string, patterns: string[]) => {
  if (!patterns.length) return new Set<string>();
  const entries = readdirSync(source, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() || entry.isDirectory())
    .map(entry => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/") + (entry.isDirectory() ? "/" : ""));
  const discarded = disposableFiles(entries, patterns);
  for (const name of entries) {
    if (discarded.has(name)) continue;
    for (let parent = posix.dirname(name); parent !== "."; parent = posix.dirname(parent)) discarded.delete(`${parent}/`);
  }
  return discarded;
};

const copyArtifacts = (root: string, source: string, destination: string, discarded: Set<string>) => {
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    if (discarded.has(relative(root, from).split(sep).join("/") + (entry.isDirectory() ? "/" : ""))) continue;
    if (!entry.isDirectory() && !entry.isFile()) {
      console.log(`跳过非普通验收产物：${from}`);
      continue;
    }
    for (let suffix = 1; ; suffix++) {
      const target = join(destination, suffix === 1 ? entry.name : `${entry.name}.${suffix}`);
      try {
        if (entry.isDirectory()) mkdirSync(target);
        else copyFileSync(from, target, constants.COPYFILE_EXCL);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        if (!entry.isDirectory() || !lstatSync(target).isDirectory()) continue;
      }
      if (suffix !== 1) console.log(`同名验收产物另存：${target}`);
      if (entry.isDirectory()) copyArtifacts(root, from, target, discarded);
      break;
    }
  }
};

export const temporaryPlan = (root: string, commit: string, config: DispatchConfig) => {
  const path = join(`${root}.worktrees`, `run-spec-${randomUUID()}`);
  const qa = relative(root, resolve(root, config.acceptanceRoot));
  const dirs = [...config.symlinkDirectories, qa];
  if (dirs.some(d => !d || d.toLowerCase().split(sep).includes(".git") || dirs.some(other => d.startsWith(other + sep))) || new Set(dirs).size !== dirs.length)
    throw new Error("验收目录和软链接目录不能是仓库根目录、.git、相同或相互嵌套的目录");
  directory(root, join(root, qa), false);
  const links = planLinks(root, path, config.symlinkDirectories, commit, false, "指定提交");
  return { root, commit, path, qa, links, disposableIgnored: config.disposableIgnored, install: config.installCommand, env: verificationEnvironment(config, root) };
};

export const runInWorktree = async (plan: ReturnType<typeof temporaryPlan>, job: SeatJob) => {
  const { root, commit, path, links, qa, env, install } = plan;
  let worker: ChildProcess | undefined;
  let interrupted: NodeJS.Signals | undefined;
  let timer: NodeJS.Timeout | undefined;
  const stop = (signal: NodeJS.Signals) => {
    if (!worker?.pid) return;
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/PID", String(worker.pid), "/T", "/F"]);
      return;
    }
    try { process.kill(-worker.pid, signal); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  };
  const interrupt = (signal: NodeJS.Signals) => {
    interrupted = signal;
    stop(signal);
    timer ??= setTimeout(() => stop("SIGKILL"), 1500);
  };
  const signals = ["SIGTERM", "SIGINT", "SIGHUP", "SIGBREAK"] as const;
  for (const signal of signals) process.on(signal, interrupt);
  let reserved = false;
  let added = false;
  let prepared = false;
  let keepForRecovery = false;
  try {
    mkdirSync(dirname(path), { recursive: true });
    mkdirSync(path, { mode: 0o700 });
    reserved = true;
    git(root, ["worktree", "add", "--detach", path, commit]);
    added = true;
    console.log(`已新建临时工作区：${path}（${commit}）`);
    for (const { target } of links) directory(path, dirname(target), true);
    connectLinks(path, links);
    directory(path, join(path, qa), true);
    prepared = true;
    const code = await new Promise<number>((done, reject) => {
      worker = fork(new URL("./run-seat.ts", import.meta.url), [], { cwd: path, env: { ...process.env, ...env }, detached: process.platform !== "win32" });
      worker.once("error", reject);
      worker.once("close", (code, signal) => signal ? reject(new Error(`临时工作区派发被 ${signal} 中断`)) : done(code ?? 2));
      worker.on("message", message => {
        if ((message as { type?: string })?.type === "dispatch-hung") console.log(`续做命令（在原调用目录运行）：${commandText(process.argv)}`);
      });
      worker.send({ job, install });
    });
    if (interrupted) throw new Error(`临时工作区派发被 ${interrupted} 中断`);
    return code;
  } finally {
    clearTimeout(timer);
    try {
      if (interrupted) stop("SIGKILL");
      if (prepared && directory(path, join(path, qa), false)) {
        const source = join(path, qa);
        const destination = join(root, qa);
        try {
          directory(root, destination, true);
          const discarded = discardedArtifacts(path, source, plan.disposableIgnored);
          copyArtifacts(path, source, destination, discarded);
          console.log(`已收回验收产物：${destination}；按 disposableIgnored 跳过 ${[...discarded].filter(name => !name.endsWith("/")).length} 个文件`);
        } catch (error) {
          keepForRecovery = true;
          console.error(`出错：收回验收产物失败；正在从 ${source} 保留原件`);
          const backup = join(mkdtempSync(join(dirname(path), "run-spec-qa-")), "artifacts");
          renameSync(source, backup);
          keepForRecovery = false;
          throw new Error(`验收产物未能全部复制到 ${destination}；原件已另存 ${backup}：${(error as Error).message}`);
        }
      }
    } finally {
      try {
        if (reserved && !keepForRecovery) {
          if (added || git(root, ["worktree", "list", "--porcelain"]).split("\n").includes(`worktree ${path}`)) git(root, ["worktree", "remove", "--force", path]);
          else rmSync(path, { recursive: true, force: true });
          console.log(`已删除临时工作区：${path}`);
        }
      } finally { for (const signal of signals) process.off(signal, interrupt); }
    }
  }
};
