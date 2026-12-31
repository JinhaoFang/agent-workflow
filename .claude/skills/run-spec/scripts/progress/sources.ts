/** 进展页只读来源：由全局登记发现仓库与 spec，合并同仓库的 GitHub 查询，子工单翻页。
 * 缓存只在用户打开页面时更新，保存在个人缓存目录；失败时保留最后一次成功的时间。
 */
import { execFile, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  readlinkSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { dispatchHome, alive } from "../dispatchdock.ts";
import { fileLines } from "../scorecard-input.ts";

export type Row = Record<string, any>;
export const time = (v: unknown) =>
  typeof v === "number"
    ? v / 1000
    : typeof v === "string"
      ? Date.parse(v) / 1000 || 0
      : 0;
export const list = (p: string) => {
  try {
    return readdirSync(p);
  } catch {
    return [];
  }
};
export const text = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
};
export const json = (p: string): Row => {
  try {
    return JSON.parse(text(p)) || {};
  } catch {
    return {};
  }
};
export const lines = function* (p: string): Generator<Row> {
  for (const { text: line } of fileLines(p)) {
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    if (r && typeof r === "object") yield r;
  }
};
export const section = (body: string, name: string) => {
  const rows = body.split(/\r?\n/);
  const i = rows.findIndex(
    (l) => /^#{1,6} /.test(l) && l.replace(/^#+\s*/, "").trim() === name,
  );
  if (i < 0) return [];
  const rest = rows.slice(i + 1),
    end = rest.findIndex((l) => /^#{1,6} /.test(l));
  const lines = rest.slice(0, end < 0 ? undefined : end).map((l) => l.trim());
  const rule = (l = "") => l.includes("|") && /^[|:\s-]*-[|:\s-]*$/.test(l);
  return lines
    .filter((l, n) => !rule(l) && !rule(lines[n + 1]))
    .map((l) => l.startsWith("|")
      ? l.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim()).join("；")
      : l.replace(/^(?:[-*]|\d+[.)、])\s*/, ""))
    .filter(Boolean);
};
function holdsLog(pid: number, path: string) {
  if (!alive(pid)) return false;
  if (process.platform !== "linux") {
    const result = spawnSync("lsof", ["-nP", "-a", "-p", String(pid), "--", path], { timeout: 1000 });
    return result.status === 0;
  }
  const dir = `/proc/${pid}/fd`;
  return list(dir).some((fd) => {
    try {
      return readlinkSync(join(dir, fd)) === path;
    } catch {
      return false;
    }
  });
}
export function verificationRunning(root: string) {
  const locked = list(join(root, ".git/run-spec-verification.lock")).some((file) => {
    const owner = /^([1-9]\d*)-[^.]+\.[\w-]+$/.exec(file);
    return owner && alive(Number(owner[1]));
  });
  if (locked) return true;
  let path: string;
  try {
    path = realpathSync(join(root, ".codex-runs"));
  } catch {
    return false;
  }
  return list(path).some((file) => {
    const log = /^(?:verify|land|pr-check)-(?:main|batch|\d+)-\d+-([1-9]\d*)\.log$/.exec(file);
    return log && holdsLog(Number(log[1]), join(path, file));
  });
}
export function registry() {
  const records = new Map<string, Row>();
  for (const r of lines(join(dispatchHome(), "runs.jsonl"))) {
    if (r.v !== 1 || typeof r.id !== "string") continue;
    if (
      r.event === "start" &&
      typeof r.repo === "string" &&
      isAbsolute(r.repo) &&
      /^[\w-]+$/.test(r.name) &&
      Number.isFinite(r.started)
    )
      records.set(r.id, {
        ...r,
        root: r.repo.replace(/\.worktrees[/\\][^/\\]+$/, ""),
      });
    const run = records.get(r.id);
    if (!run) continue;
    if (r.event === "end") Object.assign(run, r, { ended: true });
    if (r.event === "spawned") run.child = r.agentPid ?? r.codexPid;
    if (r.event === "interrupted") run.interruptedAt = r.at;
  }
  return [...records.values()].map(
    (r): Row => ({
      ...r,
      live: !r.ended && (alive(r.child) || (!r.interruptedAt && alive(r.pid))),
    }),
  );
}
const exec = promisify(execFile);
async function gh(cwd: string, args: string[], allowMissingIssues = false) {
  try {
    return JSON.parse(
      (
        await exec("gh", args, {
          cwd,
          timeout: 12000,
          maxBuffer: 16 * 1024 * 1024,
          env: { ...process.env, GH_PROMPT_DISABLED: "1" },
        })
      ).stdout,
    );
  } catch (error) {
    if (allowMissingIssues) {
      const result = JSON.parse((error as { stdout?: string }).stdout || "{}");
      if (
        result.data?.repository &&
        result.errors?.length &&
        result.errors.every(
          (e: Row) =>
            e.type === "NOT_FOUND" &&
            e.path?.[0] === "repository" &&
            /^s\d+$/.test(e.path[1]),
        )
      )
        return result;
    }
    throw error;
  }
}
const graph = async (
  cwd: string,
  query: string,
  args: string[] = [],
  allowMissing = false,
) =>
  (
    await gh(
      cwd,
      [
        "api",
        "graphql",
        "-F",
        "owner={owner}",
        "-F",
        "repo={repo}",
        "-f",
        `query=${query}`,
        ...args,
      ],
      allowMissing,
    )
  ).data.repository;
