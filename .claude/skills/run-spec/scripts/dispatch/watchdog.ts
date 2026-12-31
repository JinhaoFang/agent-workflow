/**
 * 派发专用的进程组：nice 在 exec 前降低优先级，调用者不变。55 分钟来自
 * PathJX-01、video-studio 事件回放（成功最长 46.49 分钟；四段超过 105 分钟）。
 * 静默后才查本组与可追溯后代。每个活进程加自身与已 wait 子进程的 CPU；僵尸也计到被回收为止。
 * 对整棵树作差，成员的时间转入父进程时不重复相加；失去原来的树根或计数回退时重新取基线。
 * 组长退出后仍占管道：已交付时只给短暂排空时间，然后清理并保留框架结果；没有交付仍按静默规则检查。
 * 只认仍存活的原组成员，不凭一个可能复用的组号发信号。
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { accessSync, constants, readdirSync, readFileSync } from "node:fs";

const silenceMs = 55 * 60_000;
const sampleMs = 60_000;
const idleCoreFraction = 0.02;
const signalGraceMs = 350;
let tickMs: number | undefined;

const linuxTickMs = () => {
  if (tickMs !== undefined) return tickMs;
  const result = spawnSync("getconf", ["CLK_TCK"], { encoding: "utf8", timeout: 500 });
  const hz = Number(result.stdout);
  if (result.status !== 0 || !Number.isSafeInteger(hz) || hz <= 0) throw new Error("无法确定 /proc 的 CPU 滴答频率");
  return tickMs = 1000 / hz;
};

const psTimeMs = (text: string) => {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+\.\d+)$/.exec(text);
  if (!match) throw new Error("ps 未提供亚秒精度的累计 CPU 时间");
  return (((Number(match[1] ?? 0) * 24 + Number(match[2] ?? 0)) * 60 + Number(match[3])) * 60 + Number(match[4])) * 1000;
};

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

type Proc = { pid: number; parent: number; pgid: number; state: string; start: string; cpuMs: number };

const processes = (measure: boolean): Proc[] => {
  if (process.platform === "linux") {
    const unit = measure ? linuxTickMs() : 0;
    const rows: Proc[] = [];
    for (const entry of readdirSync("/proc")) {
      if (!/^\d+$/.test(entry)) continue;
      let stat: string;
      try { stat = readFileSync(`/proc/${entry}/stat`, "utf8"); } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ESRCH" || code === "ENOENT" || (!measure && (code === "EPERM" || code === "EACCES"))) continue;
        throw error;
      }
      const fields = stat.slice(stat.lastIndexOf(") ") + 2).split(" ");
      if (!fields[19]) throw new Error("进程组采样不完整");
      rows.push({ pid: Number(entry), parent: Number(fields[1]), pgid: Number(fields[2]), state: fields[0], start: fields[19],
        cpuMs: unit * fields.slice(11, 15).reduce((sum, field) => sum + Number(field), 0) });
    }
    return rows;
  }
  const result = spawnSync("ps", ["-A", ...(measure ? ["-S"] : []), "-o", "pid=,ppid=,pgid=,stat=,time=,lstart="], {
    encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, timeout: measure ? 500 : 200, maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0 || result.error) throw new Error("无法用 ps 读取进程组与 CPU 时间");
  return result.stdout.trim().split("\n").map(line => {
    const row = /^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+([\d:.\-]+)\s+(.+)$/.exec(line.trim());
    if (!row) throw new Error("ps 没有返回完整的进程组与 CPU 时间");
    const [, pid, parent, pgid, state, cpu, start] = row;
    return { pid: Number(pid), parent: Number(parent), pgid: Number(pgid), state, start, cpuMs: measure ? psTimeMs(cpu) : 0 };
  });
};

const snapshot = (group: number, measure = true) => {
  const children = new Map<number, Proc[]>();
  const pending: Proc[] = [];
  let leader = false;
  for (const row of processes(measure)) {
    if (row.pid === group) leader = true;
    if (row.pgid === group) pending.push(row);
    if (!children.has(row.parent)) children.set(row.parent, []);
    children.get(row.parent)!.push(row);
  }
  const members = new Set<string>(), seen = new Map<number, Proc>();
  let cpuMs = 0, busy = false;
  while (pending.length) {
    const row = pending.pop()!;
    if (seen.has(row.pid)) continue;
    seen.set(row.pid, row);
    if (measure) for (const child of children.get(row.pid) ?? []) pending.push(child);
    cpuMs += row.cpuMs;
    if (/^[ZX]/.test(row.state)) continue;
    if (row.pgid === group) members.add(`${row.pid}:${row.start}`);
    if (/^[RDU]/.test(row.state)) busy = true;
  }
  const roots = [...seen.values()].filter(row => !seen.has(row.parent));
  return { members, leader, roots, seen, cpuMs, busy, at: performance.now() };
};

export const watchAgent = (child: ChildProcessWithoutNullStreams, hung: () => void, warn: (message: string) => void, hasDelivery: () => boolean) => {
  const pid = child.pid;
  if (!pid) return { event() {}, stop() {}, interrupt(_signal: NodeJS.Signals, done: () => void) { done(); } };
  const grouped = process.platform !== "win32";
  let stopped = false, sampling = false, warned = false, interrupting = false;
  let rememberAfterExit: NodeJS.Immediate | undefined;
  let previous: ReturnType<typeof snapshot> | undefined, orphans: Set<string> | undefined;
  const leaderRunning = () => child.exitCode === null && child.signalCode === null;
  const owned = ({ leader, members }: ReturnType<typeof snapshot>) => leaderRunning() ? leader :
    !leader && [...members].some(member => orphans?.has(member));
  const warning = (error: unknown) => {
    if (!warned) warn(`本次无法确认或结束挂住的进程组，继续派发：${(error as Error).message}`);
    warned = true;
  };
  const rememberOrphans = () => {
    rememberAfterExit = undefined;
    try {
      const group = snapshot(pid, false);
      if (!group.leader) orphans = group.members;
    } catch (error) { warning(error); }
  };
  let drain: NodeJS.Timeout | undefined;
  const closePipes = () => { child.stdout.destroy(); child.stderr.destroy(); child.stdin.destroy(); };
  const finishDelivered = () => {
    if (stopped || leaderRunning() || !hasDelivery()) return false;
    clearTimeout(timer);
    drain ??= setTimeout(() => {
      if (!grouped) {
        warn("框架已退出并交付，子进程仍占用输出管道；当前平台不能确认进程组，仅关闭管道。");
        closePipes();
        return;
      }
      warn("框架已退出并交付，子进程仍占用输出管道；结束可确认的同组残留，按框架结果收尾。");
      monitor.interrupt("SIGTERM", closePipes);
    }, 100);
    return true;
  };
  child.once("exit", () => {
    if (interrupting && grouped) rememberOrphans();
    else if (!stopped) {
      if (grouped) rememberAfterExit = setImmediate(rememberOrphans);
      finishDelivered();
    }
  });
  const sample = () => {
    if (finishDelivered()) return;
    sampling = true;
    try {
      const current = snapshot(pid);
      const usable = owned(current) && current.members.size > 0;
      if (!usable) warning(new Error("不能确认这是原派发进程组"));
      if (usable && !current.busy && previous && previous.roots.every(row => current.seen.get(row.pid)?.start === row.start)) {
        const used = current.cpuMs - previous.cpuMs;
        if (used >= 0 && used < (current.at - previous.at) * idleCoreFraction) {
          process.kill(-pid, "SIGKILL");
          stopped = true;
        }
      }
      previous = usable && !current.busy ? current : undefined;
    } catch (error) { previous = undefined; warning(error); }
    if (stopped) {
      hung();
      closePipes();
    } else timer = setTimeout(sample, sampleMs);
  };
  let timer = grouped ? setTimeout(sample, silenceMs) : undefined;
  const monitor = {
    event() {
      if (stopped || finishDelivered() || !timer) return;
      if (!sampling) { timer.refresh(); return; }
      clearTimeout(timer);
      sampling = false;
      previous = undefined;
      timer = setTimeout(sample, silenceMs);
    },
    stop() { stopped = true; clearTimeout(timer); clearTimeout(drain); clearImmediate(rememberAfterExit); },
    interrupt(signal: NodeJS.Signals, done: () => void) {
      interrupting = stopped = true;
      clearTimeout(drain);
      clearTimeout(timer);
      if (!grouped) { child.kill(); done(); return; }
      if (rememberAfterExit) { clearImmediate(rememberAfterExit); rememberOrphans(); }
      const send = (value: NodeJS.Signals) => {
        try {
          if (!leaderRunning()) {
            const group = snapshot(pid, false);
            if (!owned(group)) {
              if (group.members.size) warn(`不能确认这是原派发进程组，未发送 ${value}`);
              return false;
            }
          }
          process.kill(-pid, value);
          return true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ESRCH") warn(`无法向派发进程组发送 ${value}：${(error as Error).message}`);
          return false;
        }
      };
      if (!send(signal)) { done(); return; }
      setTimeout(() => {
        if (!send("SIGKILL")) { done(); return; }
        const deadline = performance.now() + 200;
        const waitForGroup = () => {
          try { process.kill(-pid, 0); } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ESRCH") { done(); return; }
          }
          if (performance.now() < deadline) setTimeout(waitForGroup, 10);
          else { warn("已发送 SIGKILL，进程组仍可见（可能尚未回收）"); done(); }
        };
        waitForGroup();
      }, signalGraceMs);
    },
  };
  return monitor;
};
