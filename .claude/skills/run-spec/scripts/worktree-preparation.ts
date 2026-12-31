/**
 * 工单与临时 worktree 共用软链接的只读预检、接线和配置的安装命令。
 * 已有工单可复用匹配的链接；安装后回调允许工单在判定成败前保存安装快照。
 */
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, realpathSync, statSync, symlinkSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { CheckFailure, git } from "./shared.ts";

export const planLinks = (root: string, worktree: string, directories: string[], ref: string, existing = false, refLabel = "集成分支") => directories.map(directory => {
  const source = join(root, directory);
  const target = join(worktree, directory);
  if (!existsSync(source) || !statSync(source).isDirectory()) throw new Error(`软链接来源目录不存在：${source}`);
  if (existing) {
    const entry = lstatSync(target, { throwIfNoEntry: false });
    if (entry && (!entry.isSymbolicLink() || realpathSync(target) !== realpathSync(source))) throw new CheckFailure(`目标软链接不匹配：${target}`);
    return { source, target, create: !entry };
  }
  if (git(root, ["ls-tree", "-r", "--name-only", ref, "--", directory])) throw new Error(`软链接目标在${refLabel}中已有文件：${directory}`);
  return { source, target, create: true };
});

export const connectLinks = (worktree: string, links: ReturnType<typeof planLinks>) => {
  for (const { source, target, create } of links) {
    if (create) {
      mkdirSync(dirname(target), { recursive: true });
      symlinkSync(source, target, "dir");
    }
    console.log(`已接好只读软链接：${relative(worktree, target)}`);
  }
};

export const installWorktree = (worktree: string, [program, ...args]: string[], env: NodeJS.ProcessEnv, failure: string, afterInstall?: () => void) => {
  const result = spawnSync(program, args, { cwd: worktree, env, stdio: ["inherit", "pipe", "pipe"], encoding: "utf8", maxBuffer: Infinity });
  afterInstall?.();
  if (result.error || result.status !== 0) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    throw new Error(failure);
  }
};
