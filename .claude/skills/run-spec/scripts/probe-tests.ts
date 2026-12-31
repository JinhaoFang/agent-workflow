/** probe-tests：在调用处选行，临时副本内安装、抽样和运行测试。同一副本逐处改坏，每次从原文开始。 */
import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { closeSync, existsSync, openSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { commandText } from "./dispatch/watchdog.ts";
import { mutated, sample, targets, type Change } from "./probe-sample.ts";
import { CheckFailure, dispatchConfig, entry, git, reportError, type Command } from "./shared.ts";
import { reapProbes, runInWorktree, temporaryPlan } from "./temporary-worktree.ts";
import { fileLines } from "./scorecard-input.ts";
import { failedTestNames } from "./verification-evidence.ts";
import { installWorktree } from "./worktree-preparation.ts";

export function probeInstruction(root: string) {
  const command = commandText(["node", join(root, ".claude/skills/run-spec/scripts/tickets.ts"), "probe-tests", "--"]);
  return `改了带规则或分支的代码：测试写完后跑一次 \`${command} <相关测试命令…>\`，它随机改坏几处你改过的代码，看测试发现不发现。没发现的逐条想：以后有人这样改坏了，用的人会碰到什么？说得出来的补测试，说不出来的不补，汇报里写一句。抽样只改临时副本，测试命令用相对路径。`;
}

export type ProbeJob = {
  source: string; cwd: string; selected: ReturnType<typeof targets>; command: string[];
  count: number; seed: number; automatic: boolean; started: number;
};

async function probe({ cwd, selected, command, count, seed, automatic, started }: ProbeJob, install: string[]) {
  const root = process.cwd();
  const created = Date.now();
  if (install.length) installWorktree(root, install, process.env, "抽样副本安装命令失败");
  console.log(`建立副本耗时 ${created - started} 毫秒，安装耗时 ${Date.now() - created} 毫秒。`);
  const candidates = sample(root, selected, count, seed);
  const testDirectory = join(root, cwd);
  if (realpathSync(testDirectory) !== testDirectory) throw new Error(`测试目录不能经过软链接：${cwd}`);
  let interrupted = false;
  let pid: number | undefined;
  function kill() {
    if (!pid) return;
    try { process.kill(process.platform === "win32" ? pid : -pid, "SIGKILL"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
  }
  function interrupt() { interrupted = true; kill(); }
  async function run(timeout: number, baseline = false) {
    const log = baseline ? join(git(root, ["rev-parse", "--absolute-git-dir"]), "probe.log") : "";
    const fd = log ? openSync(log, "wx", 0o600) : undefined;
    const child = spawn(command[0], command.slice(1), {
      cwd: testDirectory, detached: process.platform !== "win32", stdio: fd === undefined ? "ignore" : ["ignore", fd, fd],
      env: { ...process.env, PWD: testDirectory, PYTHONDONTWRITEBYTECODE: "1", PYTHONPYCACHEPREFIX: join(root, ".probe-cache") },
    });
    pid = child.pid;
    let expired = false;
    const timer = setTimeout(() => { expired = true; kill(); }, timeout);
    try {
      const status = await new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", resolve);
      });
      kill();
      if (interrupted) throw new CheckFailure("收到中断信号，停止抽样");
      if (log && status !== 0) {
        let tail = "";
        function* lines() {
          for (const { text, terminated } of fileLines(log)) {
            tail = (tail + text + (terminated ? "\n" : "")).slice(-4096);
            yield text;
          }
        }
        const names = failedTestNames(lines());
        if (tail) console.error(names.length ? `${tail}\n失败用例：${names.join("、")}` : tail);
      }
      if (expired) console.log(baseline ? "原始测试超时" : "测试超时，算作发现");
      return !expired && status === 0;
    } finally {
      clearTimeout(timer);
      pid = undefined;
      if (fd !== undefined) { closeSync(fd); unlinkSync(log); }
    }
  }
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "disconnect"]) process.on(signal, interrupt);
  process.channel?.unref();
  const start = performance.now();
  if (!await run(300_000, true)) throw new CheckFailure("临时副本里的原始测试未通过，当前工作区可能通过。常见原因是测试依赖被 Git 忽略的文件。请在当前工作区单跑测试对照；若只在副本失败，让安装或测试命令生成所需文件，或用 symlinkDirectories 接入只读目录。");
  const duration = performance.now() - start;
  const elapsed = Date.now() - started;
  const limit = Math.max(3, Math.min(20, Math.floor((180_000 - elapsed) / duration)));
  const changes = automatic ? candidates.slice(0, limit) : candidates;
  if (automatic) console.log(`原始测试耗时 ${(duration / 1000).toFixed(2)} 秒，按总用时约 3 分钟估算（3–20 处），计划抽样 ${limit} 处${changes.length < limit ? `，仅有 ${changes.length} 处可改` : ""}。`);
  console.log(`准备改 ${changes.length} 处，预计约 ${Math.ceil((elapsed + duration * changes.length) / 1000)} 秒（--seed ${seed}）。`);
  if (!changes.length) { console.log("选定范围没有可改的位置。"); return; }
  const missed: Change[] = [];
  for (const item of changes) {
    const path = join(root, item.file);
    const write = (text: string) => {
      if (realpathSync(path) !== path) throw new Error(`副本中的源文件不能经过软链接：${item.file}`);
      writeFileSync(path, text);
    };
    write(mutated(item));
    if (await run(Math.max(2000, duration * 3))) missed.push(item);
    write(item.source);
  }
  console.log(`测试没发现的改动：${missed.length} 处`);
  for (const item of missed) {
    const column = item.start - item.source.lastIndexOf("\n", item.start - 1);
    console.log(`${item.file}:${item.line}:${column}  ${item.original}\n  ${JSON.stringify(item.from)} → ${JSON.stringify(item.to)}`);
  }
  if (missed.length === changes.length) console.log("全部未发现，请确认测试加载的是这里的源码，而非已安装版本、构建产物或缓存，并确认实际运行了用例。");
}

