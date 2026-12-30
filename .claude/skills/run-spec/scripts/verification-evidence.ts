/**
 * 只认测试报告里的失败标记，不从调用栈、包名或预算错误猜用例名。逐行去色，
 * 去掉报告序号、源行号和耗时；同一轮执行的详情和摘要只记一次。
 * 完整验证的代码凭据只取干净工作区，使用 Git 树中非测试路径的模式、对象及文件名，
 * 不依赖收尾时工单分支、worktree 或旧提交是否仍然存在。
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { stripVTControlCharacters } from "node:util";
import { fileLines } from "./scorecard-input.ts";
import { git } from "./shared.ts";

export const failedTestNames = (lines: Iterable<string>): string[] => {
  const names = new Set<string>();
  const vitestDetails = new Map<string, Set<string>>();
  const vitestSummaries = new Set<string>();
  let vitestFile: string | undefined;
  let playwrightSummary = false;
  for (const raw of lines) for (const part of raw.split("\r")) {
    const line = stripVTControlCharacters(part).trim();
    if (!line) continue;
    const file = /^[❯✓]\s+(.+?\.[cm]?[jt]sx?)\s+\(\d+ tests?\b/.exec(line);
    if (file) { vitestFile = file[1]; continue; }
    const detail = /^×\s+(.+?)\s+\d+(?:\.\d+)?\s*ms$/.exec(line);
    if (vitestFile && detail) {
      const titles = vitestDetails.get(vitestFile) ?? new Set<string>();
      titles.add(detail[1]);
      vitestDetails.set(vitestFile, titles);
      continue;
    }
    const summary = /^FAIL\s+(.+?\.[cm]?[jt]sx?)\s+>\s+(.+)$/.exec(line);
    if (summary) {
      vitestSummaries.add(summary[1]);
      names.add(`${summary[1]} > ${summary[2]}`);
      continue;
    }
    if (/^\d+ failed$/.test(line)) { playwrightSummary = true; continue; }
    const marked = /^(?:(?:\.*\s*[✘×x]\s+\d+|\d+\))\s+)(.+)$/.exec(line);
    const candidate = (marked?.[1] ?? (playwrightSummary ? line : ""))
      .match(/^((?:\[[^\]]+\] › )?[^✓✘›]+?\.[cm]?[jt]sx?):\d+:\d+( › .+)$/);
    if (candidate) {
      names.add((candidate[1] + candidate[2]).replace(/\s+─+$/, "").replace(/\s+\([\d.]+(?:ms|s|m)\)$/, "").replace(/\s+\(retry #\d+\)$/, "").trimEnd());
      continue;
    }
    playwrightSummary = false;
    const nested = /^出错：(验证失败（退出码 \d+，)?失败用例：(\[.*\])(?:，日志：|；完整日志：)/.exec(line);
    if (nested) {
      try {
        const listed: unknown = JSON.parse(nested[2]);
        if (Array.isArray(listed)) for (const n of listed) if (typeof n === "string" && n.trim()) names.add(n);
      } catch { continue; }
    }
    const name = /^(?:FAILED|ERROR)\s+(.+?\.py::[^\s\[]+(?:\[.*?\])?)(?:\s+-\s+.*)?$/.exec(line)?.[1]
      ?? /^(.+?\.py::.+?)\s+(?:FAILED|ERROR)(?:\s+\[\s*\d+%\])?$/.exec(line)?.[1]
      ?? /^--- FAIL:\s+(\S+)\s+\([\d.]+s\)$/.exec(line)?.[1]
      ?? /^not ok \d+\s+-\s+(.+)$/.exec(line)?.[1]?.replace(/\s+# (?:time|duration_ms)=.*$/, "")
      ?? /^✖\s+(.+?)\s+\([\d.]+ms\)$/.exec(line)?.[1]
      ?? /^(?:FAIL|ERROR):\s+\w+\s+\(([\w.]+)\)$/.exec(line)?.[1];
    if (name && !/\s+#\s*(?:TODO|SKIP)\b/i.test(name)) names.add(name);
  }
  for (const [file, titles] of vitestDetails) if (!vitestSummaries.has(file)) {
    for (const title of titles) names.add(`${file} > ${title}`);
  }
  return [...names];
};

export function* logLines(path: string) {
  for (const { text } of fileLines(path)) yield text;
}

export const cleanHead = (cwd: string): string | null => {
  try {
    return git(cwd, ["status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none"]) ? null : git(cwd, ["rev-parse", "--verify", "HEAD"]);
  } catch { return null; }
};

const testPath = /(?:^|\/)(?:__tests__|tests?|e2e)\/|(?:^|\/)test_[^/]+\.py$|_test\.(?:go|py)$|\.(?:test|spec)\.[cm]?[jt]sx?$/;
export const productSnapshot = (cwd: string, head: string | null): string | null => {
  if (!head || cleanHead(cwd) !== head) return null;
  const tree = spawnSync("git", ["ls-tree", "-r", "-z", head], { cwd, maxBuffer: Infinity });
  if (tree.status !== 0) return null;
  const hash = createHash("sha256");
  for (const entry of tree.stdout.toString("latin1").split("\0")) {
    if (entry && !testPath.test(entry.slice(entry.indexOf("\t") + 1))) hash.update(entry + "\0", "latin1");
  }
  return hash.digest("hex");
};
