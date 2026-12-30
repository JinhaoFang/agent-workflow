/**
 * Antigravity CLI 适配器：NDJSON stdin 任务、流式进度、最终结果及会话定位。
 * 在当前检出内创建短命的完整技能副本和排除清单，并验证实际可见集；
 * 启动桥仅改变发现起点，任务仍使用原仓库绝对路径，不修改共享 .agents。
 * 只读采用非破坏命令允许列表和写工具拒绝规则，没有操作系统只读沙箱。
 * 最后一个完成的回复步和最终结果都须有正文；已恢复的中途错误只记过程，不把累计的早先发言当成交付。
 * 普通工具错误按工具结束记录供模型自行处理；命中权限拒绝规则的工具错误与 denied_actions 一律判失败。
 * TODO(design): 评估只读提示词对管道/正则竖线及多命令限制的表述是否过于保守，以及 --git-dir/--work-tree/--no-optional-locks 等前置选项白名单范围。
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import type { Adapter, Detection, Event, Usage } from "./adapter.ts";
import { limitOutput } from "./codex.ts";

type Launcher = NonNullable<Detection["launcher"]>;
const blocked = ["run-spec", "setup-run-spec"];
const permissionPath = (path: string) => path.replace(/\\/g, "/").replace(/^[A-Za-z]:/, "");
const skillDeny = (root = "") => blocked.flatMap(name => [".agents", ".claude"].flatMap(directory => {
  const path = `${directory}/skills/${name}/SKILL.md`;
  return [`read_file(${path})`, ...(root ? [`read_file(${permissionPath(`${root}/${path}`)})`] : [])];
}));
const isolationSettings = { permissions: { allow: [] as string[], deny: skillDeny() } };
const forbiddenChars = ";&|<>\\r\\n`$";
const safePathChar = `[^\\s\\\\"'${forbiddenChars}]`;
const unquotedPath = `(?:${safePathChar}|\\\\(?:[ \\t]|${safePathChar}))+`;
const pathArgument = `(?:"[^"${forbiddenChars}]+"|'[^'${forbiddenChars}]+'|${unquotedPath})`;
const gitPreOption = `(?:--no-pager|-P|--no-optional-locks|-C[ \\t]*${pathArgument}|--(?:git-dir|work-tree)(?:=|[ \\t]+)${pathArgument})`;
const commandArguments = `(?:[ \\t]+[^${forbiddenChars}]*)?`;
const readOnlyCommands = [
  `git(?:\\.exe)?(?:[ \\t]+${gitPreOption})*[ \\t]+(?:diff|status|show|log|merge-base|rev-parse|branch|ls-files|blame|cat-file)`,
  "gh(?:\\.exe)?[ \\t]+(?:issue|pr)[ \\t]+(?:view|list|diff|status)",
  "gh(?:\\.exe)?[ \\t]+api[ \\t]+--method[ \\t]+GET",
  "(?:rg|grep|find|ls|pwd|cat|head|tail|wc|stat|jq)(?:\\.exe)?",
].map(pattern => `command(regex:^${pattern}${commandArguments}$)`);
const permissionSettings = (readOnly: boolean) => ({
  toolPermission: "request-review", allowNonWorkspaceAccess: false,
  permissions: {
    allow: readOnly ? readOnlyCommands : ["command(*)"],
    deny: [...skillDeny(), ...(readOnly ? ["write_file(*)"] : []), "mcp(*)", "execute_url(*)"],
  },
});

function launcherFor(file: string): Launcher {
  if (!existsSync(file) || !statSync(file).isFile()) throw new Error(`找不到 agy CLI：${file}`);
  if (/\.(?:js|mjs|cjs)$/i.test(file)) return { executable: process.execPath, args: [file] };
  if (!/\.(?:cmd|bat)$/i.test(file)) return { executable: file, args: [] };
  const match = readFileSync(file, "utf8").match(/"%dp0%[\\/]([^"\r\n]+\.(?:js|mjs|cjs))"\s+%\*/i);
  if (match) return launcherFor(resolve(dirname(file), match[1]));
  throw new Error(`无法解析 agy 启动包装：${file}；请在 agents.agy.path 配置可执行文件或 Node 入口的绝对路径`);
}
function resolveLauncher(env: NodeJS.ProcessEnv, configured: string | null): Launcher {
  if (configured) return launcherFor(configured);
  for (const directory of (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean)) {
    for (const name of process.platform === "win32" ? ["agy.exe", "agy.cmd"] : ["agy"]) {
      const file = resolve(directory.replace(/^"|"$/g, ""), name);
      if (existsSync(file) && statSync(file).isFile()) return launcherFor(file);
    }
  }
  throw new Error("找不到 agy CLI；请确认 agy --version 能运行，或配置 agents.agy.path");
}
const usageOf = (value: Event | undefined): Usage | null => {
  if (!value || ![value.input_tokens, value.cache_read_tokens, value.output_tokens].every(count => Number.isSafeInteger(count) && count >= 0)) return null;
  const input = value.input_tokens + value.cache_read_tokens;
  return Number.isSafeInteger(input) ? { input, cached: value.cache_read_tokens, output: value.output_tokens } : null;
};
const transcriptFor = (id: unknown): string | null => typeof id === "string" && /^[A-Za-z0-9_-]+$/.test(id)
  ? join(homedir(), ".gemini/antigravity-cli/brain", id, ".system_generated/logs/transcript.jsonl") : null;
