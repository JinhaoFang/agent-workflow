/**
 * 辅助派发统一入口：按席位解析任务，review 列表逐项运行同一提示并保存批次清单。
 * 默认在调用工作区执行；指定 --ref 时逐份准备和回收临时工作区。记录与精确关联统一写主工作区。
 * 批次名共用前缀，每份用 -<序号>-<框架>，重名为整个前缀追加 -2、-3。
 * 失败也保留关联与清单，继续其余审查份；不写 GitHub、不创建工单 worktree。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { adapterFor } from "./dispatch/adapters.ts";
import { probeInstruction } from "./probe-tests.ts";
import { runSeat } from "./run-seat.ts";
import { runInWorktree, temporaryPlan } from "./temporary-worktree.ts";
import { taskDetails } from "./dispatch/protocol.ts";
import { describeSeat, loadSeatConfiguration, resolveSeat, seatNames } from "./dispatch/settings.ts";
import { registerRecordBindings, readRecordBindings } from "./scorecard-bindings.ts";
import { dispatchConfig, entry, git, github, issueNumber, recordName, usageError, type Command, type Values } from "./shared.ts";

const run = async (values: Values, _numbers: number[], args: string[]): Promise<void> => {
  const seat = values.seat as string;
  if (!seatNames.includes(seat as typeof seatNames[number])) throw usageError("必须用 --seat 指定有效席位。", runCommand.help);
  const spec = values.spec === undefined ? undefined : issueNumber(values.spec as string);
  const cwd = git(process.cwd(), ["rev-parse", "--show-toplevel"]);
  const root = git(cwd, ["worktree", "list", "--porcelain"]).split("\n")[0].slice(9);
  const overrides = Object.fromEntries(["work-type", "agent", "model", "effort", "permission"].flatMap(key => values[key] === undefined ? [] : [[key, values[key] as string]]));
  const ref = values.ref as string | undefined;
  if (ref !== undefined && !ref.trim()) throw usageError("--ref 需要提交或分支名。", runCommand.help);
  const commit = ref === undefined ? undefined : git(cwd, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]);
  const config = commit ? dispatchConfig(cwd) : undefined;
  const settings = resolveSeat(config?.seatConfiguration ?? loadSeatConfiguration(cwd), seat, overrides["work-type"], overrides);
  const plans = commit && config ? settings.map(() => temporaryPlan(root, commit, config)) : [];
  const opts: Record<string, string> = values.name === undefined ? {} : { name: values.name as string };
  if (["engineering", "review", "research"].includes(seat)) opts.role = "engineering";
  const details = taskDetails(cwd, { task: args[0], extra: "", opts: commit ? { ...opts, role: "" } : opts });
  const targetRoleDoc = commit && opts.role ? `docs/roles/${opts.role}.md` : undefined;
  if (targetRoleDoc) git(cwd, ["cat-file", "-e", `${commit}:${targetRoleDoc}`]);
  const task = details.spec ? readFileSync(resolve(cwd, details.spec), "utf8") : args[0];
  if (!task.trim()) throw usageError("任务内容不能为空。", runCommand.help);
  const fallbackName = /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(details.name) ? details.name : `task-${Date.now()}`;
  const reviewPrefix = `review-${spec}`;
  const requested = values.name as string | undefined ?? (seat === "review" && spec ? reviewPrefix : fallbackName);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(requested) || ["scorecard-records", "verification"].includes(requested)) throw usageError("记录名只含字母、数字、下划线、连字符，并以字母或数字开头。", runCommand.help);
  if (seat === "review" && spec && requested !== reviewPrefix && !requested.startsWith(`${reviewPrefix}-`)) throw usageError(`带 --spec 的 review 记录名必须以 ${reviewPrefix} 开头。`, runCommand.help);
  const used = new Set([root, cwd].flatMap(checkout => {
    const directory = join(checkout, ".codex-runs");
    return existsSync(directory) ? readdirSync(directory).map(recordName) : [];
  }));
  let tickets = new Set<number>();
  if (spec !== undefined) {
    const api = github(false);
    api.issue(spec);
    tickets = new Set(api.list(`${api.endpoint(spec)}/sub_issues`).map(issue => issue.number));
    for (const binding of readRecordBindings(root, spec, tickets)) used.add(binding.name);
  }
  const occupied = (prefix: string) => used.has(prefix) || settings.some((setting, index) => used.has(`${prefix}-${index + 1}-${setting.agent}`));
  let prefix = requested;
  let suffix = 2;
  const selectNames = () => {
    while (occupied(prefix)) prefix = `${requested}-${suffix++}`;
    return settings.map((setting, index) => settings.length === 1 ? prefix : `${prefix}-${index + 1}-${setting.agent}`);
  };
  let names = selectNames();
  const dryRun = Boolean(values["dry-run"] || process.env.CODEX_DRY_RUN);
  if (spec !== undefined) registerRecordBindings(root, spec, tickets, names, true);
  for (const setting of settings) adapterFor(setting.agent);
  const collection = config?.disposableIgnored.length
    ? `命中 disposableIgnored 模式 ${JSON.stringify(config.disposableIgnored)} 的文件不会带回主工作区，请给要交回的证据换个名字或位置以避开这些模式`
    : "会全部带回主工作区";
  const workspaceNote = config ? `只在当前临时工作区执行；勿改主工作区或其他 worktree。指向主工作区的软链接只读：${config.symlinkDirectories.join("、") || "无"}。要交回的证据（命令、输出、截图、复现脚本）放在当前工作区的 ${config.acceptanceRoot} 下，${collection}；源码副本、依赖和构建产物放在别处。` : "";
  const prompt = [task, workspaceNote, seat === "engineering" ? probeInstruction(root) : "", Object.keys(overrides).length ? `本次派发参数覆盖：${JSON.stringify(overrides)}` : "", settings.some(setting => setting.permission === "read-only") ? "本次任务只读：不改文件、不提交、不写 GitHub，可以读 issue 和 PR。" : ""].filter(Boolean).join("\n\n");
  const directory = join(root, ".codex-runs");
  let manifest = "";
  if (!dryRun) {
    mkdirSync(directory, { recursive: true });
    for (;;) {
      manifest = join(directory, `${prefix}.batch.json`);
      const batch = { version: 1, seat, spec: spec ?? null, prefix, records: names };
      try {
        writeFileSync(manifest, JSON.stringify(batch, null, 2) + "\n", { flag: "wx" });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        used.add(prefix);
        names = selectNames();
        if (spec !== undefined) registerRecordBindings(root, spec, tickets, names, true);
      }
    }
  }
  console.log(`派发批次：${prefix}${spec === undefined ? "" : `；关联 spec #${spec}`}\n${settings.map((setting, index) => `记录 ${names[index]}\n${describeSeat(setting)}`).join("\n")}`);
  if (dryRun) {
    for (const [index, plan] of plans.entries()) console.log(`记录 ${names[index]} 将新建临时工作区：${plan.path}（${ref} → ${plan.commit}）\n安装命令：${JSON.stringify(plan.install)}；结束后回收工作区。`);
    const role = targetRoleDoc ? `角色文档：${targetRoleDoc}（取自指定提交）\n` : details.role ? `角色：${details.role.name}（角色文档 ${details.role.doc}）\n` : "";
    console.log(`--dry-run：不启动模型、不写记录或关联。\n${role}${prompt}`);
    return;
  }
  let exit = 0;
  for (const [index, setting] of settings.entries()) {
    const job = {
      args: [prompt, "--name", names[index], "--settings", JSON.stringify(setting), ...(opts.role ? ["--role", opts.role] : [])],
      recordsRoot: root, manifest, index, spec, tickets: [...tickets],
    };
    const code = plans[index] ? await runInWorktree(plans[index], job) : await runSeat(job, cwd);
    if (code !== 0) exit = code === 2 ? 2 : exit || 1;
  }
  process.exitCode = exit;
};

export const runCommand: Command = {
  positionals: 1,
  textPositionals: true,
  options: Object.fromEntries(["seat", "spec", "name", "ref", "work-type", "agent", "model", "effort", "permission"].map(key => [key, { type: "string" as const }])),
  execute: run,
  help: `${entry} run <任务说明文件|任务文字> --seat <engineering|review|spec-review|research> [--spec <S>] [--name <记录名>] [--ref <提交或分支>] [--dry-run]
覆盖参数：--work-type <工作类型> --agent <codex|claude|pi|agy> --model <模型> --effort <强度> --permission <read-only|workspace-write|full>。
任务文件从调用工作区读取（相对或绝对路径）；默认在当前工作区执行，不新建工作区或安装。review 列表逐份运行，失败继续其余项。
--ref 把提交或分支固定为一个提交，每份在 <仓库目录>.worktrees/ 下独立的 detached 临时工作区接好只读软链接、执行 installCommand 后派发；正常、失败或中断均回收。判挂后在原调用目录照抄续做命令可重新派发。
临时工作区的 acceptanceRoot 下的普通文件按相对路径带回主工作区，跳过仓库 disposableIgnored 匹配的文件并报告个数，同名另存为 .2、.3，不跟随软链接；其他临时改动不保留。
带 --ref 的预览还列出每份临时路径、提交和安装命令；预览不建工作区、不安装。
engineering、review、research 告知工程负责人角色并要求阅读 docs/roles/engineering.md；spec-review 不告知角色。
记录统一写主工作区 .codex-runs；--spec 接受正整数 Issue 号，只读查询 spec 与子工单，用现有 scorecard --record 存储自动关联每份精确名。
review 带 --spec 时默认名 review-<S>；--name 只接受该前缀本身及其连字符后缀。
gh-<数字>、review-<数字> 及其连字符后缀保留给对应数字工单/spec，跨数字 spec 归属冲突继续拒绝。
其余默认取可用的任务文件名或 task-<时间>。重名为批次前缀追加 -2、-3。
多项记录名为 <前缀>-<序号>-<框架>，同名 <前缀>.batch.json 保存清单；review --record <前缀> 合计该清单。
只读席位在提示中要求不改文件、不提交、不写 GitHub，可以读 issue 和 PR；权限实际限制和损失见 doctor。
--dry-run 仅打印实际设置、记录名、关联计划和提示，不启动模型、不写文件或关联、不写 GitHub。
帮助退出 0，任务未通过退出 1，参数或运行出错退出 2。`,
};
