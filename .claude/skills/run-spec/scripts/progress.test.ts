/** 真实 progress 子命令：从两个临时 git 仓库、隔离的派发登记、假的 gh 和两种主会话请求本机页面，不连接个人服务或 GitHub。 */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  appendFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, delimiter } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";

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
  comments: { nodes: [] as { body: string }[] },
});

test("真实进展页、跨仓库状态与会话白名单", async (t) => {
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
  a.comments.nodes.push({ body: "## 验收：需返工\n- **提交**：- `abc`\n1. 复核\n正文 <script>坏()</script>" });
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
  const install = join(tmp, "copy.worktrees/7/.claude/skills/run-spec/scripts");
  cpSync(dirname(cli), install, { recursive: true });
  const child = spawn(process.execPath, [join(install, "tickets.ts"), "progress", "--port", "0"], {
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
    const shell = (id = "") => fetch(url + (id ? "?project=" + id : "")).then((r) => r.text());
    const page = async (id = "") => {
      const response = await fetch(url + "snapshot" + (id ? "?project=" + id : ""));
      assert.equal(response.status, 200);
      const data = await response.text();
      assert.doesNotMatch(data, /禁止泄露/);
      return JSON.parse(data);
    };
    const cold = await shell();
    const index = await page();
    await t.test("首次打开先出框架，重开和切换立即带有上次快照和时间", async () => {
      assert.match(cold, /正在读取进展/);
      assert.match(cold, /id="snapshot">null</);
      assert.ok(index.sampled);
      for (const id of ["", index.id]) {
        const html = await shell(id);
        assert.doesNotMatch(html, /禁止泄露|<script>坏/);
        assert.deepEqual(JSON.parse(/id="snapshot">([^<]+)</.exec(html)![1]), index);
      }
      assert.match(await shell(index.tabs[1].id), /id="snapshot">null</);
    });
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
    const script = await (await fetch(url + "page.js")).text();
    const render = async (timeline = false) => {
      const html = await shell(aid);
      const listeners = new Map<string, (...args: any[]) => Promise<void>>();
      const app = { innerHTML: "" }, content = { innerHTML: "" };
      let open = false, requests = 0, y = 80;
      const drawer = {
        dataset: {}, scrollTop: 42, innerHTML: "",
        classList: { add() { open = true; }, remove() { open = false; }, contains: () => open },
        querySelector: (q: string) => q === "button" ? { focus() {} } : content,
      };
      const grid = { scrollWidth: 1000, scrollTop: 0, scrollLeft: 0 };
      const nodes: Record<string, unknown> = {
        "#snapshot": { textContent: /id="snapshot">([^<]+)</.exec(html)![1] },
        "#app": app, "#dr": drawer, "#grid": timeline ? grid : null,
      };
      const document = {
        hidden: true,
        addEventListener: listeners.set.bind(listeners),
        querySelector: (q: string) => nodes[q],
      };
      runInNewContext(script, {
        document, location: { search: `?project=${aid}&v=${timeline ? "B" : "C"}&h=24` },
        URLSearchParams, innerWidth: 900, scrollY: y,
        scrollTo: (_: number, top: number) => { y = top; },
        addEventListener() {},
        setInterval(fn: () => Promise<void>, ms: number) { listeners.set(String(ms), fn); },
        fetch(path: string) { requests++; return fetch(new URL(path, url)); },
      });
      await listeners.get("click")!({ target: { closest: () => ({ dataset: { t: "11" } }) } });
      return { app, drawer, document, grid, listeners, content, state: () => ({ open, requests, y }) };
    };
    await t.test("验收评论显示标题、条目和正文，转义 HTML", async () => {
      const { drawer } = await render();
      assert.match(drawer.innerHTML, /<h4>验收：需返工<\/h4><ul><li><strong>提交<\/strong>：<code>abc<\/code>/);
      assert.match(drawer.innerHTML, /<ol><li>复核<\/li><\/ol><p>正文 &lt;script&gt;/);
      assert.doesNotMatch(drawer.innerHTML, /##|\*\*|`|<script>/);
    });
    await t.test("后台暂停，切回立即更新，保留抽屉、时间范围和滚动位置", async () => {
      const ui = await render(true);
      ui.drawer.scrollTop = 42;
      ui.grid.scrollLeft = 150;
      ui.grid.scrollTop = 20;
      await ui.listeners.get("60000")!();
      assert.equal(ui.state().requests, 0);
      ui.document.hidden = false;
      await ui.listeners.get("visibilitychange")!();
      assert.deepEqual(ui.state(), { open: true, requests: 1, y: 80 });
      assert.equal(ui.grid.scrollLeft, 150);
      assert.equal(ui.grid.scrollTop, 20);
      assert.equal(ui.drawer.scrollTop, 42);
      assert.match(ui.content.innerHTML, /工单 11/);
      assert.match(ui.app.innerHTML, /data-h="24" class="on"/);
      await ui.listeners.get("60000")!();
      assert.equal(ui.state().requests, 2);
    });
    await t.test("派发结束仍在做，续做覆盖中断，关闭优先", async () => {
      const summary = (name: string, success: boolean, ago: number) =>
        save(join(dir, name + ".json"), { started: Date.now() - ago, at: Date.now(), success });
      summary("gh-11", false, 5000);
      summary("gh-11-2", true, 3000);
      summary("gh-12", false, 4000);
      summary("gh-13", false, 4000);
      const result = await page(aid);
      assert.equal(result.run.length, 0);
      assert.equal(result.ev.filter((event: { w: string }) => event.w === "中断，要接着做").length, 1);
      assert.equal(result.stages[0].items[0].s, "run");
      assert.equal(result.base[0].s, "run");
      assert.equal(result.stages[1].items[0].s, "done");
      const { app } = await render();
      assert.match(app.innerHTML, /1 张等验收，1 张中断，要接着做/);
      assert.match(app.innerHTML, /data-tip="工单 11：做完了，等验收"/);
      assert.match(app.innerHTML, /data-tip="工单 13：中断，要接着做"/);
    });
    await t.test("常驻期间页面和采集代码升级，工作区消失后读取主仓安装", async () => {
      const scriptPath = join(install, "progress/page.js"),
        model = join(install, "progress/model.ts"),
        original = readFileSync(model, "utf8");
      appendFileSync(scriptPath, "\nvoid '新版页面';");
      save(model, 'export async function dashboard() { return { key: "新版采集器" }; }');
      assert.match(await (await fetch(url + "page.js")).text(), /新版页面/);
      assert.equal((await page(aid)).key, "新版采集器");
      save(model, original);
      const main = install.replace(".worktrees/7", "");
      mkdirSync(dirname(main), { recursive: true });
      renameSync(install, main);
      appendFileSync(join(main, "progress/page.js"), "\nvoid '主仓页面';");
      assert.match(await (await fetch(url + "page.js")).text(), /主仓页面/);
      assert.equal((await page(aid)).total, 3);
    });
    save(join(roots[0], "fail"), "");
    const stale = await page(aid);
    assert.equal(stale.total, 3);
    assert.ok(stale.miss);
    assert.equal((await fetch(url + "runs.jsonl")).status, 404);
    assert.equal((await fetch(url, { method: "POST" })).status, 405);
    save(join(dispatch, "runs.jsonl"), "");
    assert.equal((await page()).key, "empty");
    const probe = () => fetch(url + "probe", { headers: { "X-Run-Spec": "dispatch" } });
    assert.equal((await probe()).headers.get("x-run-spec"), "ready");
    rmSync(join(tmp, "copy"), { recursive: true });
    assert.match(await shell(), /正在读取进展/);
    assert.equal((await probe()).headers.get("x-run-spec"), "restart");
  } finally {
    child.kill();
    await exited;
    rmSync(tmp, { recursive: true, force: true });
  }
});