function actualSettings(events: Event[]): { model: string | null; effort: string | null; sessionId: string | null; sessionPath: string | null } {
  const sessionId = events.find(event => event.event === "init")?.conversation_id;
  const sessionPath = transcriptFor(sessionId);
  let model: string | null = null;
  let effort: string | null = null;
  if (sessionPath) {
    try {
      const rows = readFileSync(sessionPath, "utf8").split("\n").flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
      const response = rows.filter(row => row.source === "MODEL" && typeof row.model === "string").at(-1);
      model = response?.model ?? null;
      effort = typeof response?.effort === "string" ? response.effort : model?.match(/-(low|medium|high|xhigh|max)$/)?.[1] ?? null;
    } catch {}
  }
  const response = events.filter(event => event.event === "step_update" && event.step_update?.step_type === "agent_response").at(-1)?.step_update;
  const result = events.filter(event => event.event === "result").at(-1)?.result;
  return { model: response?.model ?? result?.model ?? model, effort: response?.effort ?? result?.effort ?? effort, sessionId: sessionPath ? sessionId : null, sessionPath };
}
const toolErrorMessage = (step: Event | null | undefined): string => {
  const error = step?.tool_info?.error;
  return String((typeof error === "string" ? error : error?.message) ?? step?.error ?? "");
};
const isDeniedToolStep = (step: Event | null | undefined): boolean =>
  step?.step_type === "tool"
  && /permission check failed|Permission denied for [A-Za-z0-9_]+\(|Matches user-configured deny rule/i.test(toolErrorMessage(step));
const isErrorStep = (step: Event | null | undefined): boolean =>
  step?.step_type === "error_message" || step?.step_type === "error"
  || (step?.state === "ERROR" && step?.step_type !== "tool");
const hasAnswer = (text: unknown): boolean => typeof text === "string" && /[\p{L}\p{N}]/u.test(text);
class Delivery {
  texts = new Map<number, string>();
  lastStep?: Event;
  lastError?: Event;
  blocked = false;
  result?: Event;

  observe(event: Event) {
    if (event.event === "init") {
      this.texts.clear();
      this.lastStep = this.lastError = this.result = undefined;
    } else if (event.event === "error") this.blocked = true;
    else if (event.event === "result") {
      this.result = event.result;
      if (this.result?.denied_actions?.length) this.blocked = true;
    } else if (event.event === "step_update") {
      this.result = undefined;
      const step = this.lastStep = event.step_update;
      if (isDeniedToolStep(step)) this.blocked = true;
      if (isErrorStep(step)) this.lastError = step;
      if (step?.step_type === "agent_response" && typeof step.text_delta === "string") {
        this.texts.set(step.step_index, (this.texts.get(step.step_index) ?? "") + step.text_delta);
      }
    }
  }

  problem(): string | null {
    const result = this.result, step = this.lastStep;
    if (!result) return "agy 缺少最终结果";
    if (result.denied_actions?.length) return `agy 权限拒绝：${JSON.stringify(result.denied_actions)}`;
    const finalAnswer = step?.step_type === "agent_response" && step.state === "DONE"
      && hasAnswer(this.texts.get(step.step_index)) && hasAnswer(result.response);
    const staleApiError = finalAnswer && !this.blocked && this.lastError && result.status === "ERROR"
      && /^API error \(attempt \d+\):/i.test(result.error) && (!this.lastError.error || this.lastError.error === result.error);
    if (!staleApiError && (result.status !== "SUCCESS" || result.error)) return String(result.error || `agy 未正常完成：${result.status ?? "缺少状态"}`);
    if (!finalAnswer) return isErrorStep(step) && step?.error ? String(step.error) : "agy 缺少有效的最终回答";
    return null;
  }
}
let stream = new Delivery();

export const agy: Adapter = {
  id: "agy", label: "Antigravity CLI", writesReport: false,
  isConcurrencyLimit: output => /concurrency limit|too many (?:concurrent |simultaneous )?requests|rate[ _-]?limit|RESOURCE_EXHAUSTED|\b429\b/i.test(output) && !/quota.{0,40}(?:exhausted|exceeded)|daily.{0,30}limit/i.test(output),
  detect({ env, settings }) {
    try {
      const launcher = resolveLauncher(env, settings.path);
      const result = spawnSync(launcher.executable, [...launcher.args, "--version"], { env, encoding: "utf8", shell: false, windowsHide: true, timeout: 10000 });
      return { installed: !result.error && result.status === 0, version: result.status === 0 ? result.stdout.trim() || null : null, launcher };
    } catch (error) { return { installed: false, version: null, error: (error as Error).message }; }
  },
  command({ root, prompt, settings, detection, env }) {
    stream = new Delivery();
    const launcher = detection.launcher ?? resolveLauncher(env, settings.path);
    const parent = join(root, ".codex-runs");
    mkdirSync(parent, { recursive: true });
    const directory = mkdtempSync(join(parent, "agy-isolation-"));
    try {
      mkdirSync(join(directory, ".agents/skills"), { recursive: true });
      const skills = join(root, ".agents/skills");
      const expected: string[] = [];
      if (existsSync(skills)) for (const name of readdirSync(skills)) {
        const source = join(skills, name);
        const file = join(source, "SKILL.md");
        if (!existsSync(file) || !statSync(file).isFile()) continue;
        const skillName = readFileSync(file, "utf8").match(/^name:\s*['"]?([a-z0-9-]+)['"]?\s*$/m)?.[1];
        if (blocked.includes(name) || skillName && blocked.includes(skillName)) continue;
        cpSync(realpathSync(source), join(directory, ".agents/skills", name), { recursive: true, dereference: true });
        if (skillName) expected.push(skillName);
      }
      writeFileSync(join(directory, ".agents/skills.json"), JSON.stringify({ exclude: blocked }));
      const permission = [...this.permissions[settings.permission].args];
      const settingsIndex = permission.indexOf("--settings");
      const value = JSON.parse(permission[settingsIndex + 1]);
      const normRoot = permissionPath(root);
      value.permissions.allow.push(`read_file(${normRoot})`);
      if (settings.permission === "workspace-write") value.permissions.allow.push(`write_file(${normRoot})`);
      value.permissions.deny = [...new Set([...value.permissions.deny, ...skillDeny(root)])];
      permission[settingsIndex + 1] = JSON.stringify(value);
      const args = [...launcher.args, "--add-dir", root, ...permission];
      const probe = spawnSync(launcher.executable, [...args, "--output-format", "json", "-p", "/skills"], { cwd: directory, env, encoding: "utf8", shell: false, windowsHide: true, timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
      let result;
      try { result = JSON.parse(probe.stdout); } catch {}
      if (probe.error || probe.status !== 0 || result?.status !== "SUCCESS") {
        const diagnostic = `${probe.stderr}\n${probe.stdout}`;
        if (/network (?:issue|is unreachable)|dial tcp|connection (?:refused|reset|timed out)|no such host|failed to connect|\b(?:ECONNREFUSED|ECONNRESET|ENETUNREACH|ENOTFOUND|EAI_AGAIN|ETIMEDOUT)\b|request failed:.*\bEOF\b/i.test(diagnostic)) throw new Error("agy 启动探测连不上服务，请检查网络连接后重试");
        if (/authentication failed or timed out/i.test(diagnostic)) throw new Error("agy 启动探测身份验证失败或超时，请确认已登录；若已登录，可能连不上认证服务，请检查网络连接");
        const reason = (probe.error as NodeJS.ErrnoException | undefined)?.code ?? probe.signal ?? `exit=${probe.status}`;
        if (reason === "ETIMEDOUT") throw new Error("agy /skills 启动探测超时，可能连不上服务，请检查网络连接后重试");
        throw new Error(`agy /skills 启动探测未成功（${reason}），请检查网络连接、登录状态及 CLI`);
      }
      const visible = result.command?.data?.skills;
      if (!Array.isArray(visible) || visible.some((skill: Event) => typeof skill?.name !== "string" || blocked.includes(skill.name)) || expected.some(name => !visible.some((skill: Event) => skill.name === name))) throw new Error("agy 未返回保留其余技能且屏蔽 run-spec、setup-run-spec 的有效技能清单，拒绝派发");
      writeFileSync(join(directory, "visible-skills.json"), JSON.stringify(visible.map((skill: Event) => skill.name)));
      if (settings.model !== null) args.push("--model", settings.model);
      if (settings.effort !== null) args.push("--effort", settings.effort);
      args.push("--input-format", "stream-json", "--output-format", "stream-json");
      const instruction = `\n\n任务仓库根目录：${root}。当前目录仅用于技能隔离；所有仓库读取、git 命令和编辑均使用上述根目录的绝对路径。禁止读取两项流程技能的 SKILL.md 或调用 run-spec、setup-run-spec 技能。`;
      const readOnly = settings.permission === "read-only" ? "\n只读权限：只允许读取和单条白名单非破坏命令；禁止写文件、改配置、提交、派发子代理或执行会生成缓存和报告的测试。没有操作系统只读沙箱，shell、子进程和网络仍须遵守此约束。每次只能执行单条命令，优先用内置只读文件工具（如 read_file），仅白名单单条命令（如 git -C <仓库绝对路径> diff/status/show/log/merge-base/rev-parse/branch/ls-files/blame/cat-file 等）会自动批准。禁止任何组合或特殊写法：连接符与多命令（;、&、&&、||、换行、cd ... && ...）、管道（|，包括正则或参数引号内的 |）、重定向（>、>>、<、<<）、命令或变量替换（`、$、$()）及未放行选项或命令（如 git -c、git add、write_file）。无头只读模式下命令只要被拒一次就会立刻中止回合（denied_actions）并判失败，切勿合并命令或试探语法。" : "";
      return { executable: process.execPath, args: [join(import.meta.dirname, "agy-launch.ts"), directory, launcher.executable, ...args], stdin: JSON.stringify({ event: "user", message: { content: prompt + instruction + readOnly } }) + "\n" };
    } catch (error) { rmSync(directory, { recursive: true, force: true }); throw error; }
  },
  isolationArgs: () => ["--settings", JSON.stringify(isolationSettings)],
  permissions: {
    "read-only": { args: ["--mode", "accept-edits", "--settings", JSON.stringify(permissionSettings(true))], loss: "agy 没有操作系统只读沙箱；拒绝写文件工具、MCP 和浏览器执行，以跨平台命令正则自动批准所列审查与调研命令（含 git -C/--git-dir/--work-tree/--no-pager/-P/--no-optional-locks 等安全前置选项，拒绝 -c 等配置注入）并附只读任务约束与拒批说明。正则限制命令前缀、前置选项及整行匹配时的 shell 连接符/换行，不验证全部参数；find、git、jq 等参数、子进程、原生子代理/工作流、网络下载和 CLI 缓存/会话仍可能写文件；allowNonWorkspaceAccess:false 不是系统边界。" },
    "workspace-write": { args: ["--mode", "accept-edits", "--settings", JSON.stringify(permissionSettings(false))], loss: "agy 无头可写档显式放行仓库根 read_file、write_file 与 command(*)，以执行测试、静态检查和 git add/commit；拒绝 MCP 和浏览器执行。allowNonWorkspaceAccess:false 没有操作系统工作区边界，shell 和子进程仍可写工作区外。" },
    full: { args: ["--dangerously-skip-permissions", "--settings", JSON.stringify(isolationSettings)], loss: "agy 跳过权限确认，没有操作系统沙箱；技能排除及显式拒绝规则仍保留。" },
  },
  mapLine(line) {
    let event: Event;
    try { event = JSON.parse(line); } catch { return []; }
    if (!event || typeof event !== "object") return [];
    stream.observe(event);
    if (event.event === "dispatch") return [{ kind: "text", text: `agy 可用技能：${event.skills.join("、")}`, argv: event.argv, cwd: event.cwd, skills: event.skills }];
    if (event.event === "init") {
      const path = transcriptFor(event.conversation_id);
      return path ? [{ kind: "text", text: `agy 会话：${event.conversation_id}；记录：${path}`, session: event.conversation_id, transcript: path }] : [];
    }
    if (event.event === "result") {
      const result = event.result ?? {};
      const usage = usageOf(result.usage);
      const problem = stream.problem();
      return [...(typeof result.response === "string" && result.response ? [{ kind: "say", text: result.response }] : []),
        ...(problem ? [{ kind: "error", text: problem }]
          : stream.lastError && !stream.blocked ? [{ kind: "text", text: result.error ? `agy 中途瞬时错误已自动恢复：${result.error}` : "agy 中途步骤错误已恢复，最终回答已完成" }] : []),
        { kind: "turn", usage: { input: usage?.input ?? null, output: usage?.output ?? null } }];
    }
    if (event.event === "error") {
      return [{ kind: "error", text: String(event.error ?? event.message ?? "agy 运行失败") }];
    }
    const step = event.event === "step_update" && event.step_update && typeof event.step_update === "object" ? event.step_update : null;
    if (!step) return [];
    if (isDeniedToolStep(step)) {
      return [{ kind: "error", text: `agy 权限拒绝：${toolErrorMessage(step)}` }];
    }
    if (isErrorStep(step)) return [{ kind: "text", text: `agy 步骤失败：${step.error ?? step.text_delta ?? step.step_type ?? "未知步骤"}` }];
    if (step.step_type === "agent_response" && typeof step.text_delta === "string") {
      return [{ kind: "say", text: stream.texts.get(step.step_index) }];
    }
    if (step.tool_info) {
      const tool = step.tool_info;
      const output = tool.output !== undefined && tool.output !== null && tool.output !== ""
        ? tool.output
        : (typeof tool.error === "string" ? tool.error : tool.error?.message) ?? "";
      return [{ kind: "tool", id: String(step.step_index), phase: step.state === "DONE" || step.state === "ERROR" ? "end" : "start", name: String(tool.name ?? step.tool_name ?? "工具"), detail: `${tool.name ?? step.tool_name} ${JSON.stringify(tool.parameters ?? {})}`, ...limitOutput(String(output)) }];
    }
    return [];
  },
  outcome({ code, failed, events }) {
    const delivery = new Delivery();
    for (const event of events) delivery.observe(event);
    const result = events.filter(event => event.event === "result").at(-1)?.result;
    const actual = actualSettings(events);
    return {
      success: code === 0 && !failed && !delivery.blocked && delivery.problem() === null,
      usage: usageOf(result?.usage),
      actualModel: actual.model, actualEffort: actual.effort,
      sessionId: actual.sessionId, sessionPath: actual.sessionPath,
    };
  },
};
