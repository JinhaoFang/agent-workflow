/**
 * 评分表按字节块找换行，拼好单行才解码 UTF-8。raw 跳过杂文与坏行，sealed 只认已换行记录，
 * session 也接纳未换行的完整对象，忽略写到一半的末行。每行在进入排序、去重或时间窗切片前
 * 只留下指标用到的字段和正文判定结果；无显式身份的会话事件按原对象的序列化摘要区分。
 */
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readSync } from "node:fs";
import type { Json } from "./scorecard-records.ts";

export function* fileLines(path: string) {
  if (!path || !existsSync(path)) return;
  const fd = openSync(path, "r");
  try {
    const block = Buffer.allocUnsafe(65536);
    let pieces: Buffer[] = [];
    for (let n; (n = readSync(fd, block)) > 0;) {
      const bytes = block.subarray(0, n);
      let start = 0;
      for (let lf; (lf = bytes.indexOf(10, start)) !== -1; start = lf + 1) {
        const last = bytes.subarray(start, lf);
        const text = pieces.length ? Buffer.concat([...pieces, last]).toString() : last.toString();
        pieces = [];
        yield { text, terminated: true };
      }
      if (start < n) pieces.push(Buffer.from(bytes.subarray(start)));
    }
    if (pieces.length) yield { text: Buffer.concat(pieces).toString(), terminated: false };
  } finally { closeSync(fd); }
}

type Format = "session" | "raw" | "sealed" | "strict";
export function* fileRows(path: string, format: Format): Generator<Json> {
  for (const { text, terminated } of fileLines(path)) {
    if ((!terminated && format === "sealed") || (format === "raw" ? !text.startsWith("{") : !text.trim())) continue;
    let row;
    try { row = JSON.parse(text); }
    catch (error) {
      if (format === "raw" || (!terminated && format === "session" && error instanceof SyntaxError &&
        (error.message === "Unexpected end of JSON input" || error.message.includes(`in JSON at position ${text.length} (`)))) continue;
      throw error;
    }
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("记录必须是 JSON 对象。");
    yield row;
  }
}

const fields = (row: Json, keys: string): Json => {
  const result: Json = {};
  for (const key of keys.split(" ")) if (row[key] !== undefined && (row[key] === null || typeof row[key] !== "object")) result[key] = row[key];
  return result;
};
const parts = (content: unknown): Json[] => {
  const values = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
  return values.map((part) => {
    const stats = fields(part ?? {}, "type name id tool_use_id");
    if (typeof part?.text === "string") {
      stats.hasText = Boolean(part.text.trim());
      stats.humanText = stats.hasText && !/^\s*<(?:task-notification|system-reminder|local-command|command-name)/.test(part.text);
      stats.injected = /^\s*(?:# AGENTS\.md instructions for |<(?:environment_context|INSTRUCTIONS|task-notification|system-reminder|turn_aborted)|This is a summary of the conversation|The following is a summary)/.test(part.text);
    }
    return stats;
  });
};
const promptKind = (value: unknown) => {
  const texts = Array.isArray(value) ? value.map((part) => typeof part === "string" ? part : part?.text ?? "") : [typeof value === "string" ? value : ""];
  return texts.some((text) => /这是原地续做：|--resume 原地续做/.test(text)) ? "续做" : texts.some((text) => /这是返工派发：/.test(text)) ? "返工" : null;
};
const answered = (output: unknown) => {
  if (typeof output !== "string" || !/^\s*\{/.test(output)) return false;
  try {
    return Object.values(JSON.parse(output).answers ?? {}).some((answer) => answer && typeof answer === "object" &&
      Array.isArray((answer as Json).answers) && (answer as Json).answers.some((text: unknown) => typeof text === "string" && text.trim()));
  } catch { return false; }
};
const counts = (value: Json) => fields(value, "input_tokens cached_input_tokens cache_read_input_tokens cache_creation_input_tokens output_tokens input cacheRead cacheWrite output");

export function* statRows(path: string, format: Format, mainSession = false): Generator<Json> {
  for (const row of fileRows(path, format)) {
    const small = fields(row, "type id uuid sessionId thread_id timestamp created_at _at at isSidechain agentId isMeta isCompactSummary isVisibleInTranscriptOnly isSynthetic parent_tool_use_id model modelId provider effort perTurnEffort thinkingLevel level source step_index input_tokens cache_read_tokens output_tokens num_turns toolCallId toolName kind name phase");
    if (row.origin) small.origin = fields(row.origin, "kind");
    if (row.item) small.item = fields(row.item, "type id");
    if (row.message) {
      small.message = fields(row.message, "id role model provider thinkingLevel");
      small.message.content = parts(row.message.content);
      if (row.message.usage) small.message.usage = counts(row.message.usage);
    }
    if (Array.isArray(row.tool_calls)) small.tool_calls = row.tool_calls.map((call: Json) => fields(call, "id name"));
    if (mainSession && (row.type === "GENERIC" || small.tool_calls?.some((call: Json) => call.name === "invoke_subagent"))) {
      const text = row.type === "GENERIC" ? String(row.content ?? "") : JSON.stringify(row.tool_calls.filter((call: Json) => call.name === "invoke_subagent").map((call: Json) => call.args));
      small.conversationIds = Array.from(text.matchAll(/["']?conversationId["']?\s*[:=]\s*["']([A-Za-z0-9-]+)["']/g), (match) => Buffer.from(match[1]).toString());
    }
    if (mainSession && ["GENERIC", "PLANNER_RESPONSE", "USER_INPUT"].includes(row.type)) small.content = parts(row.content);
    if (row.payload) {
      const item = row.payload;
      const p = fields(item, "type id call_id role name model effort reasoning_effort");
      if (item.info) p.info = { total_token_usage: item.info.total_token_usage && counts(item.info.total_token_usage) };
      if (item.thread_token_usage) p.thread_token_usage = counts(item.thread_token_usage);
      if (mainSession && item.type === "message") p.content = parts(item.content);
      if (["function_call", "custom_tool_call"].includes(item.type)) p.wrappedPatch = /\btools\.apply_patch\s*\(/.test(item.arguments ?? item.input ?? "");
      if (["function_call_output", "custom_tool_call_output"].includes(item.type)) {
        const output = typeof item.output === "string" ? item.output : JSON.stringify(item.output);
        p.patchSucceeded = /Success\. Updated the following files|"(?:exit_code|exitCode)"\s*:\s*0|Script completed/.test(output) && !/Failed to apply|Invalid patch|"isError"\s*:\s*true/.test(output);
        if (mainSession) p.answered = answered(item.output);
      }
      small.payload = p;
    }
    if (!mainSession) {
      if (row.type === "response_item" && row.payload?.role === "user") small.promptKind = promptKind(row.payload.content);
      if (row.type === "USER_INPUT") small.promptKind = promptKind(row.content);
      if (row.type === "message" && row.message?.role === "user") small.promptKind = promptKind(row.message.content);
      if (row.type === "user" && !row.isCompactSummary && !row.isVisibleInTranscriptOnly) small.promptKind = promptKind(row.message?.content ?? row.content);
    } else if (row.uuid == null && row.id == null && row.payload?.id == null) {
      small.fallbackKey = createHash("sha256").update(JSON.stringify(row)).digest("hex");
    }
    yield small;
  }
}
