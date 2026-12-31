/**
 * run --ref 和 probe-tests 共用短命工作区。父进程负责回收，安装与任务在可中断的工作进程中执行。
 * 抽样先叠加未提交改动，不收回任何产物；强杀后按专属锁和进程号识别遗留副本。
 * 只复制验收目录中的普通文件及目录，不跟随链接；同名文件独占另存，不覆盖并发写入或旧证据。
 */
import { execFileSync, fork, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { commandText } from "./dispatch/watchdog.ts";
import { disposableFiles } from "./ignored-artifacts.ts";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import type { ProbeJob } from "./probe-tests.ts";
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

function overlay(source: string, path: string, commit: string, links: ReturnType<typeof planLinks>) {
  const list = (...args: string[]) => execFileSync("git", ["--no-optional-locks", ...args], { cwd: source, encoding: "utf8", maxBuffer: 32 << 20 }).split("\0").filter(Boolean);
  const changes = list("diff", "--no-ext-diff", "--no-renames", "--name-status", "-z", commit, "--");
  const files = new Set(list("ls-files", "--others", "--exclude-standard", "-z"));
  for (let i = 0; i < changes.length; i += 2) {
    const file = changes[i + 1];
    if (changes[i] === "D") rmSync(join(path, file), { force: true });
    else files.add(file);
  }
  for (const file of files) {
    const from = join(source, file), to = join(path, file);
    if (links.some(({ target }) => target === to || to.startsWith(target + sep))) continue;
    directory(path, dirname(to), true);
    rmSync(to, { force: true, recursive: true });
    const stat = lstatSync(from);
    if (stat.isSymbolicLink()) symlinkSync(readlinkSync(from), to);
    else if (stat.isFile()) copyFileSync(from, to, constants.COPYFILE_EXCL);
    else throw new Error(`无法复制非普通文件：${file}`);
  }
}

export function reapProbes(root: string) {
  for (const record of git(root, ["worktree", "list", "--porcelain"]).split("\n\n")) {
    const pid = record.match(/^locked probe-tests:(\d+)$/m)?.[1];
    const path = record.split("\n")[0].slice(9);
    if (!pid || !record.includes("\ndetached\n") || !path.startsWith(`${root}.worktrees/run-spec-`)) continue;
    try { process.kill(Number(pid), 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") continue;
      git(root, ["worktree", "remove", "--force", "--force", path]);
      console.log(`已清理上次中断的抽样副本：${path}`);
    }
  }
}

export const temporaryPlan = (root: string, commit: string, config?: DispatchConfig) => {
  const path = join(`${root}.worktrees`, `run-spec-${randomUUID()}`);
  if (!config) return { root, commit, path, qa: "", links: [], disposableIgnored: [], install: [], env: {} };
  const qa = relative(root, resolve(root, config.acceptanceRoot));
  const dirs = [...config.symlinkDirectories, qa];
  if (dirs.some(d => !d || d.toLowerCase().split(sep).includes(".git") || dirs.some(other => d.startsWith(other + sep))) || new Set(dirs).size !== dirs.length)
    throw new Error("验收目录和软链接目录不能是仓库根目录、.git、相同或相互嵌套的目录");
  directory(root, join(root, qa), false);
  const links = planLinks(root, path, config.symlinkDirectories, commit, false, "指定提交");
  return { root, commit, path, qa, links, disposableIgnored: config.disposableIgnored, install: config.installCommand, env: verificationEnvironment(config, root) };
};

export const runInWorktree = async (plan: ReturnType<typeof temporaryPlan>, job: SeatJob | ProbeJob) => {
  const probe = "source" in job;
  const interruption = (signal: string) => new Error(`临时工作区${probe ? "抽样" : "派发"}被 ${signal} 中断`);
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
    const lock = probe ? ["--lock", "--reason", `probe-tests:${process.pid}`] : [];
    git(root, ["worktree", "add", "--detach", ...lock, path, commit]);
    added = true;
    console.log(`已新建临时工作区：${path}（${commit}）`);
    if (probe) overlay(job.source, path, commit, links);
    for (const { target } of links) directory(path, dirname(target), true);
    connectLinks(path, links);
    if (!probe) directory(path, join(path, qa), true);
    prepared = !probe;
    const code = await new Promise<number>((done, reject) => {
      worker = fork(new URL(probe ? "./probe-tests.ts" : "./run-seat.ts", import.meta.url), [], {
        cwd: path, serialization: probe ? "advanced" : "json", detached: process.platform !== "win32",
        env: { ...process.env, ...env, PWD: path },
      });
      worker.once("error", reject);
      worker.once("close", (code, signal) => signal ? reject(interruption(signal)) : done(code ?? 2));
      worker.on("message", message => {
        if ((message as { type?: string })?.type === "dispatch-hung") console.log(`续做命令（在原调用目录运行）：${commandText(process.argv)}`);
      });
      worker.send({ job, install });
    });
    if (interrupted) throw interruption(interrupted);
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
          if (added || git(root, ["worktree", "list", "--porcelain"]).split("\n").includes(`worktree ${path}`)) git(root, ["worktree", "remove", "--force", ...(probe ? ["--force"] : []), path]);
          else rmSync(path, { recursive: true, force: true });
          console.log(`已删除临时工作区：${path}`);
        }
      } finally { for (const signal of signals) process.off(signal, interrupt); }
    }
  }
};
