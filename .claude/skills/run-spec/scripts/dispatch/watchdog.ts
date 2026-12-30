/**
 * 派发专用的进程组：nice 在 exec 前降低优先级，调用者不变。55 分钟来自
 * PathJX-01、video-studio 事件回放（成功最长 46.49 分钟；四段超过 105 分钟）。
 * 静默后才定期查本组及仍有亲缘关系的后代，隔一分钟比较成员与累计 CPU 时间。
 * Linux 取 /proc 的时钟滴答（含已回收子进程），不把 ps 的整秒舍入当作空闲。
 * 组长先退出但管道未关闭时只认仍存活的原组成员，不凭一个可能复用的组号发信号。
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { accessSync, constants, readFileSync } from "node:fs";

const silenceMs = 55 * 60_000;
const sampleMs = 60_000;

export const commandText = (argv: string[]): string => argv.map(word =>
  /^[\w./:=+-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`).join(" ");

export const spawnAgent = (exe: string, args: string[], cwd: string, warn: (message: string) => void) => {
  const detached = process.platform !== "win32";
  if (!detached) warn("当前平台不使用 POSIX 进程组和 nice；按原优先级派发，不自动结束静默派发。");
  else {
    const nice = ["/usr/bin/nice", "/bin/nice"].find(path => {
      try { accessSync(path, constants.X_OK); return true; } catch { return false; }
    });
    if (nice) { args = ["-n", "5", exe, ...args]; exe = nice; }
    else warn("找不到可执行的 nice；按原优先级派发。");
  }
  return spawn(exe, args, { cwd, detached, shell: false, windowsHide: true, stdio: "pipe" });
};

const snapshot = (group: number) => {
  const result = spawnSync("ps", ["-A", ...(process.platform === "darwin" ? ["-S"] : []), "-o", "pid=,ppid=,pgid=,stat=,time=,lstart="], {
    encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, timeout: 3000, maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0 || result.error) throw new Error("无法用 ps 读取进程组与 CPU 时间");
  const children = new Map<number, number[]>();
  const stats = new Map<number, { pgid: number; state: string; cpu: string; start: string }>();
  const pending: number[] = [];
  for (const line of result.stdout.trim().split("\n")) {
    const row = /^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+([\d:.\-]+)\s+(.+)$/.exec(line.trim());
    if (!row) throw new Error("ps 没有返回完整的进程组与 CPU 时间");
    const [, pidText, parentText, pgid, state, cpu, start] = row;
    const pid = Number(pidText), parent = Number(parentText);
    stats.set(pid, { pgid: Number(pgid), state, cpu, start });
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(pid);
    if (Number(pgid) === group) pending.push(pid);
  }
  const seen = new Set<number>(), members = new Set<string>();
  const clocks = [];
  let busy = false;
  while (pending.length) {
    const pid = pending.pop()!;
    if (seen.has(pid)) continue;
    seen.add(pid);
    for (const child of children.get(pid) ?? []) pending.push(child);
    let { pgid, state, cpu, start } = stats.get(pid)!;
    if (process.platform === "linux") {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(") ") + 2).split(" ");
      if (!fields[19] || Number(fields[2]) !== pgid) throw new Error("进程组采样不完整");
      start = fields[19];
      cpu = fields.slice(11, 15).join(":");
      state = fields[0];
    }
    if (/^[ZX]/.test(state)) continue;
    const id = `${pid}:${start}`;
    if (pgid === group) members.add(id);
    if (/^[RDU]/.test(state)) busy = true;
    clocks.push(`${id}:${cpu}`);
  }
  return { members, leader: stats.has(group), idle: members.size && !busy ? clocks.sort().join(",") : undefined };
};

export const watchAgent = (child: ChildProcessWithoutNullStreams, hung: () => void, warn: (message: string) => void) => {
  const pid = child.pid;
  if (!pid || process.platform === "win32") return { event() {}, stop() {} };
  let stopped = false, sampling = false, warned = false;
  let previous: string | undefined, orphans: Set<string> | undefined;
  const warning = (error: unknown) => {
    if (!warned) warn(`本次无法确认或结束挂住的进程组，继续派发：${(error as Error).message}`);
    warned = true;
  };
  child.once("exit", () => setImmediate(() => {
    if (stopped) return;
    try {
      const group = snapshot(pid);
      if (!group.leader) orphans = group.members;
    } catch (error) { warning(error); }
  }));
  const sample = () => {
    sampling = true;
    try {
      const { members, leader, idle } = snapshot(pid);
      const owned = child.exitCode === null && child.signalCode === null ? leader :
        !leader && [...members].some(member => orphans?.has(member));
      if (!owned) warning(new Error("不能确认这是原派发进程组"));
      if (owned && idle !== undefined && idle === previous) {
        process.kill(-pid, "SIGKILL");
        stopped = true;
      }
      previous = owned ? idle : undefined;
    } catch (error) { previous = undefined; warning(error); }
    if (stopped) {
      hung();
      child.stdout.destroy();
      child.stderr.destroy();
      child.stdin.destroy();
    } else timer = setTimeout(sample, sampleMs);
  };
  let timer = setTimeout(sample, silenceMs);
  return {
    event() {
      if (stopped) return;
      if (!sampling) { timer.refresh(); return; }
      clearTimeout(timer);
      sampling = false;
      previous = undefined;
      timer = setTimeout(sample, silenceMs);
    },
    stop() { stopped = true; clearTimeout(timer); },
  };
};
