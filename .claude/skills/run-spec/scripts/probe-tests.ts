/** probe-tests：在当前工作区逐处替换并运行相关测试。工作区独立互斥，先记原文，移开现场文件核对后只向空位链接；异常退出后重跑可恢复。 */
import { spawn } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
import { existsSync, linkSync, lstatSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { commandText } from "./dispatch/watchdog.ts";
import { mutated, sample, type Change } from "./probe-sample.ts";
import { CheckFailure, entry, git, type Command } from "./shared.ts";

export function probeInstruction(root: string) {
  const command = commandText(["node", join(root, ".claude/skills/run-spec/scripts/tickets.ts"), "probe-tests", "--"]);
  return `改了带规则或分支的代码：测试写完后跑一次 \`${command} <相关测试命令…>\`，它随机改坏几处你改过的代码，看测试发现不发现。没发现的逐条想：以后有人这样改坏了，用的人会碰到什么？说得出来的补测试，说不出来的不补，汇报里写一句。`;
}

function isRunning(pid: string) {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    return false;
  }
}

export function checkProbeState(worktree: string) {
  const dir = git(worktree, ["rev-parse", "--absolute-git-dir"]);
  const path = join(dir, "probe-tests.lock");
  const backup = join(dir, "probe-tests.json");
  const [pid] = existsSync(path) ? readdirSync(path) : [];
  const running = pid && isRunning(pid) ? `${worktree} 正在运行 probe-tests（PID ${pid}），请先等待结束或中断以自动还原。` : "";
  if (existsSync(backup)) {
    const file = JSON.parse(readFileSync(backup, "utf8")).path;
    throw new CheckFailure(`${running}probe-tests 尚未还原 ${file}；若中断后仍有备份，请在该工作区重跑 probe-tests 自动还原；若提示并发修改，请核对现场文件与 ${backup} 的 source，保留所需内容后再移走备份。若已误提交，请提交修复后再合并。`);
  }
  if (running) throw new CheckFailure(`${running}锁目录：${path}`);
}

function lock(dir: string) {
  const path = join(dir, "probe-tests.lock");
  const tmp = mkdtempSync(`${path}-`);
  const owner = String(process.pid);
  writeFileSync(join(tmp, owner), "");
  try {
    if (existsSync(path)) {
      const [pid] = readdirSync(path);
      if (pid && isRunning(pid)) throw new CheckFailure(`本工作区已经有 probe-tests 在运行（PID ${pid}）`);
      if (pid) unlinkSync(join(path, pid));
      rmdirSync(path);
    }
    renameSync(tmp, path);
  } catch (error) {
    unlinkSync(join(tmp, owner));
    rmdirSync(tmp);
    throw error;
  }
  return () => {
    unlinkSync(join(path, owner));
    rmdirSync(path);
  };
}

const hash = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");

type Backup = { path: string; source: string; digest: string; hold?: string };

function conflict(path: string, backup: string, saved?: string) {
  return new Error(`${path} 已被另外修改，停止抽样。请核对现场文件 ${path}${saved ? ` 和移开的版本 ${saved}` : ""}，原文在 ${backup} 的 source，勿直接覆盖。`);
}

function putBack(saved: string, path: string, backup: string) {
  try { linkSync(saved, path); }
  catch { throw conflict(path, backup, saved); }
  unlinkSync(saved);
}

function replace(backup: string, path: string, saved: string, expected: string, text: string, original?: string) {
  const temp = `${path}.probe-tests-${process.pid}`;
  if (original && existsSync(original)) linkSync(original, temp);
  else writeFileSync(temp, text, { flag: "wx", mode: lstatSync(path).mode });
  try {
    renameSync(path, saved);
    try {
      if (!lstatSync(saved).isFile() || hash(readFileSync(saved)) !== expected) throw conflict(path, backup);
      linkSync(temp, path);
    } catch (error) {
      putBack(saved, path, backup);
      throw error;
    }
    if (hash(readFileSync(saved)) !== expected) throw conflict(path, backup, saved);
    if (original) unlinkSync(saved);
    if (hash(readFileSync(path)) !== hash(text)) throw conflict(path, backup);
  } finally { unlinkSync(temp); }
}

function restore(backup: string) {
  const { path, source, digest, hold }: Backup = JSON.parse(readFileSync(backup, "utf8"));
  const saved = hold && join(hold, "previous");
  if (saved && existsSync(saved)) {
    if (!existsSync(path)) putBack(saved, path, backup);
    else {
      const previous = hash(readFileSync(saved));
      if (previous !== digest && previous !== hash(source)) throw conflict(path, backup, saved);
      unlinkSync(saved);
    }
  }
  const original = hold && join(hold, "original");
  if (original && existsSync(original)) {
    if (!existsSync(path)) putBack(original, path, backup);
    else if (hash(readFileSync(original)) !== hash(source)) throw conflict(path, backup, original);
  }
  const current = hash(readFileSync(path));
  if (current !== hash(source)) {
    if (current !== digest) throw conflict(path, backup);
    const dir = hold ?? mkdtempSync(`${path}.hold-`);
    replace(backup, path, join(dir, "previous"), digest, source, join(dir, "original"));
    if (!hold) rmdirSync(dir);
  }
  if (original && existsSync(original)) unlinkSync(original);
  if (hold && existsSync(hold)) rmdirSync(hold);
  unlinkSync(backup);
  return path;
}

