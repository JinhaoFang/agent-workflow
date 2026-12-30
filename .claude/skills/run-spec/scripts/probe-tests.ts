/** probe-tests：逐处替换并运行测试。换下的文件保留在工作区 git 目录，结束时检查，下次启动才清理；中断后凭 probe-tests.json 还原。 */
import { spawn } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
import { chmodSync, existsSync, linkSync, lstatSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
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
  return dir;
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

type Backup = { path: string; source: string; digest: string; hold?: string; mode?: number };

function matches(file: string, expected: string) {
  const before = lstatSync(file, { bigint: true });
  return before.isFile() && hash(readFileSync(file)) === expected &&
    lstatSync(file, { bigint: true }).mtimeNs === before.mtimeNs;
}

function inspectHolds(dir: string, clean = false, recovered?: string) {
  const warnings: string[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.startsWith("probe-tests.json.hold-")) continue;
    const hold = join(dir, name);
    const record = join(hold, "record.json");
    if (!existsSync(record)) {
      if (readdirSync(hold).length) warnings.push(`probe-tests 缺少原文记录，请核对移开的文件：${hold}`);
      else if (clean) rmdirSync(hold);
      continue;
    }
    const { path, source, digest }: Backup = JSON.parse(readFileSync(record, "utf8"));
    const files = [[join(hold, "original"), hash(source)], [join(hold, "previous"), digest]]
      .filter(([file]) => existsSync(file));
    const changed = files.filter(([file, expected]) => !matches(file, expected)).map(([file]) => file);
    if (changed.length) warnings.push(conflict(path, record, changed.join("、")).message);
    else if (clean && hold !== recovered) {
      for (const [file] of files) unlinkSync(file);
      unlinkSync(record);
      rmdirSync(hold);
    }
  }
  return warnings.join("\n");
}

export function probeCleanupReason(worktree: string) {
  try {
    return inspectHolds(checkProbeState(worktree));
  } catch (error) { return (error as Error).message; }
}

function conflict(path: string, backup: string, saved?: string) {
  return new Error(`${path} 已被另外修改，停止抽样。请核对现场文件 ${path}${saved ? ` 和移开的版本 ${saved}` : ""}，原文在 ${backup} 的 source，勿直接覆盖。`);
}

function replace(backup: string, path: string, saved: string, expected: string, text: string, mode: number) {
  const temp = `${path}.probe-tests-${process.pid}`;
  writeFileSync(temp, text, { flag: "wx", mode });
  try {
    chmodSync(temp, mode);
    if (existsSync(saved)) throw conflict(path, backup, saved);
    renameSync(path, saved);
    if (!matches(saved, expected)) {
      if (!existsSync(path)) linkSync(saved, path);
      throw conflict(path, backup, saved);
    }
    try { linkSync(temp, path); }
    catch { throw conflict(path, backup, saved); }
    if (!matches(path, hash(text))) throw conflict(path, backup, saved);
  } finally { unlinkSync(temp); }
}

function restore(backup: string) {
  const { path, source, digest, hold = mkdtempSync(`${backup}.hold-`), mode }: Backup = JSON.parse(readFileSync(backup, "utf8"));
  const original = join(hold, "original");
  const previous = join(hold, "previous");
  if (!existsSync(path)) linkSync(original, path);
  else {
    const current = hash(readFileSync(path));
    if (current === digest) replace(backup, path, previous, digest, source, mode ?? lstatSync(path).mode);
    else if (current !== hash(source)) throw conflict(path, backup, existsSync(previous) ? previous : undefined);
  }
  if (existsSync(original) && !matches(original, hash(source))) throw conflict(path, backup, original);
  renameSync(backup, join(hold, "record.json"));
  return { path, hold };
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
      const { mode, dev } = lstatSync(path);
      if (dev !== lstatSync(backupDir).dev) throw new Error(`${path} 和工作区 git 目录不在同一文件系统，无法安全移走文件`);
      const hold = mkdtempSync(`${backup}.hold-`);
      writeFileSync(`${backup}.tmp`, JSON.stringify({ path, source, digest: hash(text), hold, mode }), { mode: 0o600 });
      renameSync(`${backup}.tmp`, backup);
      const original = join(hold, "original");
      replace(backup, path, original, hash(source), text, mode);
      try {
        if (!matches(original, hash(source))) throw conflict(path, backup, original);
        if (await run(Math.max(2000, duration * 3))) missed.push(item);
      } finally {
        restore(backup);
      }
    }
    const warning = inspectHolds(backupDir);
    if (warning) throw new Error(warning);
    console.log(`换下的文件保留在 ${backup}.hold-*/，下次启动核对后清理。`);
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
强杀后重跑自动恢复；并发修改时停止，按提示核对现场文件、移开的版本和备份中的 source 原文。
换下的文件保留在工作区 git 目录 probe-tests.json.hold-*/，下次启动只清理内容未变的备份。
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
      const recovered = existsSync(backup) ? restore(backup) : undefined;
      if (recovered) console.log(`上次运行中断，已还原 ${recovered.path}`);
      const warning = inspectHolds(dir, true, recovered?.hold);
      if (warning) throw new Error(warning);
      const changes = sample(root, files, values.base as string | undefined, count, seed);
      await probe(root, backup, changes, command, seed, values.count === undefined);
    } finally { release(); }
  },
};
