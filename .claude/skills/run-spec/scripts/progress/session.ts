/** 只读取派发登记指向的主会话。折叠主轮次后，只保留待答问题和选项；工具结果、旁支、思考、普通过程文字不进入页面或缓存。 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { boundNames, lines, time, type Project, type Row } from "./sources.ts";

type Question = { q: string; opts: [string, string, boolean][] };
type Session = {
  at: number;
  state: "running" | "idle" | "waiting" | "off";
  inferred?: boolean;
  questions: Question[];
  model: string;
  effort: string;
  framework: string;
};
const cache = new Map<string, { stamp: string; session: Session }>();
const paths = new Map<string, string>();
const questions = (input: Row): Question[] =>
  (Array.isArray(input?.questions) ? input.questions : [])
    .filter((v: Row) => typeof v?.question === "string")
    .map((v: Row) => ({
      q: v.question,
      opts: (Array.isArray(v.options) ? v.options : [])
        .filter((o: Row) => typeof o?.label === "string")
        .map((o: Row) => [
          o.label,
          typeof o.description === "string" ? o.description : "",
          o.recommended === true ||
            /[（(](推荐|recommended)[）)]/i.test(o.label),
        ]),
    }));
const ordinary = (s: string) => {
  const last = s
    .trim()
    .split(/\r?\n\s*\r?\n/)
    .at(-1)
    ?.trim();
  if (!last || /[\r\n]|无需|不必|不用(?:你|回复|操作)|已(?:经)?(?:完成|更正|解决)/.test(last))
    return [];
  const direct = /^(?:是否|要不要|能否|可以|需要|你|您|请问|请你?确认|选哪个|哪一|怎么|如何|继续|(?:can|could|would|do|should|which|what)\b)[^。！？?!]*[？?]$/i;
  const request = /^(?:请你?(?:确认|决定|选择)|等你(?:确认|决定|回复)|please (?:confirm|choose|decide))[。.!！]?$/i;
  return direct.test(last) || request.test(last) ? [{ q: last, opts: [] }] : [];
};
function sessionFile(root: string, id: string, codex: boolean) {
  if (!/^[\w-]{1,128}$/.test(id)) return "";
  if (!codex)
    return join(
      process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
      "projects",
      root.replace(/[^a-zA-Z0-9-]/g, "-"),
      id + ".jsonl",
    );
  const base = join(
      process.env.CODEX_HOME || join(homedir(), ".codex"),
      "sessions",
    ),
    k = join(base, id);
  if (paths.has(k) && existsSync(paths.get(k)!)) return paths.get(k)!;
  if (!existsSync(base)) return "";
  const hit = readdirSync(base, { recursive: true, withFileTypes: true }).find(
    (f) =>
      f.isFile() &&
      f.name.startsWith("rollout-") &&
      f.name.endsWith("-" + id + ".jsonl"),
  );
  if (hit) paths.set(k, join(hit.parentPath, hit.name));
  return paths.get(k) ?? "";
}
function scan(path: string, root: string, id: string, codex: boolean): Session {
  const s: Session = {
    at: 0,
    state: "idle",
    questions: [],
    model: "",
    effort: "",
    framework: codex ? "Codex" : "Claude Code",
  };
  let meta = !codex,
    final = "";
  let questionCall: string | undefined;
  const update = (state: Session["state"], at: number, qs: Question[] = [], inferred = false) => {
    if (state !== "waiting") questionCall = undefined;
    s.inferred = inferred;
    s.state = state;
    s.at = at;
    s.questions = qs;
  };
  for (const r of lines(path)) {
    const at = time(r.timestamp);
    if (!at || r.isSidechain || r.parent_tool_use_id || r.agentId || r.isMeta)
      continue;
    if (codex) {
      const p = r.payload;
      if (!p) continue;
      if (r.type === "session_meta") {
        meta =
          p.id === id &&
          (p.cwd === root || String(p.cwd).startsWith(root + ".worktrees/"));
        continue;
      }
      if (!meta) continue;
      if (r.type === "turn_context") {
        s.model = p.model || "";
        s.effort = p.effort || p.reasoning_effort || "";
      }
      if (r.type === "event_msg" && p.type === "task_complete") {
        const qs = ordinary(
          typeof p.last_agent_message === "string"
            ? p.last_agent_message
            : final,
        );
        update(qs.length ? "waiting" : "idle", at, qs, !!qs.length);
        final = "";
      }
      if (
        r.type === "event_msg" &&
        ["turn_aborted", "error"].includes(p.type)
      ) {
        final = "";
        update("off", at);
      }
      if (r.type === "event_msg" && p.type === "task_started") {
        final = "";
        update("running", at);
      }
      if (r.type !== "response_item") continue;
      if (
        questionCall &&
        /_call_output$/.test(p.type) &&
        p.call_id &&
        questionCall !== p.call_id
      )
        continue;
      if (
        p.type === "message" &&
        p.role === "assistant" &&
        p.phase === "final_answer"
      ) {
        final = (p.content ?? [])
          .filter((x: Row) => x.type === "output_text")
          .map((x: Row) => x.text)
          .join("\n\n");
        continue;
      }
      if (
        p.type === "function_call" &&
        /^(?:functions\.)?request_user_input$/.test(p.name)
      ) {
        let qs: Question[] = [];
        try {
          qs = questions(JSON.parse(p.arguments));
        } catch {}
        questionCall = p.call_id;
        update(qs.length ? "waiting" : "running", at, qs);
      } else if (
        [
          "message",
          "function_call",
          "custom_tool_call",
          "function_call_output",
          "custom_tool_call_output",
          "reasoning",
        ].includes(p.type)
      ) {
        final = "";
        update("running", at);
      }
    } else {
      if (r.sessionId !== id) continue;
      if (r.type === "user") {
        const blocks = r.message?.content;
        if (
          questionCall &&
          Array.isArray(blocks) &&
          blocks.length &&
          blocks.every(
            (b) =>
              b.type === "tool_result" &&
              b.tool_use_id &&
              b.tool_use_id !== questionCall,
          )
        )
          continue;
        update("running", at);
        continue;
      }
      if (r.type === "system" && r.subtype === "api_error") {
        update("off", at);
        continue;
      }
      if (r.type !== "assistant" || !r.message) continue;
      const m = r.message;
      if (r.isApiErrorMessage) {
        update("off", at);
        continue;
      }
      if (typeof m.model === "string") s.model = m.model;
      if (typeof r.perTurnEffort === "string") s.effort = r.perTurnEffort;
      const blocks = Array.isArray(m.content)
        ? m.content
        : [{ type: "text", text: m.content }];
      const qs = blocks.flatMap((b: Row) =>
        b.type === "tool_use" && b.name === "AskUserQuestion"
          ? questions(b.input)
          : [],
      );
      if (qs.length) {
        questionCall = blocks.find(
          (b: Row) => b.type === "tool_use" && b.name === "AskUserQuestion",
        )?.id;
        update("waiting", at, qs);
      } else if (
        m.stop_reason === "end_turn" ||
        m.stop_reason === "stop_sequence"
      ) {
        const q = ordinary(
          blocks
            .filter((b: Row) => b.type === "text" && typeof b.text === "string")
            .map((b: Row) => b.text)
            .join("\n\n"),
        );
        update(q.length ? "waiting" : "idle", at, q, !!q.length);
      } else update("running", at);
    }
  }
  return s;
}
export function mainSession(
  p: Project,
  records: Row[],
  now: number,
): Session | null {
  const associated = boundNames(p.root, p.number);
  const last = records
    .filter(
      (r) =>
        r.root === p.root &&
        (associated.has(r.name) ||
          new RegExp(`父 spec #${p.number}(?!\\d)`, "i").test(r.title) ||
          new RegExp(`^review-${p.number}(?:-|$)`).test(r.name)),
    )
    .sort((a, b) => b.started - a.started)[0];
  const d = last?.dispatcher;
  if (!d?.session || !["codex", "claude-code"].includes(d.host)) return null;
  try {
    const path = sessionFile(p.root, d.session, d.host === "codex"),
      info = statSync(path),
      stamp = `${info.ino}:${info.mtimeMs}:${info.size}`,
      k = p.root + "\0" + path;
    if (cache.get(k)?.stamp !== stamp)
      cache.set(k, {
        stamp,
        session: scan(path, p.root, d.session, d.host === "codex"),
      });
    const s = cache.get(k)!.session;
    return !s.at
      ? null
      : s.state === "running" && now - s.at > 3600
        ? { ...s, state: "off" }
        : s;
  } catch {
    return null;
  }
}
