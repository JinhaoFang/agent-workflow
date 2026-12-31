/** 真实 progress 子命令：从两个临时 git 仓库、隔离的派发登记、假的 gh 和三种主会话请求本机页面，不连接个人服务或 GitHub。 */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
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
    `#!${process.execPath}\nconst fs=require('node:fs');if(fs.existsSync('fail'))process.exit(1);const args=process.argv.slice(2),q=args.find(x=>x.startsWith('query='))||'';if(args[0]==='pr'&&args[1]==='list'){
  if(fs.existsSync('fail-pr'))process.exit(1);
  const prs=JSON.parse(fs.readFileSync('github.json')).prs||[];
  console.log(JSON.stringify(prs.filter(p=>args[args.indexOf('--state')+1]==='all'||p.state==='OPEN')));process.exit(0);
}
if(args[0]==='repo'){console.log(JSON.stringify({nameWithOwner:'sample/example'}));process.exit(0)}
if(args.at(-1)?.endsWith('/parent')){console.log(JSON.stringify({number:7}));process.exit(0)}
if(!q||!args.includes('graphql')||q.includes('mutation'))process.exit(90); const data=JSON.parse(fs.readFileSync('github.json'));console.log(JSON.stringify({data:{repository:q.includes('blockedBy')?{issue:{body:data.body,subIssues:{nodes:args.includes('after=second')?data.children.slice(1):data.children.slice(0,1),pageInfo:args.includes('after=second')?{}:{hasNextPage:true,endCursor:'second'}}}}:{s7:data.spec}}}));`,
  );
  execFileSync("chmod", ["+x", gh]);
  if (process.platform === "linux") {
    const missing = join(tmp, "bin/lsof");
    save(missing, "#!/bin/sh\nexit 127\n");
    execFileSync("chmod", ["+x", missing]);
  }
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
      PI_CODING_AGENT_DIR: join(tmp, "pi-config"),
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
    assert.equal(other.seats[0][1], "Codex");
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
    assert.deepEqual((await page(bid)).questions, []);
    appendFileSync(codex, event("event_msg", { type: "turn_aborted" }));
    assert.ok((await page(bid)).off);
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
    const render = async (timeline = false, id = aid, ticket = "11") => {
      const html = await shell(id);
      const listeners = new Map<string, (...args: any[]) => Promise<void>>();
      const pendingSnapshots: string[] = [], net = { down: false };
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
        document, location: { search: `?project=${id}&v=${timeline ? "B" : "C"}&h=24` },
        URLSearchParams, innerWidth: 900, scrollY: y,
        scrollTo: (_: number, top: number) => { y = top; },
        addEventListener() {},
        setInterval(fn: () => Promise<void>, ms: number) { listeners.set(String(ms), fn); },
        fetch(path: string) {
          requests++;
          if (path.startsWith("/snapshot")) {
            pendingSnapshots.push(app.innerHTML);
            if (net.down) return Promise.resolve({ ok: false });
          }
          return fetch(new URL(path, url));
        },
      });
      if (ticket) await listeners.get("click")!({ target: { closest: () => ({ dataset: { t: ticket } }) } });
      return { app, net, pendingSnapshots, drawer, document, grid, listeners, content, state: () => ({ open, requests, y }) };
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
    await t.test("#406 旧验收有真实数据但没有试跑记录，不下没走过的结论", async () => {
      const accepted = issue(421, "", true);
      accepted.title = "用 HiESD 走完整条线，验收 P1A";
      accepted.comments.nodes.push({ body: "## 验收：通过\n- 验证：- 全程在网页完成，没有改数据库。按 `datasets/hiesd/splits/v1/` 划分，93 张切片、43 位患者；冻结 80 张，训练 31 位 64 张，测试 10 位 16 张。" });
      save(join(roots[1], "github.json"), { spec, body: "", children: [accepted] });
      appendFileSync(codex, event("event_msg", { type: "task_complete", last_agent_message: "已完成。" }));
      await page(bid);
      const { app, drawer } = await render(false, bid, "421");
      assert.match(drawer.innerHTML, /93 张切片/);
      assert.match(app.innerHTML, /没有找到试跑记录/);
      assert.doesNotMatch(app.innerHTML, /还没有用真实数据走过|真实数据还没走通/);
    });
    await t.test("#85 设计工单无派发，按集成分支尾注显示进度和提交", async () => {
      const cwd = roots[1];
      const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
      const commit = (subject: string, n: number) => {
        git("-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "-q", "--allow-empty", "-m", subject, "-m", `Refs: #${n}\nRole: design`);
        return git("rev-parse", "--short", "HEAD");
      };
      commit("docs(research): 记录技能套件和测试的对照实验", 100);
      const first = commit("feat(ui-design): 新技能，界面设计的判断", 104);
      const second = commit("docs(repo): 升级说明写明第 6 步在哪", 104);
      commit("已有派发的工单", 11);
      git("-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "-q", "--allow-empty", "-m", "不是本仓工单", "-m", "Refs: X101");
      git("switch", "-qc", "ticket/999");
      commit("尚未集成", 101);
      const children = [issue(100), issue(104), issue(101)];
      children[0].title = "技能套件调研和对照实验";
      children[1].title = "新技能 ui-design：界面设计的判断";
      save(join(cwd, "github.json"), { spec, body: "", children });
      const result = await page(bid);
      assert.deepEqual(result.stages[0].items.map((i: { s: string }) => i.s), ["run", "run", "wait"]);
      assert.deepEqual(result.next.map((i: { n: number }) => i.n), [101]);
      const { app, drawer } = await render(false, bid, "104");
      assert.match(app.innerHTML, /2 张在做，2 张按集成分支提交推断/);
      assert.doesNotMatch(app.innerHTML, /等验收|中断，要接着做/);
      assert.ok(drawer.innerHTML.includes(`${first} feat(ui-design): 新技能`));
      assert.ok(drawer.innerHTML.includes(`${second} docs(repo): 升级说明`));
      assert.doesNotMatch(drawer.innerHTML, /还没开工|对照实验|尚未集成|派给/);
      assert.match((await render(true, bid, "104")).app.innerHTML, /集成分支提交 .*新技能/);
      children[0] = issue(100, "", true);
      children.push(issue(11));
      save(join(cwd, "github.json"), { spec, body: "", children });
      await page(bid);
      const mixed = await render(false, bid);
      assert.match(mixed.app.innerHTML, /2 张在做，1 张按集成分支提交推断/);
      assert.doesNotMatch(mixed.drawer.innerHTML, /集成分支提交/);
      children[1] = issue(104, "", true);
      save(join(cwd, "github.json"), { spec, body: "", children });
      assert.equal((await page(bid)).stages[0].items[1].s, "done");
    });
    await t.test("#85 17:50 审查结束，18:01 只写正在试跑；反过来只写审查", async () => {
      const replay = (name: string, workType: string) => line({
        v: 1, event: "start", id: name, name, repo: roots[0], pid: process.pid,
        dispatcher: { host: "claude-code", session: "main-0" },
        started: Date.parse("2026-12-30T17:49:05+08:00"), workType, seat: "review",
      });
      const finish = (name: string) => save(join(dir, name + ".json"), {
        started: Date.parse("2026-12-30T17:42:02+08:00"), at: Date.parse("2026-12-30T17:50:15+08:00"), success: true,
      });
      finish("review-7-b");
      save(join(dir, "run-trial.md"), "走到：领用\n");
      await page(aid);
      assert.match((await render()).app.innerHTML, /class="st\s+halt"[^>]*><span class="hl ">上次试跑停在这里/);
      appendFileSync(join(dispatch, "runs.jsonl"), replay("review-7-trial", "试跑"));
      const heading = async () => {
        await page(aid);
        return /<h1>(.*?)<\/h1>/.exec((await render()).app.innerHTML)?.[1];
      };
      assert.equal(await heading(), "这一批做完了，正在试跑");
      assert.match((await render()).app.innerHTML, /class="hl now">试跑正走到这里/);
      appendFileSync(join(dispatch, "runs.jsonl"), replay("review-7-c", "审查"));
      assert.equal(await heading(), "这一批做完了，正在试跑和审查");
      finish("review-7-trial");
      assert.equal(await heading(), "这一批做完了，正在审查");
    });
    const registry = join(dispatch, "runs.jsonl"), root = roots[1];
    const github = join(root, "github.json");
    const activity = (host: string, live: boolean, name = "review-7-last", workType = "审查") => {
      const run = { v: 1, event: "start", id: "R", name, repo: root, pid: process.pid,
        title: "父 spec #7", started: Date.now() - 10000, seat: name.startsWith("review") ? "review" : "engineering",
        workType, dispatcher: { host, session: host === "claude-code" ? "main-0" : "main-1" } };
      save(registry, line(regs[0]) + line(run) + (live ? "" : line({ v: 1, event: "end", id: "R", at: Date.now() })));
    };
    const view = async (timeline = false) => {
      await page(bid);
      return (await render(timeline, bid, "")).app.innerHTML;
    };
    await t.test("审查 3：三种主会话结束都不投影正文，只在后台空闲时提示停下的时间", async () => {
      save(github, { spec, body: "", children: [issue(11)] });
      const pi = join(tmp, "pi-config/sessions", `--${root.slice(1).replaceAll("/", "-")}--`, "2026-12-30T00-00-00-000Z_main-1.jsonl");
      const file = join(home, ".claude/projects", root.replace(/[^a-zA-Z0-9-]/g, "-"), "main-0.jsonl");
      const text = "回顾：下面仅复述原问题，不需要回复。\n\n你之前问的是：如何为 SYNTH-547 重置密码？";
      const content = [{ type: "thinking", thinking: "SYNTH-THINK" }, { type: "text", text }];
      save(file, assistant({ stop_reason: "end_turn", content }));
      appendFileSync(codex, event("response_item", { type: "message", role: "assistant", phase: "final_answer", content: [{ type: "output_text", text }] }) + event("event_msg", { type: "task_complete", last_agent_message: text }));
      save(pi, line({ type: "session", version: 3, id: "main-1", timestamp: iso(20), cwd: root }) +
        line({ type: "message", timestamp: iso(5), message: { role: "assistant", model: "pi-model", stopReason: "stop", content } }) +
        line({ type: "message", timestamp: iso(3) }) +
        line({ type: "label", timestamp: iso(2), label: "SYNTH-LABEL" }));
      for (const host of ["claude-code", "codex", "pi"]) {
        activity(host, true);
        const busy = await view();
        assert.match(busy, /正在审查/);
        assert.doesNotMatch(busy, /等你|SYNTH/);
        activity(host, false);
        const snapshot = await page(bid);
        if (host === "pi") assert.deepEqual(snapshot.seats[0].slice(1, 3), ["pi", "pi-model"]);
        assert.deepEqual(snapshot.questions, []);
        assert.doesNotMatch(JSON.stringify(snapshot) + await shell(bid), /SYNTH|回顾：|你之前问的是/);
        for (const timeline of [false, true]) {
          const html = (await render(timeline, bid, "")).app.innerHTML;
          assert.match(html, /<h1>主会话停下来了，可能在等你<\/h1>/);
          assert.match(html, /从 .*\d\d:\d\d 开始，到会话里看/);
        }
      }
      save(join(root, ".codex-runs/gh-11.events.jsonl"), line({ at: Date.now() }));
      activity("pi", true, "gh-11", "工程");
      assert.match(await view(), /<h1>1 个派发在跑<\/h1>/);
      activity("pi", false);
      const lock = join(root, ".git/run-spec-verification.lock", `${process.pid}-fixture.identity`);
      save(lock, "{}");
      assert.match(await view(), /<h1>正在验证<\/h1>/);
      rmSync(dirname(lock), { recursive: true });
      assert.match(await view(), /可能在等你/);
      appendFileSync(pi, line({ type: "message", timestamp: iso(1), message: { role: "user", content: "禁止泄露" } }));
      assert.doesNotMatch(await view(), /可能在等你/);
    });
    await t.test("审查时至少关闭一张工单才提示这一批做完了", async () => {
      activity("codex", true);
      save(github, { spec, body: "", children: [issue(11), issue(12)] });
      assert.match(await view(), /<h1>正在审查<\/h1>/);
      save(github, { spec, body: "", children: [issue(11, "", true), issue(12)] });
      assert.match(await view(), /<h1>这一批做完了，正在审查<\/h1>/);
    });
    await t.test("审查 4：唯一工单关闭，最后的审查和试跑优先，只有打开的 PR 才等合并", async () => {
      const closed = { spec, body: "", children: [issue(11, "", true)] };
      save(github, closed);
      activity("codex", true);
      const reviewing = await page(bid);
      assert.equal(reviewing.end, null);
      const timeline = (await render(true, bid, "")).app.innerHTML;
      assert.match(timeline, /<h1>这一批做完了，正在审查<\/h1>/);
      assert.match(timeline, /1 \/ 1 张，1 份审查在跑/);
      activity("codex", false);
      assert.match(await view(), /<h1>工单都关了，还没开 PR<\/h1>/);
      for (const state of ["CLOSED", "OPEN"]) {
        save(github, { ...closed, prs: [{ state, url: "https://github.com/sample/example/pull/9", body: "Closes #7\n\n### 遗留清单\n\n| 遗留 | 怎么触发 |\n|---|---|\n| 甲 | 先 a 后 b |\n| 乙 | 断电 |\n" }] });
        const html = await view();
        assert.match(html, state === "OPEN" ? /等你合并/ : /还没开 PR/);
        if (state === "OPEN") {
          assert.match(html, /没修的 2 条/);
          assert.deepEqual((await page(bid)).end.left, ["甲；先 a 后 b", "乙；断电"]);
        }
      }
      save(join(root, "fail-pr"), "");
      assert.match(await view(), /暂时查不到 PR 状态/);
      rmSync(join(root, "fail-pr"));
      activity("codex", true, "review-7-last", "试跑");
      assert.match(await view(), /<h1>这一批做完了，正在试跑<\/h1>/);
    });
    await t.test("审查 5：切回时间轴时替换待答问题并保留位置，回答后关闭抽屉", async () => {
      activity("codex", true);
      save(github, { spec, body: "", children: [issue(11)] });
      const ask = (question: string) => appendFileSync(codex, event("response_item", {
        type: "function_call", name: "request_user_input", call_id: "ask",
        arguments: JSON.stringify({ questions: [{ question, options: [{ label: "继续" }] }] }),
      }));
      ask("是否继续？");
      await page(bid);
      const ui = await render(true, bid, "");
      await ui.listeners.get("click")!({ target: { closest: () => ({ dataset: {}, hasAttribute: (k: string) => k === "data-ask" }) } });
      assert.match(ui.drawer.innerHTML, /是否继续？/);
      ui.document.hidden = false;
      ui.drawer.scrollTop = 61;
      ui.grid.scrollLeft = 120;
      ask("选哪个？");
      await ui.listeners.get("60000")!();
      assert.match(ui.content.innerHTML, /选哪个？/);
      assert.doesNotMatch(ui.content.innerHTML, /是否继续？/);
      assert.equal(ui.drawer.scrollTop, 61);
      assert.equal(ui.grid.scrollLeft, 120);
      assert.ok(ui.state().open);
      ask("是否继续？");
      await ui.listeners.get("60000")!();
      assert.match(ui.content.innerHTML, /是否继续？/);
      appendFileSync(codex, event("event_msg", { type: "task_complete", last_agent_message: "已结束。" }));
      await ui.listeners.get("visibilitychange")!();
      assert.equal(ui.state().open, false);
      assert.doesNotMatch(ui.content.innerHTML + ui.app.innerHTML, /是否继续|已结束。/);
      assert.equal(ui.grid.scrollLeft, 120);
    });
    await t.test("验证进程必须仍持有该仓库日志，结束后前台下次本机轮询就更新", async (t) => {
      activity("codex", false);
      const ready = join(tmp, "ready"), release = join(tmp, "release");
      const command = [process.execPath, "-e", `
        const fs = require('node:fs');
        fs.writeFileSync(${JSON.stringify(ready)}, '');
        setInterval(() => { if (fs.existsSync(${JSON.stringify(release)})) process.exit(7); }, 20);
        setTimeout(() => process.exit(91), 15000);`];
      const config = join(root, "docs/agents/run-spec.json");
      const original = readFileSync(config, "utf8");
      save(join(root, `.codex-runs/verify-main-${Date.now()}-${process.pid}.log`), "");
      assert.match(await view(), /可能在等你/);
      for (const [args, exclusiveVerification] of [
        [["verify", "--full"], true], [["verify", "--full"], false],
        [["pr-check", "9"], false], [["land", "11", "12"], false],
      ] as const) await t.test(`${args.join(" ")} 排队=${exclusiveVerification}`, async () => {
        save(config, { verificationCommand: command, prCheckCommand: command, exclusiveVerification,
          installCommand: ["true"], symlinkDirectories: [], acceptanceRoot: "out/qa",
          codexSandbox: "danger-full-access", dispatchScript: "unused.mjs" });
        if (args[0] === "land") {
          const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd });
          git(root, "switch", "-q", "spec/7-example");
          git(root, "config", "user.name", "Fixture");
          git(root, "config", "user.email", "test@example.org");
          save(join(root, ".gitignore"), ".codex-runs\ngithub.json\n");
          git(root, "add", ".gitignore", "docs/agents/run-spec.json");
          git(root, "commit", "-qm", "fixture");
          for (const n of [11, 12]) {
            const tree = `${root}.worktrees/${n}`;
            git(root, "worktree", "add", "-q", "-b", `ticket/${n}`, tree);
            save(join(tree, `${n}.txt`), "ticket");
            git(tree, "add", `${n}.txt`);
            git(tree, "commit", "-qm", `ticket ${n}`);
          }
        }
        for (const file of [ready, release]) rmSync(file, { force: true });
        const ui = await render(false, bid, "");
        assert.match(ui.app.innerHTML, /可能在等你/);
        const job = spawn(process.execPath, [cli, ...args], { cwd: root, env: {
          ...process.env, HOME: home, XDG_CONFIG_HOME: join(tmp, "config"), PATH: dirname(gh) + delimiter + process.env.PATH,
        } });
        let output = "";
        for (const stream of [job.stdout, job.stderr]) stream.on("data", data => output += data);
        const done = once(job, "close");
        try {
          const deadline = Date.now() + 10000;
          while (!existsSync(ready) && job.exitCode === null && Date.now() < deadline)
            await new Promise(resolve => setTimeout(resolve, 20));
          assert.ok(existsSync(ready), output);
          const snapshot = await page(bid);
          assert.equal(snapshot.verifying, true);
          assert.equal(snapshot.stopped, false);
          assert.ok(!JSON.stringify(snapshot).includes(root));
          await ui.listeners.get("3000")!();
          assert.equal(ui.state().requests, 0);
          ui.document.hidden = false;
          await ui.listeners.get("3000")!();
          assert.equal(ui.state().requests, 2);
          assert.match(ui.app.innerHTML, /<h1>正在验证<\/h1>/);
          assert.doesNotMatch(ui.app.innerHTML, /等你/);
        } finally {
          save(release, "");
          await done;
        }
        assert.equal(job.exitCode, args[0] === "land" ? 1 : 7, output);
        const before = ui.pendingSnapshots.length;
        ui.net.down = true;
        for (let i = 0; i < 3; i++) await ui.listeners.get("3000")!();
        assert.equal(ui.pendingSnapshots.length, before + 1);
        assert.match(ui.app.innerHTML, /<h1>正在验证<\/h1>/);
        ui.net.down = false;
        await ui.listeners.get("60000")!();
        assert.match(ui.pendingSnapshots.at(-1)!, /<h1>正在验证<\/h1>/);
        assert.match(ui.app.innerHTML, /可能在等你/);
      });
      save(config, original);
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