if (import.meta.main && process.channel) {
  process.once("message", ({ job, install }) => probe(job, install).catch(reportError));
}

export const probeTestsCommand: Command = {
  help: `${entry} probe-tests [<源文件>[:<起>-<止>]…] [--count <几处>] [--seed <整数>] [--base <提交>] -- <测试命令…>
支持 Python（Python 3.8+）、TypeScript、JavaScript（含 .tsx，使用目标仓库的 typescript）。
默认按原始测试耗时估算，目标总用时约 3 分钟（含建副本和安装），抽样 3–20 处；--count 指定处数，可改位置不足时取全部。
省略源文件时取相对集成分支分叉点或 --base 改过的非测试行。
从当前提交建临时副本，带上未提交改动，不带被忽略的文件；按配置接好只读软链接、执行 installCommand。
原始测试和逐处改坏都在副本内运行，测试命令请用相对路径。结束后删除副本，强杀后重跑清理。
测试超时（原始耗时三倍，至少两秒）算发现；退出 0 不代表测试充分。`,
  options: { count: { type: "string" }, seed: { type: "string" }, base: { type: "string" } },
  positionals: 0, optionalPositionals: Infinity, textPositionals: true, passthrough: true,
  normalizeArgs(args) {
    const normalized = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === "--seed" && /^-\d+$/.test(args[i + 1])) normalized.push(`--seed=${args[++i]}`);
      else normalized.push(args[i]);
    }
    return normalized;
  },
  async execute(values, _, files, command = []) {
    const count = Number(values.count ?? 20), seed = Number(values.seed ?? randomInt(2 ** 32));
    if (!command[0] || values["dry-run"] || values.base === "" ||
      !/^\d+$/.test(String(values.count ?? 20)) || !Number.isSafeInteger(count) || count < 1 ||
      !/^-?\d+$/.test(String(values.seed ?? seed)) || !Number.isSafeInteger(seed))
      throw new Error("请给出正整数 --count、整数 --seed 和 -- 后的测试命令，不支持 --dry-run");
    const source = git(process.cwd(), ["rev-parse", "--show-toplevel"]);
    const root = git(source, ["worktree", "list", "--porcelain"]).split("\n")[0].slice(9);
    reapProbes(root);
    const selected = targets(source, files, values.base as string | undefined);
    const config = existsSync(join(source, "docs/agents/run-spec.json")) ? dispatchConfig(source) : undefined;
    const started = Date.now();
    const plan = temporaryPlan(root, git(source, ["rev-parse", "HEAD"]), config);
    process.exitCode = await runInWorktree(plan, {
      source, cwd: relative(source, process.cwd()), selected, command, count, seed, automatic: values.count === undefined, started,
    });
  },
};
