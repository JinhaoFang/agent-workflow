/**
 * 单张和批量 land 共用的步骤。锁和台账只包实际验证；安装失败回放日志。
 * 逐张收尾复制原工单的记录与 QA，批量验证产物另由 land-resources 收回。
 * 快进前只检查候选新增路径及其父路径，不遍历无关的本机缓存。
 * 日志在 git 公共目录原子替换。批量删除未变基的原分支时须核对其原始提交。
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { artifactLeaves, keepIgnoredArtifacts, prepareInstallationSnapshot } from "./ignored-artifacts.ts";
import { CheckFailure, git, matchesRecord, verificationEnvironment, type DispatchConfig } from "./shared.ts";
import { pathsFromGit, printVerificationLayer, type selectVerification } from "./verification-layer.ts";
import type { VerificationAttempt } from "./verification-ledger.ts";

export const saveJournal = (file: string, journal: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(journal));
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
};

export const registeredTree = (root: string, worktree: string) => git(root, ["worktree", "list", "--porcelain"])
  .split("\n\n").some((block) => block.split("\n").includes(`worktree ${worktree}`));

export const rebaseDirectory = (cwd: string) => ["rebase-merge", "rebase-apply"]
  .map((name) => resolve(cwd, git(cwd, ["rev-parse", "--git-path", name])))
  .find(existsSync);

export const checkFastForward = (root: string, tip: string) => {
  const added = pathsFromGit(root, ["diff", "--no-renames", "--diff-filter=A", "--name-only", "-z", "HEAD", tip, "--"]);
  for (const path of added) {
    let prefix = "";
    for (const part of path.split("/")) {
      prefix = prefix ? `${prefix}/${part}` : part;
      const entry = lstatSync(join(root, prefix), { throwIfNoEntry: false });
      if (!entry) break;
      if (prefix !== path && entry.isDirectory()) continue;
      const [local] = pathsFromGit(root, ["--literal-pathspecs", "ls-files", "--others", "-z", "--", prefix]);
      if (local) throw new CheckFailure(`快进会覆盖主工作区的本机文件：${local}。请移开后重跑原命令`);
      break;
    }
  }
};

export const install = (config: DispatchConfig, root: string, worktree: string, isolated = false) => {
  const save = prepareInstallationSnapshot(worktree, config.symlinkDirectories, false, !isolated);
  const [program, ...args] = config.installCommand;
  const result = spawnSync(program, args, { cwd: worktree,
    env: { ...process.env, ...verificationEnvironment(config, root) },
    stdio: ["inherit", "pipe", "pipe"], encoding: "utf8", maxBuffer: Infinity });
  save();
  if (result.error || result.signal || result.status !== 0) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.error || result.signal) throw new Error("安装命令运行出错；未验证、未合并，worktree 已保留，请处理后重跑");
    throw new CheckFailure("安装未通过；未验证、未合并，worktree 已保留，请处理后重跑");
  }
  console.log("安装命令已完成");
};

export const verificationSignature = (config: DispatchConfig, root: string, tip: string, selected: ReturnType<typeof selectVerification>) =>
  createHash("sha256").update(JSON.stringify([tip, selected.layer, selected.command, config.installCommand,
    config.symlinkDirectories, verificationEnvironment(config, root)])).digest("hex");

export const verifySelected = async (config: DispatchConfig, root: string, checkout: string, cwd: string,
  selected: ReturnType<typeof selectVerification>, attempt: VerificationAttempt, merged = false) => {
  printVerificationLayer(config, selected);
  attempt.layer = selected.layer;
  const [program, ...args] = selected.command;
  const result = await attempt.run(checkout, selected.layer === "full" && config.exclusiveVerification,
    program, args, { cwd, env: { ...process.env, ...verificationEnvironment(config, root) }, stdio: "inherit" });
  const next = merged ? "未继续清理，worktree 已保留" : "未合并，worktree 已保留";
  if (result.error || result.signal) throw new Error(`验证命令运行出错；${next}`);
  if (result.status !== 0) throw new CheckFailure(`验证未通过；${next}`);
  if (git(cwd, ["status", "--porcelain"])) throw new CheckFailure(`验证后 worktree 不干净；未合并：${cwd}`);
  console.log("验证已通过");
  return selected.layer;
};

export const ticketCleanup = (config: DispatchConfig, root: string, spec: number, ticket: number) => {
  const branch = `ticket/${ticket}`;
  const worktree = `${root}.worktrees/${ticket}`;
  const specArtifacts = join(config.acceptanceRoot, `spec-${spec}`);
  const artifacts = join(specArtifacts, String(ticket));
  const records = join(worktree, ".codex-runs");
  const names = existsSync(records) ? readdirSync(records).filter((name) => matchesRecord(name, `gh-${ticket}`)) : [];
  const copyPaths = () => artifactLeaves(worktree, [...names.map((name) => `.codex-runs/${name}`), artifacts]);
  const checkedCopyPaths = (dryRun: boolean): string[] => {
    const copied: string[] = [];
    for (const path of copyPaths()) {
      const source = join(worktree, path);
      const target = join(root, path);
      const matchesCopy = (): boolean => {
        try {
          const from = lstatSync(source);
          const to = lstatSync(target);
          if (from.isSymbolicLink()) return to.isSymbolicLink() && readlinkSync(source) === readlinkSync(target);
          if (from.isDirectory()) return to.isDirectory();
          return from.isFile() && to.isFile() && readFileSync(source).equals(readFileSync(target));
        } catch { return false; }
      };
      if (matchesCopy()) { copied.push(path); continue; }
      try {
        let parent = dirname(target);
        while (!existsSync(parent)) parent = dirname(parent);
        if (!lstatSync(parent).isDirectory()) throw new Error("主工作区副本的父路径不是目录");
        if (existsSync(target) && lstatSync(source).isDirectory() !== lstatSync(target).isDirectory())
          throw new Error("主工作区副本与源条目的文件类型不一致");
        if (!dryRun) {
          mkdirSync(dirname(target), { recursive: true });
          cpSync(source, target, { recursive: true, verbatimSymlinks: true });
          if (!matchesCopy()) throw new Error("复制后内容仍不一致");
        }
        copied.push(path);
        console.log(`${dryRun ? "将重新复制" : "已重新复制"}：${path} → ${target}`);
      } catch (error) {
        console.log(`重新复制失败，${dryRun ? "将移入" : "移入"}保留目录：${path}（${(error as Error).message}）`);
      }
    }
    return copied;
  };
  const retain = (dryRun: boolean, copied: string[]) => keepIgnoredArtifacts(worktree, config.symlinkDirectories,
    `${root}.worktrees/.kept/${ticket}`, dryRun, copied, config.disposableIgnored, [".codex-runs", specArtifacts]);
  return {
    preview(registered: boolean, branchExists: boolean, copied: boolean) {
      if (copied) console.log("复制派发记录和验收产物已完成，跳过");
      else {
        console.log(`复制派发记录：${names.join("、") || "无"} → ${join(root, ".codex-runs")}`);
        console.log(`复制验收产物：${join(worktree, artifacts)} → ${join(root, artifacts)}`);
      }
      if (registered && existsSync(worktree)) retain(true, copied ? checkedCopyPaths(true) : copyPaths());
      console.log(!registered && !existsSync(worktree) ? "删除 worktree 已完成，跳过" : `删除 worktree：${worktree}`);
      console.log(branchExists ? `删除分支：${branch}` : "删除分支已完成，跳过");
    },
    finish(attempt: VerificationAttempt, registered: boolean, branchExists: boolean, copied: boolean,
      onCopy: (paths: string[]) => void, original?: string) {
      if (copied) console.log("复制派发记录和验收产物已完成，跳过");
      else {
        attempt.step = "copy";
        const paths = copyPaths();
        if (names.length) mkdirSync(join(root, ".codex-runs"), { recursive: true });
        for (const name of names) cpSync(join(records, name), join(root, ".codex-runs", name), { recursive: true });
        const source = join(worktree, artifacts);
        if (existsSync(source)) {
          mkdirSync(join(root, artifacts), { recursive: true });
          cpSync(source, join(root, artifacts), { recursive: true });
        }
        onCopy(paths);
        console.log(`已复制派发记录（${names.length} 项）和验收产物：${join(root, artifacts)}`);
      }
      if (!registered && !existsSync(worktree)) console.log("删除 worktree 已完成，跳过");
      else {
        attempt.step = "retain";
        retain(false, checkedCopyPaths(false));
        attempt.step = "remove-worktree";
        git(root, ["worktree", "remove", worktree]);
        console.log(`已删除 worktree：${worktree}`);
      }
      if (!branchExists) console.log("删除分支已完成，跳过");
      else {
        attempt.step = "remove-branch";
        if (original) {
          if (git(root, ["worktree", "list", "--porcelain"]).split("\n").includes(`branch refs/heads/${branch}`))
            throw new CheckFailure(`分支已被其他 worktree 使用，未删除：${branch}`);
          git(root, ["update-ref", "-d", `refs/heads/${branch}`, original]);
        } else git(root, ["branch", "-d", branch]);
        console.log(`已删除分支：${branch}`);
      }
    },
  };
};