const key = (v: string) =>
  createHash("sha256").update(v).digest("hex").slice(0, 24);
const projectId = (root: string, number: number) => `${key(root)}-${number}`;
export const projectRoot = (id: string) => {
  const number = Number(id.split("-")[1]);
  return registry().find((r) => projectId(r.root, number) === id)?.root as string | undefined;
};
const cacheDir = () =>
  join(
    process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
    "run-spec-progress",
    key(dispatchHome()),
  );
async function cached<T>(
  id: string,
  load: () => Promise<T>,
): Promise<{ data: T | null; at: number; stale: boolean }> {
  const dir = cacheDir(),
    file = join(dir, key(id) + ".json");
  try {
    const data = await load(),
      at = Date.now() / 1000;
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${randomUUID()}`;
      writeFileSync(tmp, JSON.stringify({ data, at }), { mode: 0o600 });
      renameSync(tmp, file);
    } catch {}
    return { data, at, stale: false };
  } catch {
    const old = json(file);
    return { data: old.data ?? null, at: old.at || 0, stale: true };
  }
}
export type Project = {
  id: string;
  root: string;
  number: number;
  title: string;
  closed: number;
  created: number;
  count: number;
  branch: string;
  at: number;
  stale: boolean;
};
const boundNames = (root: string, spec: number) => {
  const rows = json(join(root, ".codex-runs/scorecard-records.json")).records;
  return new Set<string>(
    (Array.isArray(rows) ? rows : [])
      .filter((r) => r?.spec === spec)
      .map((r) => r.name),
  );
};
export { boundNames };
export async function catalog(records: Row[]) {
  const roots = new Map<string, Set<number>>();
  for (const r of records) {
    if (!existsSync(join(r.root, ".git"))) continue;
    const ids = roots.get(r.root) ?? new Set<number>();
    roots.set(r.root, ids);
    const n =
      /父 spec #(\d+)/i.exec(r.title)?.[1] ??
      /^review-(\d+)(?:-|$)/.exec(r.name)?.[1];
    if (n) ids.add(+n);
  }
  const missing: string[] = [];
  const projects = (
    await Promise.all(
      [...roots].map(async ([root, ids]) => {
        const refs = (
          await exec(
            "git",
            ["for-each-ref", "--format=%(refname:short)", "refs/heads/spec/"],
            { cwd: root },
          ).catch(() => ({ stdout: "" }))
        ).stdout
          .trim()
          .split("\n");
        for (const ref of refs) {
          const n = /^spec\/(\d+)-/.exec(ref);
          if (n) ids.add(+n[1]);
        }
        if (!ids.size) return [];
        const numbers = [...ids].sort((a, b) => a - b);
        const { data, at, stale } = await cached(
          root + "/catalog",
          async () => {
            const fields = numbers
              .map(
                (n) =>
                  `s${n}:issue(number:${n}){number title state createdAt closedAt subIssues(first:1){totalCount}}`,
              )
              .join(" ");
            return (await graph(
              root,
              `query($owner:String!,$repo:String!){repository(owner:$owner,name:$repo){${fields}}}`,
              [],
              true,
            )) as Record<string, Row>;
          },
        );
        if (stale) missing.push(basename(root));
        return Object.values(data ?? {})
          .filter((r) => r && Number.isSafeInteger(r.number))
          .map(
            (r): Project => ({
              id: projectId(root, r.number),
              root,
              number: r.number,
              title: r.title,
              closed: r.state === "CLOSED" ? time(r.closedAt) : 0,
              created: time(r.createdAt),
              count: r.subIssues.totalCount,
              branch: refs.find((b) => b.startsWith(`spec/${r.number}-`)) ?? "",
              at,
              stale,
            }),
          );
      }),
    )
  ).flat();
  return { projects: projects.sort((a, b) => b.created - a.created), missing };
}
export async function integrationCommits(p: Project) {
  const byTicket = new Map<number, { t: number; title: string }[]>();
  if (!p.branch) return byTicket;
  const { stdout } = await exec("git", [
    "log", "-z", `--since=@${Math.floor(p.created)}`,
    "--format=%ct%x00%h%x00%s%x00%(trailers:key=Refs,valueonly,separator=%x2c)",
    `refs/heads/${p.branch}`, "--",
  ], { cwd: p.root, timeout: 12000, maxBuffer: 16 * 1024 * 1024 });
  const fields = stdout.split("\0");
  for (let i = 0; i + 3 < fields.length; i += 4) {
    const [at, hash, subject, refs] = fields.slice(i, i + 4);
    for (const ref of new Set(refs.split(","))) {
      if (!/^#\d+$/.test(ref)) continue;
      const n = Number(ref.slice(1)), rows = byTicket.get(n) ?? [];
      rows.push({ t: Number(at), title: `${hash} ${subject}` });
      byTicket.set(n, rows);
    }
  }
  return byTicket;
}
export async function tickets(p: Project) {
  return cached(p.id + "/issues", async () => {
    const children: Row[] = [];
    let cursor = "",
      body = "";
    do {
      const q = `query($owner:String!,$repo:String!,$after:String){repository(owner:$owner,name:$repo){issue(number:${p.number}){body subIssues(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{number title state body closedAt blockedBy(first:100){nodes{number state}} comments(last:4){nodes{body}}}}}}}`;
      const r = (
        await graph(p.root, q, cursor ? ["-f", `after=${cursor}`] : [])
      ).issue;
      body = r.body;
      for (const i of r.subIssues.nodes)
        children.push({
          n: i.number,
          t: i.title,
          x: i.state === "CLOSED" ? time(i.closedAt) : 0,
          stage: /^路线[：:][ \t]*([^\r\n]+)/m.exec(i.body)?.[1].trim(),
          block: i.blockedBy.nodes
            .filter((b: Row) => b.state === "OPEN")
            .map((b: Row) => b.number),
          accept:
            i.comments.nodes
              .map((c: Row) => String(c.body))
              .filter((s: string) => s.startsWith("## 验收："))
              .at(-1) ?? "",
        });
      cursor = r.subIssues.pageInfo.hasNextPage
        ? r.subIssues.pageInfo.endCursor
        : "";
    } while (cursor);
    return {
      children,
      stages: [...new Set(section(body, "路线"))],
      revisions: section(body, "修订记录"),
    };
  });
}
export async function pullRequest(p: Project) {
  return cached(
    p.id + (p.closed ? "/pr" : "/open-pr"),
    async () => {
      const args = p.branch
        ? ["--head", p.branch]
        : ["--search", `"#${p.number}" in:body`];
      const rows = await gh(p.root, [
        "pr",
        "list",
        ...args,
        "--state",
        p.closed ? "all" : "open",
        "--json",
        "url,body",
        "--limit",
        p.branch ? "1" : "30",
      ]);
      const row = p.branch
        ? rows[0]
        : rows.find((r: Row) =>
            new RegExp(
              `\\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)\\s+#${p.number}\\b`,
              "i",
            ).test(r.body),
          );
      if (
        !row ||
        !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(row.url)
      )
        return null;
      const left = section(row.body, "遗留清单");
      return {
        url: String(row.url),
        left:
          left.length === 1 && /^无[。.]?$/.test(left[0])
            ? []
            : left.length
              ? left
              : undefined,
      };
    },
  );
}