async function probe(root: string, backup: string, candidates: Change[], command: string[], seed: number, automatic: boolean) {
  let interrupted = false;
  let pid: number | undefined;
  function kill() {
    if (!pid) return;
    try { process.kill(process.platform === "win32" ? pid : -pid, "SIGKILL"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
  }
  function interrupt() { interrupted = true; kill(); }
  async function run(timeout: number, baseline = false) {
    const child = spawn(command[0], command.slice(1), {
      detached: process.platform !== "win32", stdio: baseline ? ["ignore", "pipe", "pipe"] : "ignore",
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPYCACHEPREFIX: `${backup}-cache` },
    });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding("utf8").on("data", text => { output = (output + text).slice(-4096); });
    }
    pid = child.pid;
    let expired = false;
    const timer = setTimeout(() => { expired = true; kill(); }, timeout);
    try {
      const status = await new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", resolve);
      });
      if (interrupted) throw new CheckFailure("收到中断信号，停止抽样");
      if (baseline && status !== 0 && output) console.error(output);
      if (expired) console.log(baseline ? "原始测试超时" : "测试超时，算作发现");
      return !expired && status === 0;
    } finally {
      clearTimeout(timer);
      child.stdout?.destroy();
      child.stderr?.destroy();
      pid = undefined;
    }
  }
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    const start = performance.now();
    if (!await run(300_000, true)) throw new CheckFailure("原始测试未通过，未改动源文件");
    const duration = performance.now() - start;
    const limit = Math.max(3, Math.min(20, Math.floor(180_000 / duration) - 1));
    const changes = automatic ? candidates.slice(0, limit) : candidates;
    if (automatic) console.log(`原始测试耗时 ${(duration / 1000).toFixed(2)} 秒，按总用时约 3 分钟估算（3–20 处），计划抽样 ${limit} 处${changes.length < limit ? `，仅有 ${changes.length} 处可改` : ""}。`);
    console.log(`准备改 ${changes.length} 处，预计约 ${Math.ceil(duration * changes.length / 1000)} 秒（--seed ${seed}）。`);
    if (!changes.length) { console.log("选定范围没有可改的位置。"); return; }
    console.log(`强杀后重跑会自动还原；手动还原前请核对 ${backup} 中的 source 原文和 path 指向的现场文件，勿覆盖新改动。`);
    const missed: Change[] = [];
    const backupDir = dirname(backup);
    for (const item of changes) {
      const path = join(root, item.file);
      const source = item.source;
      const text = mutated(item);
      const hold = mkdtempSync(`${lstatSync(path).dev === lstatSync(backupDir).dev ? backup : path}.hold-`);
      writeFileSync(`${backup}.tmp`, JSON.stringify({ path, source, digest: hash(text), hold }), { mode: 0o600 });
      renameSync(`${backup}.tmp`, backup);
      replace(backup, path, join(hold, "original"), hash(source), text);
      try {
        if (await run(Math.max(2000, duration * 3))) missed.push(item);
      } finally {
        restore(backup);
      }
    }
    console.log(`测试没发现的改动：${missed.length} 处`);
    for (const item of missed) {
      const column = item.start - item.source.lastIndexOf("\n", item.start - 1);
      console.log(`${item.file}:${item.line}:${column}  ${item.original}\n  ${JSON.stringify(item.from)} → ${JSON.stringify(item.to)}`);
    }
    if (missed.length === changes.length) console.log("全部未发现，请确认测试加载的是这里的源码，而非已安装版本、构建产物或缓存，并确认实际运行了用例。");
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
}

export const probeTestsCommand: Command = {
  help: `${entry} probe-tests [<源文件>[:<起>-<止>]…] [--count <几处>] [--seed <整数>] [--base <提交>] -- <测试命令…>
支持 Python（Python 3.8+）、TypeScript、JavaScript（含 .tsx，使用目标仓库的 typescript）。
默认按原始测试耗时估算，目标总用时约 3 分钟，抽样 3–20 处；--count 指定处数，可改位置不足时取全部。
省略源文件时取相对集成分支分叉点或 --base 改过的非测试行。
先跑原始测试，再逐处就地改文件并还原。运行时别在同一个工作区同时跑其他测试或开发服务。
强杀后重跑自动恢复；发现并发修改时停止，手动还原前请核对现场文件和工作区 git 目录 probe-tests.json 的 source 原文。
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
    const root = git(process.cwd(), ["rev-parse", "--show-toplevel"]);
    const dir = git(root, ["rev-parse", "--absolute-git-dir"]);
    const release = lock(dir);
    try {
      const backup = join(dir, "probe-tests.json");
      if (existsSync(backup)) console.log(`上次运行中断，已还原 ${restore(backup)}`);
      const changes = sample(root, files, values.base as string | undefined, count, seed);
      await probe(root, backup, changes, command, seed, values.count === undefined);
    } finally { release(); }
  },
};
