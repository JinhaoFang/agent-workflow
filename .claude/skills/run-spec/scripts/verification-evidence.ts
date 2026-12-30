/**
 * 失败名称会随评分表公开，只从有框架上下文的报告段取名；不采信单行标记、调用栈或嵌套命令打印的 JSON。
 * 逐行去色，保留有限的报告状态；同一轮执行的重复失败只记一次。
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
  const goRuns = new Set<string>();
  let previous = "";
  let nodeFailures = false;
  let tapReport = false;
  let pytest = false;
  let playwright = 0;
  let vitest = 0;
  let vitestHeader = false;
  for (const raw of lines) for (const part of raw.split("\r")) {
    const untrimmed = stripVTControlCharacters(part);
    const line = untrimmed.trim();
    if (!line || /^[✓✘] +\d+ +.+ › .+/.test(line)) continue;
    if (/^=+ short test summary info =+$/.test(line)) {
      pytest = true;
      continue;
    }
    if (pytest) {
      const summary = /^(?:FAILED|ERROR)\s+(\S+?\.py::[^\s\[]+(?:\[.*?\])?)(?:\s+-\s+.*)?$/.exec(line);
      if (summary) {
        names.add(summary[1]);
        continue;
      }
      if (/^(?:=+ )?(?:\d+ (?:failed|passed|skipped|deselected|xfailed|xpassed|warnings?|errors?|rerun)\b|no tests ran)(?:.* =+|.* in [\d.]+s(?: \([\d:]+\))?)$/.test(line)) {
        pytest = false;
        continue;
      }
      if (/^(?:SKIPPED|XFAIL|XPASS|PASSED)\s/.test(line)) continue;
    }
    const before = previous;
    previous = line;

    if (line === "✖ failing tests:") nodeFailures = true;
    if (line.startsWith("ℹ tests ")) nodeFailures = false;
    if (nodeFailures && /^test at .+:\d+:\d+$/.test(before)) {
      const failure = /^✖\s+(.+?)\s+\([\d.]+ms\)$/.exec(line);
      if (failure) names.add(failure[1]);
    }
    if (/^TAP version \d+$/.test(line)) tapReport = true;
    if (/^1\.\.\d+\s*$/.test(untrimmed)) tapReport = false;
    const tap = /^not ok \d+ - (.+)$/.exec(line)?.[1];
    if (tapReport && tap && before === `# Subtest: ${tap}` && !/\s+#\s*(?:TODO|SKIP)\b/i.test(tap)) names.add(tap);

    if (/^={10,}$/.test(before)) {
      const unit = /^(?:FAIL|ERROR):\s+\w+\s+\(([\w.]+)\)$/.exec(line);
      if (unit) names.add(unit[1]);
    }

    if (playwright) {
      const summary = /^((?:\[[^\]]+\] › )?[^✓✘›]+?\.[cm]?[jt]sx?):\d+:\d+( › .+)$/.exec(line);
      if (summary) {
        names.add((summary[1] + summary[2]).replace(/\s+─+$/, "").trimEnd());
        playwright--;
      } else playwright = 0;
    }
    const count = /^(\d+) failed$/.exec(line);
    if (count) playwright = Number(count[1]);

    const section = /^⎯+ Failed Tests (\d+) ⎯+$/.exec(line);
    if (section) vitest = Number(section[1]);
    if (vitest && vitestHeader) {
      const summary = /^FAIL\s+(.+?\.[cm]?[jt]sx?)\s+>\s+(.+)$/.exec(line);
      if (summary) {
        names.add(`${summary[1]} > ${summary[2]}`);
        vitest--;
      }
      vitestHeader = !!summary;
    } else vitestHeader = false;
    if (section || /^⎯+\[\d+\/\d+\]⎯+$/.test(line)) vitestHeader = true;

    const run = /^=== RUN\s+(\S+)$/.exec(line);
    if (run) goRuns.add(run[1]);
    const go = /^--- FAIL:\s+(\S+)\s+\([\d.]+s\)$/.exec(line);
    if (go && goRuns.delete(go[1])) names.add(go[1]);
    if (/^(?:FAIL|PASS)$/.test(line)) goRuns.clear();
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
