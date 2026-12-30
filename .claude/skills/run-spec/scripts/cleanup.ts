/**
 * Cleanup command: export cleanupCommand for CLI registration. List spec-owned
 * main records, QA, worktrees, local/origin ticket branches and exact <ticket>.json
 * land journals in the common git directory before deletion. Batch journals identify
 * the owning integration branch; keep the journal and pin with any skipped stage.
 * Dirty/current/
 * mismatched trees and their local/origin branches are retained, with exit 1. Ticket refs
 * may be unmerged and are deleted with -D; worktree removal is never forced.
 * Query origin directly for exact child refs, without fetching. Remote deletion
 * failures name the branch, allow other cleanup to proceed and exit with 1.
 * --dry-run lists the plan and gate result. Integration branches survive.
 * Include exact child ticket .kept directories, listing bounded top-level file
 * counts before any deletion. Unrelated ticket retention directories survive.
 * Remove verify-<child> logs with exact ticket ownership, retaining main logs.
 * Remove this spec's review-spec reports, JSON sidecars
 * and interrupted input snapshot directories, retaining other/default names.
 * Before deleting anything require a posted scorecard covering owned records;
 * dry-run still prints the plan and check result; --no-scorecard bypasses it.
 * Explicit auxiliary bindings never expand deletion; require identical main
 * copies before deleting any worktree or retained directory holding evidence.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { batchResources, withBatchLock } from "./land-resources.ts";
import { probeCleanupReason } from "./probe-tests.ts";
import { rebaseDirectory } from "./land-steps.ts";
import { printKeptDirectory } from "./ignored-artifacts.ts";
import { checkScorecard } from "./scorecard.ts";
import { assertAuxiliaryEvidencePreserved, readRecordBindings } from "./scorecard-records.ts";
import {
  entry,
  CheckFailure,
  dispatchConfig,
  git,
  github,
  issueNumber,
  matchesRecord,
  recordName,
  type Command,
  type Values,
} from "./shared.ts";

const cleanup = (values: Values, numbers: number[]) => {
  const checkout = git(process.cwd(), ["rev-parse", "--show-toplevel"]);
  const run = () => cleanupSpec(values, numbers[0], checkout);
  return values["dry-run"] ? run() : withBatchLock(checkout, run);
};

const cleanupSpec = (values: Values, spec: number, checkout: string): void => {
  const config = dispatchConfig(checkout);
  const trees = git(checkout, ["worktree", "list", "--porcelain"])
    .split("\n\n")
    .map((block) => {
      const lines = block.split("\n");
      return {
        path:
          lines.find((line) => line.startsWith("worktree "))?.slice(9) ?? "",
        branch: lines.find((line) => line.startsWith("branch "))?.slice(7),
      };
    })
    .filter((tree) => tree.path);
  const root = trees[0].path;
  const { endpoint, list } = github(true);
  const tickets = new Set(
    list(`${endpoint(spec)}/sub_issues`).map((child) =>
      issueNumber(String(child.number)),
    ),
  );
  const auxiliary = new Set(readRecordBindings(root, spec, tickets).map((binding) => binding.name).filter((name) =>
    !matchesRecord(name, `review-${spec}`) && ![...tickets].some((ticket) => matchesRecord(name, `gh-${ticket}`))));
  const records = join(root, ".codex-runs");
  const files = existsSync(records)
    ? readdirSync(records, { withFileTypes: true })
        .filter((file) => {
          const name = file.name;
          if (auxiliary.has(recordName(name))) return false;
          return (
            matchesRecord(name, `review-${spec}`) ||
            (name.startsWith(`review-spec-${spec}-`) &&
              (file.isDirectory() ||
                (file.isFile() &&
                  new RegExp(
                    `^review-spec-${spec}-[1-9]\\d*\\.(md|json)$`,
                  ).test(name)))) ||
            [...tickets].some(
              (ticket) =>
                matchesRecord(name, `gh-${ticket}`) ||
                (name.endsWith(".log") &&
                  matchesRecord(name, `verify-${ticket}`)),
            )
          );
        })
        .map((file) => join(records, file.name))
    : [];
  const artifacts = join(root, config.acceptanceRoot, `spec-${spec}`);
  if (existsSync(artifacts)) files.push(artifacts);
  const journals = resolve(
    checkout,
    git(checkout, ["rev-parse", "--git-common-dir"]),
    "run-spec-land",
  );
  const kept: string[] = [];
  for (const ticket of tickets) {
    const journal = join(journals, `${ticket}.json`);
    if (existsSync(journal)) files.push(journal);
    const directory = `${root}.worktrees/.kept/${ticket}`;
    if (existsSync(directory)) {
      kept.push(directory);
      files.push(directory);
    }
  }
  const branches = git(root, [
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/heads/ticket/",
  ])
    .split("\n")
    .filter((branch) =>
      [...tickets].some((ticket) => branch === `ticket/${ticket}`),
    );
  const remoteBranches = git(root, [
    "ls-remote",
    "--heads",
    "origin",
    "refs/heads/ticket/*",
  ])
    .split("\n")
    .map((line) => line.split("\t")[1]?.replace(/^refs\/heads\//, ""))
    .filter((branch): branch is string =>
      [...tickets].some((ticket) => branch === `ticket/${ticket}`),
    );
  const removable: string[] = [];
  const retained = new Set<string>();
  const skipped: string[] = [];
  const batchStages = new Set<string>();
  const pins = new Map<string, string>();
  for (const name of existsSync(journals) ? readdirSync(journals, { withFileTypes: true }) : []) {
    const key = /^batch-([0-9a-f]{64})\.json$/.exec(name.name)?.[1];
    if (!key || !name.isFile()) continue;
    const file = join(journals, name.name);
    const { integration } = JSON.parse(readFileSync(file, "utf8"));
    if (typeof integration !== "string" || !integration.startsWith(`spec/${spec}-`)) continue;
    const { stage, pin } = batchResources(root, key);
    const tree = trees.find((t) => t.path === stage);
    batchStages.add(stage);
    let reason;
    if (!tree && lstatSync(stage, { throwIfNoEntry: false })) reason = "路径不是已登记的 worktree";
    if (tree) {
      if (stage === checkout || tree.branch) reason = "当前工作区或不是分离 HEAD";
      else if (!existsSync(stage)) reason = "worktree 路径不存在";
      else if (rebaseDirectory(stage)) reason = "变基尚未结束";
      else if (git(stage, ["status", "--porcelain"])) reason = "worktree 不干净";
      else reason = probeCleanupReason(stage);
    }
    if (reason) {
      if (tree?.branch) retained.add(tree.branch.replace(/^refs\/heads\//, ""));
      skipped.push(`跳过批量 worktree，保留 ${file} 和 ${pin}：${stage}（${reason}）`);
      continue;
    }
    if (tree) removable.push(stage);
    const head = git(root, ["for-each-ref", "--format=%(objectname)", pin]);
    if (head) pins.set(pin, head);
    files.push(file);
  }
  for (const tree of trees) {
    if (batchStages.has(tree.path)) continue;
    const ticket = [...tickets].find(
      (number) =>
        tree.branch === `refs/heads/ticket/${number}` ||
        tree.path === `${root}.worktrees/${number}`,
    );
    if (ticket === undefined) continue;
    const branch = `ticket/${ticket}`;
    let reason;
    if (tree.path === root || tree.path === checkout)
      reason = "主工作区或当前工作区";
    else if (tree.branch !== `refs/heads/${branch}`)
      reason = `分支不是 ${branch}（可能正在 rebase）`;
    else if (!existsSync(tree.path)) reason = "worktree 路径不存在";
    else if (git(tree.path, ["status", "--porcelain"]))
      reason = "worktree 不干净";
    else reason = probeCleanupReason(tree.path);
    if (reason) {
      retained.add(branch);
      if (tree.branch) retained.add(tree.branch.replace(/^refs\/heads\//, ""));
      skipped.push(`跳过 worktree 并保留分支：${tree.path}（${reason}）`);
    } else removable.push(tree.path);
  }
  const deletable = branches.filter((branch) => !retained.has(branch));
  const deletableRemote = remoteBranches.filter((branch) => !retained.has(branch));
  console.log(
    `清理清单：spec #${spec}${values["dry-run"] ? "（仅预览）" : ""}`,
  );
  for (const file of files) console.log(`删除文件或目录：${file}`);
  for (const directory of kept) printKeptDirectory(directory);
  for (const pin of pins.keys()) console.log(`删除批量引用：${pin}`);
  for (const tree of removable) console.log(`删除 worktree：${tree}`);
  for (const branch of deletable) console.log(`删除分支：${branch}`);
  for (const branch of deletableRemote)
    console.log(`删除远端分支：origin/${branch}`);
  for (const message of skipped) console.log(message);
  if (
    !files.length &&
    !removable.length &&
    !deletable.length &&
    !deletableRemote.length
  )
    console.log("没有可删除的内容。");
  assertAuxiliaryEvidencePreserved(root, spec, tickets, [...removable, ...kept]);
  if (values["no-scorecard"]) console.log("已跳过评分表检查（--no-scorecard）。");
  else checkScorecard(root, spec, tickets, endpoint(spec));
  const remoteFailures: string[] = [];
  if (!values["dry-run"]) {
    for (const tree of removable) {
      if (batchStages.has(tree) && (rebaseDirectory(tree) || git(tree, ["branch", "--show-current"])))
        throw new CheckFailure(`批量 worktree 状态已变化，已保留：${tree}`);
      if (git(tree, ["status", "--porcelain"]))
        throw new CheckFailure(`worktree 不干净，已保留：${tree}`);
      const warning = probeCleanupReason(tree);
      if (warning) throw new CheckFailure(`已保留 ${tree}：${warning}`);
      git(root, ["worktree", "remove", tree]);
      console.log(`已删除 worktree：${tree}`);
    }
    for (const branch of deletable) {
      git(root, ["branch", "-D", branch]);
      console.log(`已删除分支：${branch}`);
    }
    for (const [pin, head] of pins) {
      git(root, ["update-ref", "-d", pin, head]);
      console.log(`已删除批量引用：${pin}`);
    }
    for (const file of files) {
      rmSync(file, { recursive: true, force: true });
      console.log(`已删除文件或目录：${file}`);
    }
    for (const branch of deletableRemote) {
      try {
        git(root, ["push", "origin", "--delete", branch]);
        console.log(`已删除远端分支：origin/${branch}`);
      } catch (error) {
        remoteFailures.push(branch);
        console.error(
          `出错：删除远端分支 origin/${branch} 失败：${(error as Error).message}`,
        );
      }
    }
  }
  if (skipped.length || remoteFailures.length)
    throw new CheckFailure(
      `有 ${skipped.length} 个 worktree 未清理、${remoteFailures.length} 个远端分支删除失败，请处理后重跑 cleanup ${spec}`,
    );
};

export const cleanupCommand: Command = {
  options: { "no-scorecard": { type: "boolean" } },
  positionals: 1,
  execute: cleanup,
  help: `${entry} cleanup <spec> [--dry-run] [--no-scorecard]
读取 spec 的全部子工单，先列清单再删除主工作区的本 spec 派发记录、
审查记录、子工单 verify-<工单号> 验证日志、配置验收根目录下的 spec-<号>/、残留 worktree 和工单分支，
以及 git 公共目录 run-spec-land/ 下这些子工单的续做状态文件。批量日志按集成分支归属，连同对应的 refs/run-spec-land/ 引用、.land-* 工作区清理；有未结束的变基或未提交改动时三者一起保留。
删除 <仓库目录>.worktrees/.kept/<工单>/ 中本 spec 子工单的保留目录；
删除前列出顶层路径和文件数（每个目录最多 20 项），需要的文件请先拷回主工作区。
直接查询 origin，清单列出并删除实际存在的本 spec 子工单远端 ticket/<号> 分支。
远端没有的工单分支不报错；集成分支由 GitHub 合并 PR 后自动删除，本命令不管。
远端分支删除失败会报出分支名，继续其他清理，最后以 1 退出。
记录名只匹配完整编号或编号后接 - 后缀，其他记录保留。
验证日志只匹配 .log 文件，main 和其他 spec 工单的验证日志保留。
同时清理 review-spec-<spec号>-<序号>.md、配对的 .json，以及 review-spec-<spec号>-<随机后缀>/ 输入快照目录。
probe-tests 仍在运行、未还原或移开的文件有新改动时保留工作区。
主工作区、当前工作区、分支不符、路径不存在或不干净的 worktree 跳过，
对应本地与 origin 远端分支同时保留，预览与执行使用同一保留集合，以 1 退出；不强行删除 worktree。
删除任何内容之前检查 spec 上的评分表评论（接受 run-spec-scorecard:v1/v2/v3）；没有有效评论或本 spec 的台账、派发记录
在评分表截点之后有更新时，以 1 退出且不删除任何内容，并提示 scorecard <spec> --post。
评分表还须覆盖当前全部显式 --record 关联集合；新关联旧文件也须重新发布评分表。
关联文件和辅助记录不纳入删除范围；按实际待删除 worktree（含移址路径）及 .kept 清单检查辅助证据；
没有内容一致的主工作区副本时，
清理以 1 退出且不删除任何内容，此保护不因 --no-scorecard 而跳过。
按 branch=spec/<号>-… 和直接子工单 ticket/<号> 归属台账；其他 spec 的新记录不拦截。
--no-scorecard 显式跳过评分表检查，适用于 gh 出错或用户不要评分表。
--dry-run 只读取 GitHub、git 和文件，列出清单及评分表拦截结论，不删除任何内容。`,
};
