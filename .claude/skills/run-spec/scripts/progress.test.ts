/** 真实 progress 子命令：从两个临时 git 仓库、隔离的派发登记、假的 gh 和两种主会话请求本机页面，不连接个人服务或 GitHub。 */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  appendFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, delimiter } from "node:path";
import test from "node:test";

const cli = join(import.meta.dirname, "tickets.ts");
const save = (path: string, value: unknown) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    typeof value === "string" ? value : JSON.stringify(value),
  );
};
const iso = (ago: number) => new Date(Date.now() - ago * 1000).toISOString();
const line = (v: unknown) => JSON.stringify(v) + "\n";
const issue = (number: number, body = "", closed = false) => ({
  number,
  title: `工单 ${number}`,
  body,
  state: closed ? "CLOSED" : "OPEN",
  closedAt: closed ? iso(50) : null,
  blockedBy: { nodes: [] as object[] },
  comments: { nodes: [] },
});

test("按请求计算跨仓库状态、会话白名单、记录经过与 GitHub 缓存，关闭后不占端口", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "progress-test-")),
    home = join(tmp, "home"),
    dispatch = join(tmp, "dispatch"),
    roots = ["A", "B"].map((n) => join(tmp, n));
  const gh = join(tmp, "bin/gh");
  save(
    gh,
    `#!${process.execPath}\nconst fs=require('node:fs');if(fs.existsSync('fail'))process.exit(1);const args=process.argv.slice(2),q=args.find(x=>x.startsWith('query='))||'';if(!q||!args.includes('graphql')||q.includes('mutation'))process.exit(90); const data=JSON.parse(fs.readFileSync('github.json'));console.log(JSON.stringify({data:{repository:q.includes('blockedBy')?{issue:{body:data.body,subIssues:{nodes:args.includes('after=second')?data.children.slice(1):data.children.slice(0,1),pageInfo:args.includes('after=second')?{}:{hasNextPage:true,endCursor:'second'}}}}:{s7:data.spec}}}));`,
  );
  execFileSync("chmod", ["+x", gh]);
  const a = issue(11, "路线：领用"),
    b = issue(12, "路线：退还", true),
    c = issue(13);
  c.blockedBy.nodes.push({ number: 11, state: "OPEN" });
  const spec = {
    number: 7,
    title: "场景",
    state: "OPEN",
    createdAt: iso(86400),
    subIssues: { totalCount: 3 },
  };
  const regs: object[] = [];
  for (const [idx, root] of roots.entries()) {
    mkdirSync(root);
    execFileSync("git", ["init", "-q", "-b", "spec/7-example", root]);
    save(join(root, "github.json"), {
      spec,
      body: idx ? "" : "## 路线\n- 领用\n- 退还\n## 修订记录\n- 修改数量",
      children: [a, b, c],
    });
    save(join(root, "docs/agents/run-spec.json"), {
      codexSandbox: "workspace-write",
      workTypes: { 轻: "同默认", 试跑: "真实数据" },
      seats: {
        engineering: {
          default: { agent: "pi", model: "basic", effort: "medium" },
        },
        research: { 试跑: { agent: "codex", model: "trial", effort: "high" } },
      },
    });
    const run = {
      v: 1,
      event: "start",
      id: `gh-${idx}`,
      name: "gh-11",
      title: "完成 GitHub 工单 #11（父 spec #7）",
      repo: `${root}.worktrees/11`,
      pid: process.pid,
      events: join(root, ".codex-runs/gh-11.events.jsonl"),
      started: Date.now() - 4 * 3600_000,
      framework: "pi",
      agent: "pi",
      model: "override",
      effort: "high",
      seat: "engineering",
      dispatcher: {
        host: idx ? "codex" : "claude-code",
        session: "main-" + idx,
      },
    };
    regs.push(run);
    save(run.events, line({ at: Date.now() - 3 * 3600_000 }));
  }
  const dir = join(roots[0], ".codex-runs");
  save(join(dir, "scorecard-records.json"), {
    records: [{ spec: 7, name: "run-trial" }],
  });
  save(join(dir, "run-trial.json"), {
    started: Date.now() - 20000,
    at: Date.now() - 10000,
    success: true,
    workType: "试跑",
  });
  save(join(dir, "run-trial.md"), "走到：领用\n");
  save(join(dir, "review-7-1.json"), {
    started: Date.now() - 30000,
    at: Date.now() - 1000,
    success: true,
  });
  save(
    join(dir, "verification.jsonl"),
    "坏行\n" +
      line({
        target: { kind: "tickets", numbers: [11, 12] },
        verification: {
          startedAt: iso(20),
          finishedAt: iso(10),
          exitCode: 1,
          failedTests: ["领取后不能重复领取"],
        },
      }),
  );
  save(join(dispatch, "runs.jsonl"), regs.map(line).join("") + "坏行\n");
  const claude = join(
    home,
    ".claude/projects",
    roots[0].replace(/[^a-zA-Z0-9-]/g, "-"),
    "main-0.jsonl",
  );
  const assistant = (message: object) =>
    line({
      type: "assistant",
      sessionId: "main-0",
      timestamp: iso(12),
      message,
    });
  save(
    claude,
    assistant({
      model: "main",
      stop_reason: "tool_use",
      content: [
        { type: "thinking", thinking: "禁止泄露" },
        { type: "text", text: "禁止泄露" },
        {
          type: "tool_use",
          name: "AskUserQuestion",
          id: "question-call",
          input: {
            questions: [
              {
                question: "如何计数？",
                options: [{ label: "按件（推荐）", description: "逐件记录" }],
              },
            ],
          },
        },
      ],
    }),
  );
  appendFileSync(
    claude,
    line({
      type: "user",
      sessionId: "main-0",
      timestamp: iso(11),
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "another-call",
            content: "禁止泄露",
          },
        ],
      },
    }),
  );
  const codex = join(home, ".codex/sessions/2026/11/10/rollout-x-main-1.jsonl");
  const event = (type: string, payload: object, ago = 10) =>
    line({ type, payload, timestamp: iso(ago) });
  save(
    codex,
    event("session_meta", { id: "main-1", cwd: roots[1] }) +
      event("event_msg", { type: "task_started" }) +
      event("response_item", {
        type: "function_call",
        name: "functions.request_user_input",
        call_id: "decision",
        arguments: JSON.stringify({
          questions: [{ question: "选哪个？", options: [] }],
        }),
      }),
  );
  appendFileSync(
    codex,
    event("response_item", {
      type: "function_call_output",
      call_id: "another-call",
      output: "禁止泄露",
    }),
  );
  const child = spawn(process.execPath, [cli, "progress", "--port", "0"], {
    cwd: tmp,
    env: {
      ...process.env,
      CI: "1",
      CODEX_MODEL: "",
      CODEX_EFFORT: "",
      CODEX_SANDBOX: "",
      HOME: home,
      CLAUDE_CONFIG_DIR: join(home, ".claude"),
      CODEX_HOME: join(home, ".codex"),
      XDG_CONFIG_HOME: join(tmp, "config"),
      XDG_CACHE_HOME: join(tmp, "cache"),
      CODEX_DISPATCH_HOME: dispatch,
      PATH: dirname(gh) + delimiter + process.env.PATH,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = once(child, "exit");
  try {
    const started = String(
      (await Promise.race([once(child.stdout, "data"), exited]))[0],
    );
    const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(started)?.[0];
    assert.ok(url, started);
    const page = async (id = "") => {
      const html = await (
        await fetch(url + (id ? "?project=" + id : ""))
      ).text();
      assert.doesNotMatch(html, /禁止泄露/);
      return JSON.parse(/id="snapshot">([^<]+)<\/script>/.exec(html)![1]);
    };
    const index = await page();
    assert.equal(index.tabs.length, 2);
    assert.ok(index.tabs.every((t: { ask: boolean }) => t.ask));
    const [aid, bid] = ["A", "B"].map(
      (n) =>
        index.tabs.find((t: { title: string }) => t.title.startsWith(n)).id,
    );
    const first = await page(aid);
    assert.equal(first.total, 3);
    assert.equal(first.done, 1);
    assert.equal(first.base[0].n, 13);
    assert.deepEqual(
      first.lanes.find((l: { n: number }) => l.n === 13).block,
      [11],
    );
    assert.equal(first.walk.n, 1);
    assert.equal(first.reviews.length, 2);
    assert.deepEqual(
      first.lanes[0].g.find((g: { k: string }) => g.k === "v").fail,
      ["领取后不能重复领取"],
    );
    assert.ok(first.silent[11]);
    assert.match(first.run[0].a, /override/);
    assert.match(JSON.stringify(first.seats), /在做 1 张/);
    assert.doesNotMatch(JSON.stringify(first.seats), /轻/);
    assert.deepEqual(first.questions, [
      { q: "如何计数？", opts: [["按件（推荐）", "逐件记录", true]] },
    ]);
    const other = await page(bid);
    assert.equal(other.stages.length, 1);
    assert.equal(other.stages[0].items.length, 3);
    assert.equal(other.questions[0].q, "选哪个？");
    appendFileSync(
      codex,
      event("response_item", {
        type: "function_call_output",
        call_id: "decision",
        output: "禁止泄露",
      }) +
        event("event_msg", {
          type: "task_complete",
          last_agent_message: "禁止泄露\n\n你确认吗？",
        }),
    );
    assert.deepEqual((await page(bid)).questions, [
      { q: "你确认吗？", opts: [] },
    ]);
    appendFileSync(codex, event("event_msg", { type: "task_started" }, 8000));
    const disconnected = await page(bid);
    assert.ok(disconnected.off);
    assert.equal(disconnected.questions.length, 0);
    appendFileSync(
      claude,
      line({
        type: "user",
        sessionId: "main-0",
        timestamp: iso(1),
        message: { content: "禁止泄露" },
      }),
    );
    save(join(dir, "run-trial.md"), "没有标记");
    const changed = await page(aid);
    assert.deepEqual(changed.questions, []);
    assert.equal(changed.walk, null);
    assert.equal(changed.trials, 1);
    save(join(roots[0], "fail"), "");
    const stale = await page(aid);
    assert.equal(stale.total, 3);
    assert.ok(stale.miss);
    assert.equal((await fetch(url + "runs.jsonl")).status, 404);
    assert.equal((await fetch(url, { method: "POST" })).status, 405);
    save(join(dispatch, "runs.jsonl"), "");
    assert.equal((await page()).key, "empty");
  } finally {
    child.kill();
    await exited;
    rmSync(tmp, { recursive: true, force: true });
  }
});
