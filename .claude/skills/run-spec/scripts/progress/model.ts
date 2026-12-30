/** 每次请求把当前这个 spec 的工单、派发、试跑、审查和验证按时间关联；旧记录缺什么就留空，不把工单关闭当作试跑走通。 */
import {
  closeSync,
  existsSync,
  openSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import {
  loadSeatConfiguration,
  resolveSeat,
  seatNames,
} from "../dispatch/settings.ts";
import { mainSession } from "./session.ts";
import {
  boundNames,
  catalog,
  integrationCommits,
  tickets,
  registry,
  verificationRunning,
  pullRequest,
  time,
  list,
  lines,
  json,
  text,
  type Row,
  type Project,
} from "./sources.ts";

const label = (v: string) =>
  ({ codex: "Codex", claude: "Claude Code" })[v] || v;
const seatLabel = {
  engineering: "工程",
  review: "审查",
  "spec-review": "spec 审查",
  research: "调研",
};
const ident = (r: Row) => [r.agent, r.model, r.effort].join(":");
function seats(root: string, live: Row[]) {
  const rows: string[][] = [];
  const cfg = loadSeatConfiguration(root);
  for (const seat of seatNames) {
    const defaults = resolveSeat(cfg, seat),
      types = Object.keys(cfg.workTypes);
    const profiles = ["default", ...types].map(
      (t) => [t, resolveSeat(cfg, seat, t)] as const,
    );
    const same = (a: typeof defaults) =>
      a.map(ident).join("|") === defaults.map(ident).join("|");
    for (const [t, arr] of profiles) {
      if (t !== "default" && same(arr)) continue;
      const bucket = live.filter(
        (r) =>
          (r.seat || "engineering") === seat &&
          (t === (r.workType || "default") ||
            (t === "default" &&
              profiles.some(([k, v]) => k === r.workType && same(v)))),
      );
      for (const [idx, p] of arr.entries()) {
        const count = bucket.filter(
          (r) =>
            arr.findIndex(
              (a) =>
                a.agent === (r.agent || r.framework) &&
                a.model === r.model &&
                a.effort === r.effort,
            ) === idx ||
            (idx === 0 &&
              !arr.some(
                (a) =>
                  a.agent === (r.agent || r.framework) &&
                  a.model === r.model &&
                  a.effort === r.effort,
              )),
        ).length;
        rows.push([
          t === "default"
            ? seatLabel[seat]
            : t === "试跑"
              ? t
              : `${seatLabel[seat]}（${t}）`,
          label(p.agent),
          p.model || "框架默认",
          p.effort || "",
          count ? `在做 ${count} 张` : "",
        ]);
      }
    }
  }
  return rows;
}
function lastEvent(file: string, start: number) {
  try {
    const size = statSync(file).size,
      len = Math.min(size, 131072),
      bytes = Buffer.alloc(len),
      fd = openSync(file, "r");
    try {
      readSync(fd, bytes, 0, len, size - len);
    } finally {
      closeSync(fd);
    }
    for (const line of bytes.toString().trimEnd().split("\n").reverse()) {
      try {
        const t = time(JSON.parse(line).at);
        if (t) return t;
      } catch {}
    }
    return size ? Math.max(start, statSync(file).mtimeMs / 1000) : start;
  } catch {
    return 0;
  }
}
export function reportPath(p: Project) {
  const dir = resolve(
    p.root,
    /\*\*汇报目录\*\*[：:]\s*`([^`]+)`/.exec(
      text(join(p.root, "docs/agents/run-spec.md")),
    )?.[1] || "docs/reports",
  );
  const name = list(dir).find((n) =>
    new RegExp(
      `^spec-${p.number}(?:-|\\.)[^/]*\\.html$|^spec-${p.number}\\.html$`,
    ).test(n),
  );
  if (!name) return "";
  const real = realpathSync(p.root),
    path = realpathSync(join(dir, name));
  return path === join(realpathSync(dir), name) &&
    path.startsWith(real + sep) &&
    statSync(path).isFile()
    ? path
    : "";
}
function history(p: Project, records: Row[], issues: Row[]) {
  const dir = join(p.root, ".codex-runs"),
    ids = new Set(issues.map((i) => i.n)),
    associated = boundNames(p.root, p.number);
  const accept = (name: string) =>
    ids.has(Number(/^gh-(\d+)(?:-|$)/.exec(name)?.[1])) ||
    new RegExp(`^review-${p.number}(?:-|$)`).test(name) ||
    associated.has(name);
  const runs = new Map<string, Row>();
  for (const r of records)
    if (r.root === p.root && accept(r.name)) runs.set(r.name, r);
  const dirs = new Set([
    dir,
    ...[...runs.values()]
      .filter((r) => r.repo !== p.root && existsSync(r.repo))
      .map((r) => join(r.repo, ".codex-runs")),
  ]);
  for (const base of dirs)
    for (const file of list(base)) {
      const name = /^([\w-]+)\.json$/.exec(file)?.[1];
      if (!name || !accept(name)) continue;
      const r = json(join(base, file));
      if (!r.started || !r.at) continue;
      runs.set(name, {
        ...runs.get(name),
        ...r,
        name,
        dir: base,
        live: false,
        ended: true,
      });
    }
  return [...runs.values()].sort((a, b) => a.started - b.started);
}
export async function dashboard(selected: string | null) {
  const records = registry(),
    { projects, missing } = await catalog(records),
    now = Date.now() / 1000;
  const active = projects.filter((p) => !p.closed),
    p = projects.find((p) => p.id === selected) ?? active[0];
  const sessions = new Map(
    active.map((p) => [p.id, mainSession(p, records, now)]),
  );
  const tabs = active.map((p) => ({
    id: p.id,
    title: `${basename(p.root)}　${p.title}`,
    ask: sessions.get(p.id)?.state === "waiting",
  }));
  const past = projects
    .filter((p) => p.closed)
    .sort((a, b) => b.closed - a.closed)
    .map((p) => ({
      id: p.id,
      t: `${basename(p.root)}　${p.title}`,
      x: p.closed,
      n: p.count,
      d: Math.round((p.closed - p.created) / 8640) / 10,
    }));
  if (!p) return { key: "empty", tabs, past, missing };
  const result = await tickets(p),
    session = sessions.get(p.id);
  const stale = result.stale ? result.at : p.stale ? p.at : 0;
  if (!result.data) return { key: "unavailable", id: p.id, tabs, missing };
  const issues = result.data.children,
    stages = result.data.stages,
    names = stages.length ? stages : ["全部工单"];
  const groups = names.map((name) => ({ name, items: [] as Row[] })),
    base: Row[] = [],
    runs = history(p, records, issues),
    live = runs.filter((r) => r.live),
    silent: Record<number, number> = {};
  const ev: Row[] = [],
    run: Row[] = [],
    lanes: Row[] = [],
    next: Row[] = [],
    reviews: Row[] = [],
    ver: Row[] = [],
    trials: Row[] = [];
  const startTimes: number[] = [],
    observed = [stale, session?.at || 0],
    checks = [...lines(join(p.root, ".codex-runs/verification.jsonl"))].filter(
      (r) => r.verification?.startedAt,
    );
  const segment = (r: Row, k: string) => ({
    k,
    s: time(r.started),
    e: r.live ? now : time(r.at || r.interruptedAt || r.started),
    r: !!r.live,
    ok: r.live || !!(r.success ?? r.exit === 0),
    a: [
      label(r.agent || r.framework || "codex"),
      r.actualModel || r.model,
      r.actualEffort || r.effort,
    ]
      .filter(Boolean)
      .join(" · "),
  });
  for (const r of runs) {
    startTimes.push(time(r.started));
    observed.push(time(r.at || r.interruptedAt || r.started));
    if (
      r.workType === "试跑" ||
      r.seat === "review" ||
      /^review-/.test(r.name)
    ) {
      const g = segment(r, "r"),
        trial = r.workType === "试跑";
      reviews.push({ ...g, label: trial ? "试跑" : "审查" });
      if (trial)
        trials.push({
          ...g,
          report: text(
            join(r.dir || join(p.root, ".codex-runs"), r.name + ".md"),
          ),
        });
      if (!g.r)
        ev.push({
          t: g.e,
          k: "review",
          w: (trial ? "试跑" : "审查") + (g.ok ? "完成" : "中断"),
        });
    }
  }
  const commits = await integrationCommits(p).catch(() => {
    missing.push(`${basename(p.root)} 集成分支提交`);
    return null;
  });
  for (const i of issues) {
    const ds = runs.filter((r) => new RegExp(`^gh-${i.n}(?:-|$)`).test(r.name)),
      g: Row[] = ds.map((r) => segment(r, "d")),
      latest = g.at(-1),
      changes = latest ? [] : commits?.get(i.n) ?? [],
      inferred = !i.x && changes.length > 0,
      state = i.x ? "done" : latest || inferred ? "run" : "wait",
      pending = !i.x && latest && !ds.some((r) => r.live)
        ? latest?.ok ? "accept" : "resume"
        : undefined;
    for (const { t, title } of changes) {
      startTimes.push(t);
      observed.push(t);
      g.push({ k: "d", s: t, e: t, ok: true, label: `集成分支提交 ${title}` });
    }
    for (const [idx, r] of ds.entries()) {
      const d = g[idx];
      if (!r.live)
        ev.push({
          t: d.e,
          k: d.ok ? "done" : "fail",
          w: d === latest && pending
            ? d.ok ? "做完了，等验收" : "中断，要接着做"
            : d.ok ? "做完" : "中断",
          n: i.n,
          name: i.t,
        });
      else {
        const at = lastEvent(
          r.events || join(r.repo, ".codex-runs", r.name + ".events.jsonl"),
          d.s,
        );
        observed.push(at);
        if (at && now - at >= 55 * 60) silent[i.n] = at;
        run.push({ n: i.n, t: i.t, a: d.a, s: d.s, attempt: idx + 1 });
      }
    }
    for (const c of checks) {
      if (
        !(
          (c.target?.kind === "ticket" && c.target.number === i.n) ||
          (c.target?.kind === "tickets" && c.target.numbers?.includes(i.n))
        )
      )
        continue;
      const v = c.verification,
        s = time(v.startedAt),
        e = time(v.finishedAt),
        ok = v.exitCode === 0;
      g.push({
        k: "v",
        s,
        e: e || now,
        ok,
        r: !e,
        fail: Array.isArray(v.failedTests) ? v.failedTests : [],
      });
      startTimes.push(s);
      observed.push(e || s);
      if (!e) ver.push({ n: i.n, s });
      else if (!ok)
        ev.push({
          n: i.n,
          name: i.t,
          t: e,
          k: "fail",
          w: "合并前的检查没通过",
        });
    }
    if (i.x) {
      observed.push(i.x);
      startTimes.push(i.x);
      ev.push({ t: i.x, k: "merge", w: "已关闭", n: i.n, name: i.t });
    }
    const item = { n: i.n, t: i.t, s: state, pending, inferred };
    (
      groups.find((k) => !stages.length || k.name === i.stage)?.items ?? base
    ).push(item);
    if (state === "wait")
      next.push({ ...item, w: i.block.length ? "等前面的工单" : "可以开工" });
    lanes.push({
      n: i.n,
      t: i.t,
      x: i.x,
      g: g.sort((a, b) => a.s - b.s),
      block: i.block,
      accept: i.accept,
    });
  }
  const done = issues.filter((i) => i.x).length,
    verifying = ver.length > 0 || verificationRunning(p.root),
    busy = live.length > 0 || verifying,
    end =
      !busy && issues.length && done === issues.length
        ? Math.max(...issues.map((i) => i.x))
        : 0;
  const last = trials.filter((r) => r.r).at(-1) ?? trials.at(-1),
    completed = trials.filter((r) => !r.r).at(-1),
    mark = /^走到[：:][ \t]*(.+?)\s*$/m
      .exec(completed?.report || "")?.[1]
      .trim(),
    reached = mark ? names.indexOf(mark) + 1 : 0;
  const walk =
    last && (last.r || reached)
      ? {
          n: reached,
          on: last.r,
          t: last.r ? last.s : last.e,
          note:
            /^(?:卡在|停在|原因)[：:][ \t]*(.+)$/m.exec(
              completed?.report || "",
            )?.[1] || "",
        }
      : null;
  let profiles: string[][] = [];
  try {
    profiles = seats(p.root, live);
  } catch {
    missing.push(`${basename(p.root)} 席位配置`);
  }
  if (session)
    profiles.unshift([
      "主会话",
      session.framework,
      session.model,
      session.effort,
      session.state === "running" ? "在做" : "",
    ]);
  const reportFile = end ? reportPath(p) : "",
    asOf = stale ? Math.min(now, Math.max(...observed)) : now;
  const lookup = end ? await pullRequest(p) : null;
  const pr = lookup?.data;
  return {
    key: "spec",
    id: p.id,
    tabs,
    past,
    missing,
    proj: [basename(p.root), p.title],
    closed: !!p.closed,
    t: now,
    asOf,
    start: startTimes.some(Boolean)
      ? Math.min(...startTimes.filter(Boolean))
      : 0,
    total: issues.length,
    done,
    run,
    ev: ev.sort((a, b) => b.t - a.t),
    rev: reviews.filter((r) => r.r && r.label === "审查").length,
    ver,
    next,
    lanes,
    reviews,
    stages: groups,
    base,
    walk,
    trials: walk ? 0 : trials.length,
    silent,
    questions: session?.questions || [],
    verifying,
    dispatching: live.length > 0,
    stopped: !busy && session?.state === "idle",
    since: session?.at,
    off: session?.state === "off" ? session.at : null,
    miss: stale,
    rev_log: result.data.revisions.slice().reverse(),
    seats: profiles,
    end: end
      ? { since: end, pr: pr?.url, stale: lookup?.stale, left: pr?.left, report: !!reportFile }
      : null,
    reportPath: reportFile,
  };
}
