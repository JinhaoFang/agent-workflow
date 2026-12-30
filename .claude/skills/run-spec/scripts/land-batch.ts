/**
 * 批量 land：原分支始终不承载其他工单的提交。在分离 HEAD 的工作区按序变基，
 * 用公共 git 目录的日志记录基线、各原始/变基提交、验证凭据和逐张收尾进度。
 * 私有 ref 使候选提交在拆掉验证工作区后仍可续做；冲突保留工作区供 git add。
 * git update-ref 的只读 prepare 事务独占批量操作，进程退出时管道关闭、Git 解锁。
 * 远端快进是发布点：拒推不需回滚本地；确认发布后幂等地快进本地并收尾。
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CheckFailure, dispatchConfig, git, github, ticketIntegration, type Values } from "./shared.ts";
import { checkFastForward, install, rebaseDirectory, registeredTree, saveJournal, ticketCleanup, verificationSignature, verifySelected } from "./land-steps.ts";
import { checkProbeState } from "./probe-tests.ts";
import { batchResources, recoverStage, withBatchLock } from "./land-resources.ts";
import { selectVerification, type VerificationLayer } from "./verification-layer.ts";
import type { VerificationAttempt } from "./verification-ledger.ts";

type Batch = {
  integration: string; base: string; sources: string[]; heads: string[];
  verified?: { signature: string; layer: VerificationLayer };
  published?: boolean; finished?: boolean; copied: number[]; completed?: number[];
};
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const contains = (root: string, tip: string, commit: string) => git(root, ["rev-list", "--count", `${tip}..${commit}`]) === "0";

const pushCandidate = async (root: string, integration: string, tip: string, retry: string) => {
  const grouped = process.platform !== "win32";
  const child = spawn("git", ["push", "--no-follow-tags", "origin", `${tip}:refs/heads/${integration}`],
    { cwd: root, detached: grouped, stdio: "inherit" });
  const stop = (signal: NodeJS.Signals) => {
    if (!child.pid) return;
    try { process.kill(grouped ? -child.pid : child.pid, signal); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
  };
  const interrupt = () => stop("SIGINT");
  const terminate = () => stop("SIGTERM");
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  try {
    const status = await new Promise<number | null>((done, fail) => { child.once("error", fail); child.once("close", done); });
    if (status !== 0) throw new Error(`未确认推送成功；本地集成分支和工单未改动，请重跑 ${retry}`);
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  }
};

export const landBatch = (values: Values, checkout: string, root: string, numbers: number[], attempt: VerificationAttempt) => {
  const run = () => batchAttempt(values, checkout, root, numbers, attempt);
  return values["dry-run"] ? run() : withBatchLock(root, run);
};

const batchAttempt = async (values: Values, checkout: string, root: string, numbers: number[], attempt: VerificationAttempt) => {
  const config = dispatchConfig(checkout);
  const { endpoint } = github(true);
  const parents = numbers.map((number) => ticketIntegration(root, endpoint(number)));
  const { spec, integration } = parents[0];
  if (parents.some((parent) => parent.integration !== integration)) throw new CheckFailure("批量 land 的工单必须属于同一个 spec");
  const cleanRoot = () => {
    if (git(root, ["branch", "--show-current"]) !== integration || git(root, ["status", "--porcelain"]))
      throw new CheckFailure(`主工作区必须干净且在 ${integration}：${root}`);
    return git(root, ["rev-parse", "HEAD"]);
  };
  const current = cleanRoot();
  const key = digest(numbers);
  const file = resolve(root, git(root, ["rev-parse", "--git-common-dir"]), "run-spec-land", `batch-${key}.json`);
  const { stage, pin } = batchResources(root, key);
  let previous: Batch | undefined = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
  const sourceOf = (number: number) => git(root, ["for-each-ref", "--format=%(objectname)", `refs/heads/ticket/${number}`]);
  if (previous?.finished) {
    const sources = numbers.map(sourceOf);
    if (sources.every((s, i) => s && !contains(root, current, s) && registeredTree(root, `${root}.worktrees/${numbers[i]}`))) previous = undefined;
    else if (sources.some(Boolean)) throw new CheckFailure("上次整批已收尾；本轮请只合并有新提交的返工工单");
  }
  const completed = new Set(previous?.completed);
  if (previous?.published && !previous.completed) {
    for (const n of previous.copied) {
      const source = sourceOf(n);
      if (previous.finished || !source || (previous.sources[numbers.indexOf(n)] !== source && contains(root, source, previous.heads.at(-1)!))) completed.add(n);
    }
  }
  const inspect = (number: number, copied: boolean) => {
    if (completed.has(number)) return { source: previous!.sources[numbers.indexOf(number)], registered: false, branchExists: false };
    const branch = `ticket/${number}`;
    const tree = `${root}.worktrees/${number}`;
    const registered = registeredTree(root, tree);
    const source = sourceOf(number);
    if (registered !== existsSync(tree) || (!registered && !copied)) throw new CheckFailure(`工单 worktree 状态不符：${tree}`);
    if (registered) checkProbeState(tree);
    if (registered && (git(tree, ["branch", "--show-current"]) !== branch || rebaseDirectory(tree) || git(tree, ["status", "--porcelain"])))
      throw new CheckFailure(`工单 #${number} 必须在干净的 ${branch} 上：${tree}`);
    return { source, registered, branchExists: Boolean(source) };
  };
  const tickets = numbers.map((n) => inspect(n, Boolean(previous?.published && previous.copied.includes(n))));
  const sources = tickets.map((t) => t.source);
  if (!previous?.published) {
    for (const [i, source] of sources.entries()) if (contains(root, current, source))
      throw new CheckFailure(`ticket/${numbers[i]} 相对 ${integration} 没有新提交`);
  }
  const same = previous?.integration === integration && previous.base === current && previous.sources.every((s, i) => s === sources[i]);
  if (previous?.published && (previous.integration !== integration || (previous.base !== current && !contains(root, current, previous.heads.at(-1)!))))
    throw new CheckFailure("上次发布后的集成分支已变化，未继续收尾；请先核对远端和本地提交");
  const state: Batch = previous && (same || previous.published) ? previous : { integration, base: current, sources, heads: [], copied: [], completed: [] };
  const save = () => saveJournal(file, state);
  const command = `land ${numbers.join(" ")}`;
  const members = numbers.map((n) => `#${n}`).join(" → ");
  const checkSources = () => numbers.map((n, i) => {
    const copied = Boolean(state.published && state.copied.includes(n));
    const ticket = inspect(n, copied);
    if ((ticket.source || !copied) && ticket.source !== state.sources[i])
      throw new CheckFailure(`工单 #${n} 的提交已变化，未继续；请核对后重跑 ${command}`);
    return ticket;
  });
  const removeStage = (published = false) => {
    if (!registeredTree(root, stage)) return;
    if (git(stage, ["branch", "--show-current"]) || rebaseDirectory(stage) || git(stage, ["status", "--porcelain"]))
      throw new CheckFailure(`批量工作区并非干净、空闲的分离 HEAD，已保留：${stage}。如要放弃已有冲突，请先在此目录 git rebase --abort`);
    recoverStage(config, root, stage, spec, numbers[0], published);
    git(root, ["worktree", "remove", stage]);
  };
  console.log(`${values["dry-run"] ? "批量合并计划" : "批量合并"}：${members} → ${integration}`);
  if (values["dry-run"]) {
    console.log(state.published ? "整批已发布，只续做本地快进和逐张收尾，不重复验证或推送。"
      : `${state.verified ? "已记录通过的验证，重跑时核对提交和验证要求。" : "按顺序变基到前一张之上，只安装、验证一次。"}发布后逐张收尾。批量工作区：${stage}`);
    numbers.forEach((n, i) => {
      if (completed.has(n)) console.log(`工单 #${n} 已收尾，跳过`);
      else ticketCleanup(config, root, spec, n).preview(tickets[i].registered, tickets[i].branchExists, state.copied.includes(n));
    });
    if (state.verified && registeredTree(root, stage)) recoverStage(config, root, stage, spec, numbers[0], true, true);
    return;
  }
  if (!state.published) {
    if (state !== previous) {
      if (previous) removeStage();
      else if (registeredTree(root, stage) || existsSync(stage)) throw new CheckFailure(`批量工作区路径已占用：${stage}`);
      save();
    }
    const ensureStage = (commit: string) => {
      if (!registeredTree(root, stage)) git(root, ["worktree", "add", "--detach", stage, commit]);
      if (git(stage, ["branch", "--show-current"])) throw new CheckFailure(`批量工作区必须是分离 HEAD：${stage}`);
    };
    attempt.step = "rebase";
    for (let i = state.heads.length; i < numbers.length; i++) {
      const onto = state.heads.at(-1) ?? state.base;
      ensureStage(onto);
      const pending = rebaseDirectory(stage);
      const hint = `工单 #${numbers[i]} 变基未完成：${stage}。请在该目录解决冲突、git add 暂存，再重跑 ${command}。`;
      if (pending) {
        if (readFileSync(join(pending, "orig-head"), "utf8").trim() !== sources[i] || readFileSync(join(pending, "onto"), "utf8").trim() !== onto)
          throw new CheckFailure(`批量工作区的 rebase 与当前工单不符：${stage}`);
        if (git(stage, ["diff", "--name-only"]) || git(stage, ["ls-files", "--others", "--exclude-standard"])) throw new CheckFailure(hint);
      } else if (git(stage, ["status", "--porcelain"])) throw new CheckFailure(`批量工作区不干净：${stage}`);
      const result = spawnSync("git", ["-c", "rebase.updateRefs=false", "rebase", ...(pending ? ["--continue"] : [onto, sources[i]])], {
        cwd: stage, env: { ...process.env, GIT_EDITOR: "true" }, encoding: "utf8" });
      if (result.status !== 0) {
        if (rebaseDirectory(stage)) throw new CheckFailure(`${hint}\n${result.stdout.trim()}\n${result.stderr.trim()}`);
        throw new Error(`工单 #${numbers[i]} 变基失败：${result.error?.message ?? result.stderr}`);
      }
      const head = git(stage, ["rev-parse", "HEAD"]);
      if (!contains(root, head, onto)) throw new CheckFailure(`工单 #${numbers[i]} 变基结果未包含前一提交`);
      state.heads.push(head);
      git(root, ["update-ref", pin, head]);
      save();
    }
    const tip = state.heads.at(-1)!;
    const layers = state.heads.map((head, i) => {
      const selected = selectVerification(config, root, { base: state.heads[i - 1] ?? state.base, head });
      console.log(`#${numbers[i]}：${sources[i].slice(0, 12)} → ${head.slice(0, 12)}；${selected.layer}（${selected.reason}）`);
      return selected;
    });
    const selected = layers.find((value) => value.layer === "full") ?? layers[0];
    const signature = verificationSignature(config, root, tip, selected);
    attempt.layer = selected.layer;
    const cleanStage = () => {
      if (git(stage, ["branch", "--show-current"]) || rebaseDirectory(stage) || git(stage, ["rev-parse", "HEAD"]) !== tip || git(stage, ["status", "--porcelain"]))
        throw new CheckFailure(`批量工作区不再是干净的候选提交：${stage}`);
    };
    if (state.verified?.signature === signature) {
      if (registeredTree(root, stage)) cleanStage();
      console.log("批量提交与验证要求未变，跳过已通过的验证");
    } else {
      if (state.verified) {
        removeStage();
        delete state.verified;
        save();
      }
      ensureStage(tip);
      cleanStage();
      attempt.step = "install";
      for (const directory of config.symlinkDirectories) {
        const source = join(root, directory);
        const target = join(stage, directory);
        if (!statSync(source).isDirectory()) throw new Error(`软链接来源不是目录：${source}`);
        for (let parent = dirname(target); parent !== resolve(stage); parent = dirname(parent)) {
          if (lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink()) throw new CheckFailure(`软链接父目录不能是链接：${parent}`);
        }
        if (git(stage, ["ls-files", "--", directory]))
          throw new CheckFailure(`软链接目标不能覆盖候选提交中的文件或链接：${target}`);
        mkdirSync(dirname(target), { recursive: true });
        if (!existsSync(target)) symlinkSync(source, target, "dir");
        else if (!lstatSync(target).isSymbolicLink() || realpathSync(target) !== realpathSync(source)) throw new CheckFailure(`目标软链接不匹配：${target}`);
      }
      install(config, root, stage, true);
      cleanStage();
      console.log(`批量验证 ${members}：${JSON.stringify(selected.command)}（${stage}）`);
      try {
        await verifySelected(config, root, checkout, stage, selected, attempt);
        cleanStage();
      } catch (error) {
        console.error(`出错：批量验证未通过：${members}。原工单工作区均保留。先看验证程序上面的失败项和各工单提交；可用 ${numbers.map((n) => `verify ${n}`).join("、")} 排查，或分别执行 ${numbers.map((n) => `land ${n}`).join("、")}。`);
        if (!git(stage, ["status", "--porcelain"])) {
          removeStage();
          const saved = join(`${root}.worktrees/.kept/${numbers[0]}`, config.acceptanceRoot, `spec-${spec}`);
          console.error(`本次批量验收产物（如有）的保留目录：${saved}`);
        } else console.error(`批量工作区有未提交改动，验证现场保留在：${stage}`);
        throw error;
      }
      state.verified = { signature, layer: selected.layer };
      save();
    }
    attempt.step = "preflight";
    checkSources();
    if (cleanRoot() !== state.base) throw new CheckFailure(`验证期间集成分支已变化，未推送；请重跑 ${command}`);
    checkFastForward(root, tip);
    attempt.step = "push";
    await pushCandidate(root, integration, tip, command);
    state.published = true;
    save();
    console.log(`已推送整批候选提交 ${tip} → origin/${integration}`);
  }
  attempt.step = "merge";
  const tip = state.heads.at(-1)!;
  attempt.layer = state.verified!.layer;
  const local = cleanRoot();
  if (!contains(root, local, tip)) {
    if (local !== state.base) throw new CheckFailure(`已发布，但本地基线变化；请核对 ${integration} 后重跑 ${command}`);
    git(root, ["merge", "--no-overwrite-ignore", "--ff-only", tip]);
  }
  console.log(`已整批快进合入 ${integration}，逐张收尾`);
  const remaining = checkSources();
  for (const [i, n] of numbers.entries()) {
    if (completed.has(n)) continue;
    const { registered, branchExists } = remaining[i];
    ticketCleanup(config, root, spec, n).finish(attempt, registered, branchExists, state.copied.includes(n), () => {
      state.copied.push(n);
      save();
    }, state.sources[i]);
    completed.add(n);
    state.completed = [...completed];
    save();
  }
  if (!state.finished) {
    attempt.step = "retain";
    removeStage(true);
    if (git(root, ["for-each-ref", "--format=%(objectname)", pin])) git(root, ["update-ref", "-d", pin, tip]);
    state.finished = true;
    save();
  }
};
