/**
 * run 的 CLI 接缝：真实临时 git 主工作区与 linked worktree、隔离 XDG、假 gh 与框架。
 * 验证精确关联、重名、预览不写、评分表/cleanup 辅助保护和多框架审查批次。
 * 从公开 tickets.ts 入口检查模型启动参数、记录、评论与退出码，无网络调用。
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";

const cli = join(import.meta.dirname, "tickets.ts");
const fixture = () => {
  const base = mkdtempSync(join(tmpdir(), "run-cli-"));
  const root = join(base, "main checkout");
  const tree = `${root}.worktrees/29`;
  const bin = join(base, "bin");
  const xdg = join(base, "xdg");
  mkdirSync(root);
  mkdirSync(bin);
  mkdirSync(join(xdg, "agent-workflow"), { recursive: true });
  const git = (args: string[]) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  };
  git(["init", "-b", "spec/22-fixture"]);
  git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-m", "fixture"]);
  git(["init", "--bare", join(base, "remote")]);
  git(["remote", "add", "origin", join(base, "remote")]);
  git(["worktree", "add", "-b", "ticket/29", tree]);
  for (const cwd of [root, tree]) {
    mkdirSync(join(cwd, "docs/agents"), { recursive: true });
    mkdirSync(join(cwd, "docs/roles"));
    writeFileSync(join(cwd, "AGENTS.md"), "# 共同规则\n");
    writeFileSync(join(cwd, "docs/roles/engineering.md"), "# 角色：工程负责人\n");
    writeFileSync(join(cwd, "docs/agents/run-spec.json"), JSON.stringify({ verificationCommand: ["true"], installCommand: ["true"], symlinkDirectories: [], acceptanceRoot: "out/qa", codexSandbox: "read-only" }));
  }
  const script = (name: string, source: string) => writeFileSync(join(bin, name), `#!${process.execPath}\n${source}`, { mode: 0o755 });
  script("gh", `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const base = process.env.RUN_FIXTURE;
const call = {args};
if (args.includes('--body-file')) call.body = fs.readFileSync(args[args.indexOf('--body-file') + 1], 'utf8');
fs.appendFileSync(path.join(base, 'gh.jsonl'), JSON.stringify(call) + '\\n');
if (args[0] === 'repo') console.log(JSON.stringify({nameWithOwner:'owner/repo'}));
else if (call.body) console.log('comment-url');
else if (args.includes('--slurp')) console.log(JSON.stringify([[]]));
else console.log(JSON.stringify({number:22,title:'spec',state:'open',body:''}));
`);
  script("codex", `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('fixture codex'); process.exit(0); }
const prompt = fs.readFileSync(0, 'utf8');
fs.appendFileSync(path.join(process.env.RUN_FIXTURE, 'agents.jsonl'), JSON.stringify({agent:'codex',args,prompt,cwd:process.cwd()}) + '\\n');
if (process.env.PROBE_WORKTREE) require(process.env.PROBE_WORKTREE);
fs.writeFileSync(args[args.indexOf('-o')+1], '审查通过');
for (const event of [{type:'thread.started',thread_id:'fixture'}, {type:'turn.completed',model:'actual-codex',usage:{input_tokens:100,cached_input_tokens:20,output_tokens:30}}]) console.log(JSON.stringify(event));
if (process.env.FAIL_CODEX) process.exit(7);
`);
  script("claude", `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('fixture claude'); process.exit(0); }
const prompt = fs.readFileSync(0, 'utf8');
fs.appendFileSync(path.join(process.env.RUN_FIXTURE, 'agents.jsonl'), JSON.stringify({agent:'claude',args,prompt,cwd:process.cwd()}) + '\\n');
const events = [{type:'assistant',message:{id:'reply',model:'actual-claude',content:[{type:'text',text:'审查通过'}]}},{type:'result',subtype:'success',is_error:false,result:'审查通过',usage:{input_tokens:50,cache_read_input_tokens:10,output_tokens:5}}];
for (const event of events) console.log(JSON.stringify(event));
`);
  script("pi", `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('fixture pi'); process.exit(process.env.FAIL_PI_VERSION ? 3 : 0); }
const prompt = fs.readFileSync(0, 'utf8');
fs.appendFileSync(path.join(process.env.RUN_FIXTURE, 'agents.jsonl'), JSON.stringify({agent:'pi',args,prompt,cwd:process.cwd()}) + '\\n');
if (args.includes('rpc')) process.exit(91);
const text = '必须改：无';
for (const event of [{type:'session',id:'fixture-pi'}, {type:'message_end',message:{role:'assistant',provider:'fixture',model:'pi',stopReason:'stop',content:[{type:'text',text}],usage:process.env.MISSING_PI_USAGE ? undefined : {input:20,cacheRead:5,cacheWrite:0,output:7}}}, {type:'agent_settled',aborted:false}]) console.log(JSON.stringify(event));
if (process.env.FAIL_PI) { console.error('fixture failure'); process.exitCode = 7; }
`);
  const env = { ...process.env, XDG_CONFIG_HOME: xdg, CODEX_HOME: join(base, "codex"), CODEX_DISPATCH_HOME: join(xdg, "codex-dispatch"), RUN_FIXTURE: base, PATH: `${bin}${delimiter}${process.env.PATH}` };
  for (const key of ["CODEX_MODEL", "CODEX_EFFORT", "CODEX_SANDBOX", "CODEX_DRY_RUN", "CODEX_DISPATCH_TEST_AGENT"]) delete (env as NodeJS.ProcessEnv)[key];
  const calls = (file: string): Record<string, any>[] => existsSync(join(base, file)) ? readFileSync(join(base, file), "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
  const run = (args: string[], extra: NodeJS.ProcessEnv = {}, cwd = tree) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, env: { ...env, ...extra }, encoding: "utf8", timeout: 15000 });
    assert.ifError(result.error);
    return result;
  };
  const seats = (value: unknown) => writeFileSync(join(xdg, "agent-workflow/seats.json"), JSON.stringify(value));
  return { base, root, tree, xdg, bin, env, run, calls, seats, cleanup: () => rmSync(base, { recursive: true, force: true }) };
};

const refScenario = (f: ReturnType<typeof fixture>) => {
  const git = (...args: string[]) => {
    const r = spawnSync("git", args, { cwd: f.root, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  writeFileSync(join(f.root, "version"), "指定版本");
  git("add", "AGENTS.md", "docs/roles/engineering.md", "version");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-m", "指定版本");
  const commit = git("rev-parse", "HEAD");
  git("branch", "target", commit);
  writeFileSync(join(f.root, "version"), "主工作区未提交内容");
  mkdirSync(join(f.root, "assets"));
  const configFile = join(f.tree, "docs/agents/run-spec.json");
  const install = join(f.base, "install.cjs");
  writeFileSync(install, `
const fs = require('node:fs');
const path = require('node:path');
const cwd = process.cwd();
fs.writeFileSync('installed', [fs.readFileSync('version', 'utf8'), fs.realpathSync('assets'), process.env.SHARED_ROOT].join('\\n'));
fs.writeFileSync(path.join(process.env.RUN_FIXTURE, 'install-cwd'), cwd);
if (process.env.HOLD === 'install') setInterval(() => {}, 1000);
if (process.env.FAIL_INSTALL) { console.error('安装测试失败详情'); process.exit(23); }
`);
  writeFileSync(configFile, JSON.stringify({ ...JSON.parse(readFileSync(configFile, "utf8")), installCommand: [process.execPath, install], symlinkDirectories: ["assets"], verificationEnv: { SHARED_ROOT: "{mainRoot}" } }));
  const probe = join(f.base, "probe.cjs");
  writeFileSync(probe, `
const fs = require('node:fs');
const path = require('node:path');
const git = (...args) => require('node:child_process').execFileSync('git',args,{encoding:'utf8'}).trim();
const data = { cwd: process.cwd(), commit: git('rev-parse','HEAD'), branch: git('branch','--show-current'), install: fs.readFileSync('installed','utf8'), env: process.env.SHARED_ROOT };
fs.appendFileSync(path.join(process.env.RUN_FIXTURE,'trees.jsonl'),JSON.stringify(data)+'\\n');
fs.mkdirSync('out/qa/probe', {recursive:true});
fs.writeFileSync('out/qa/probe/result', process.cwd());
if (process.platform !== 'win32') fs.symlinkSync(process.env.RUN_FIXTURE, 'out/qa/outside');
fs.writeFileSync('scratch', '不应带回');
if (process.env.BLOCK_COLLECTION) fs.writeFileSync(path.join(process.env.SHARED_ROOT, 'out'), '保留');
if (process.env.HOLD === 'agent') setInterval(() => {}, 1000);
`);
  return { git, commit, env: { PROBE_WORKTREE: probe, TMPDIR: f.base, TEMP: f.base, TMP: f.base }, before: git("worktree", "list", "--porcelain") };
};

test("run --ref 固定目标提交，多模型分别安装、归集证据、关联评分表；预览不写", () => {
  const f = fixture();
  try {
    const s = refScenario(f);
    f.seats({ seats: { review: { default: [{ agent: "codex", model: "first" }, { agent: "codex", model: "second" }] } } });
    rmSync(join(f.tree, "docs/roles/engineering.md"));
    writeFileSync(join(f.tree, "brief.txt"), "未提交的审查说明");
    const args = ["run", "brief.txt", "--ref", "target", "--seat", "review", "--spec", "22"];
    const preview = f.run([...args, "--dry-run"], s.env);
    assert.equal(preview.status, 0, preview.stderr);
    assert.ok(preview.stdout.includes(s.commit));
    assert.ok(preview.stdout.includes("安装命令："));
    const planned = [...preview.stdout.matchAll(/将新建临时工作区：(.+?)（/g)].map(match => match[1]);
    assert.equal(new Set(planned).size, 2);
    assert.ok(planned.every(path => !existsSync(path)));
    assert.ok(!existsSync(join(f.base, "install-cwd")) && !existsSync(join(f.root, ".codex-runs")));
    assert.equal(s.git("worktree", "list", "--porcelain"), s.before);
    const qa = join(f.root, "out/qa/probe");
    mkdirSync(qa, { recursive: true });
    writeFileSync(join(qa, "result"), "已有证据");
    const result = f.run(args, s.env);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const rows = f.calls("trees.jsonl");
    assert.equal(rows.length, 2);
    assert.notEqual(rows[0].cwd, rows[1].cwd);
    for (const [i, row] of rows.entries()) {
      assert.equal(row.commit, s.commit);
      assert.equal(row.branch, "");
      assert.equal(row.env, f.root);
      assert.equal(row.install, `指定版本\n${join(f.root, "assets")}\n${f.root}`);
      assert.equal(readFileSync(join(qa, `result.${i + 2}`), "utf8"), row.cwd);
      assert.ok(!existsSync(row.cwd));
      assert.match(f.calls("agents.jsonl")[i].prompt, /未提交的审查说明/);
    }
    assert.equal(readFileSync(join(qa, "result"), "utf8"), "已有证据");
    assert.ok(!existsSync(join(f.root, "out/qa/outside")) && !existsSync(join(f.root, "scratch")));
    assert.equal(s.git("worktree", "list", "--porcelain"), s.before);
    const names = ["review-22-1-codex", "review-22-2-codex"];
    assert.deepEqual(JSON.parse(readFileSync(join(f.root, ".codex-runs/review-22.batch.json"), "utf8")).records, names);
    const card = JSON.parse(f.run(["scorecard", "22", "--dry-run"]).stdout);
    assert.deepEqual(card.recordBindings, names);
    assert.deepEqual(card.dispatches.value.map((row: { record: string }) => row.record), names);
    assert.ok(card.dispatches.value.every((row: { exitCode: { value: number }; actualModel: string }) => row.exitCode.value === 0 && row.actualModel === "actual-codex"));
  } finally { f.cleanup(); }
});

for (const failure of ["FAIL_INSTALL", "FAIL_CODEX"]) test(`run --ref ${failure} 只回收自己的工作区`, () => {
  const f = fixture();
  try {
    const s = refScenario(f);
    const result = f.run(["run", "小审查", "--ref", s.commit, "--seat", "review", "--name", "probe"], { ...s.env, [failure]: "1" });
    const installFailed = failure === "FAIL_INSTALL";
    assert.equal(result.status, installFailed ? 2 : 1, result.stdout + result.stderr);
    const path = readFileSync(join(f.base, "install-cwd"), "utf8");
    assert.ok(!existsSync(path));
    assert.equal(s.git("worktree", "list", "--porcelain"), s.before);
    assert.equal(f.calls("agents.jsonl").length, installFailed ? 0 : 1);
    if (installFailed) assert.match(result.stderr, /安装测试失败详情/);
    else {
      assert.equal(readFileSync(join(f.root, "out/qa/probe/result"), "utf8"), path);
      assert.equal(JSON.parse(readFileSync(join(f.root, ".codex-runs/probe.json"), "utf8")).success, false);
    }
  } finally { f.cleanup(); }
});

for (const phase of ["install", "agent"]) test(`run --ref ${phase} 收到 SIGTERM 时清理，运行名额随之释放`, { skip: process.platform === "win32" }, async () => {
  const f = fixture();
  try {
    const s = refScenario(f);
    const child = spawn(process.execPath, [cli, "run", "核对中断", "--seat", "research", "--name", "signal", "--ref", s.commit], { cwd: f.tree, env: { ...f.env, ...s.env, HOLD: phase } });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { output += chunk; });
    const closed = new Promise(resolve => child.once("close", resolve));
    try {
      const marker = phase === "install" ? "install-cwd" : "trees.jsonl";
      for (let i = 0; i < 300 && !existsSync(join(f.base, marker)) && child.exitCode === null; i++) await delay(25);
      assert.ok(existsSync(join(f.base, marker)), output);
      const path = readFileSync(join(f.base, "install-cwd"), "utf8");
      if (phase === "agent") {
        const slots = f.run(["slots"]);
        assert.equal(slots.status, 0);
        assert.ok(slots.stdout.includes("名字：signal；") && slots.stdout.includes(path));
      }
      child.kill("SIGTERM");
      assert.notEqual(await closed, 0);
      assert.ok(!existsSync(path));
      assert.equal(s.git("worktree", "list", "--porcelain"), s.before);
      assert.doesNotMatch(f.run(["slots"]).stdout, /名字：signal；/);
      if (phase === "agent") assert.equal(readFileSync(join(f.root, "out/qa/probe/result"), "utf8"), path);
    } finally { if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM"); await closed; }
  } finally { f.cleanup(); }
});

test("run --ref 的临时目录与工单工作区同级", () => {
  const f = fixture();
  try {
    const s = refScenario(f);
    const args = ["run", "检查位置", "--ref", "target", "--seat", "research"];
    const preview = f.run([...args, "--dry-run"], s.env);
    assert.equal(preview.status, 0, preview.stderr);
    assert.equal(join(preview.stdout.match(/将新建临时工作区：(.+?)（/)![1], ".."), `${f.root}.worktrees`);
    const result = f.run(args, s.env);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(join(f.calls("trees.jsonl")[0].cwd, ".."), `${f.root}.worktrees`);
  } finally { f.cleanup(); }
});

test("run --ref 只在配置丢弃模式时提醒换名或换位置，截图按指令过滤", () => {
  const f = fixture();
  try {
    const s = refScenario(f);
    const file = join(f.tree, "docs/agents/run-spec.json");
    const config = JSON.parse(readFileSync(file, "utf8"));
    const patterns = ["**/*.png", "!keep.png"];
    writeFileSync(s.env.PROBE_WORKTREE, `const fs = require('node:fs'); fs.mkdirSync('out/qa', {recursive:true});
      for (const name of ['image.png','keep.png','log.txt']) fs.writeFileSync('out/qa/'+name, 'proof');`);
    const dispatch = () => {
      const result = f.run(["run", "试跑", "--ref", "target", "--seat", "research"], s.env);
      assert.equal(result.status, 0, result.stderr);
      return f.calls("agents.jsonl").at(-1)!.prompt.split("\n").find((line: string) => line.includes("要交回的证据"));
    };
    writeFileSync(file, JSON.stringify({ ...config, disposableIgnored: patterns }));
    const note = dispatch();
    assert.match(note, /disposableIgnored.*不会带回.*换个名字或位置/);
    for (const pattern of patterns) assert.ok(note.includes(pattern));
    assert.doesNotMatch(note, /全部带回/);
    assert.deepEqual(readdirSync(join(f.root, "out/qa")).sort(), ["keep.png", "log.txt"]);
    writeFileSync(file, JSON.stringify(config));
    assert.equal(dispatch(), "只在当前临时工作区执行；勿改主工作区或其他 worktree。指向主工作区的软链接只读：assets。要交回的证据（命令、输出、截图、复现脚本）放在当前工作区的 out/qa 下，会全部带回主工作区；源码副本、依赖和构建产物放在别处。");
    assert.ok(existsSync(join(f.root, "out/qa/image.png")));
  } finally { f.cleanup(); }
});

test("run --ref 归集按仓库相对的 disposableIgnored 计数并保留反选文件", () => {
  const f = fixture();
  try {
    const s = refScenario(f);
    const file = join(f.tree, "docs/agents/run-spec.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), disposableIgnored: ["/out/qa/cache/", "*.tmp", "!keep.tmp", "/out/qa/bundle/**", "!/out/qa/bundle/proof"] }));
    writeFileSync(s.env.PROBE_WORKTREE, `const fs = require('node:fs'); fs.mkdirSync('out/qa/cache', {recursive:true});
      fs.mkdirSync('out/qa/bundle');
      for (const file of ['bundle/proof','bundle/drop','cache/a','cache/b','drop.tmp','keep.tmp','report']) fs.writeFileSync('out/qa/'+file, file);`);
    const result = f.run(["run", "收回产物", "--ref", "target", "--seat", "research"], s.env);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readdirSync(join(f.root, "out/qa")).sort(), ["bundle", "keep.tmp", "report"]);
    assert.deepEqual(readdirSync(join(f.root, "out/qa/bundle")), ["proof"]);
    assert.match(result.stdout, /disposableIgnored.*跳过 4 个/);
  } finally { f.cleanup(); }
});

test("run --ref 判挂后照抄命令能从原目录再次派发，保留任务与覆盖参数", { skip: process.platform === "win32" }, () => {
  const f = fixture();
  try {
    const s = refScenario(f);
    const clock = join(f.base, "clock.cjs");
    writeFileSync(clock, `if (process.argv[1]?.endsWith('run-seat.ts')) { const later = setTimeout; global.setTimeout = (fn, ms, ...a) => later(fn, ms >= 60000 ? 300 : ms, ...a); }`);
    const file = "审查 ' $说明.txt";
    writeFileSync(join(f.tree, file), "从调用工作区读取任务");
    const args = ["run", file, "--seat", "research", "--ref", "target", "--agent", "codex", "--model", "model one", "--effort", "high", "--permission", "read-only", "--name", "retry"];
    const first = f.run(args, { ...s.env, HOLD: "agent", NODE_OPTIONS: `--require=${JSON.stringify(clock)}` });
    assert.equal(first.status, 1, first.stdout + first.stderr);
    const retry = first.stdout.match(/续做命令（在原调用目录运行）：(.+)/)?.[1];
    assert.ok(retry, first.stdout);
    const result = spawnSync("sh", [], { cwd: f.tree, env: { ...f.env, ...s.env }, input: retry, encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    const calls = f.calls("agents.jsonl");
    assert.equal(calls.length, 2, retry);
    assert.equal(calls[1].prompt, calls[0].prompt);
    assert.equal(calls[1].args[calls[1].args.indexOf("-m") + 1], "model one");
    assert.notEqual(calls[1].cwd, calls[0].cwd);
    assert.match(result.stdout, /记录名：retry-2/);
  } finally { f.cleanup(); }
});

test("run --ref 收回受阻仍保留验收原件，不覆盖冲突路径，不遗留工作区", () => {
  const f = fixture();
  try {
    const s = refScenario(f);
    const result = f.run(["run", "核对归集失败", "--seat", "review", "--ref", s.commit], { ...s.env, BLOCK_COLLECTION: "1" });
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.equal(readFileSync(join(f.root, "out"), "utf8"), "保留");
    const backup = /原件已另存 (.+?)：/.exec(result.stderr)?.[1];
    assert.ok(backup, result.stderr);
    const [row] = f.calls("trees.jsonl");
    assert.equal(readFileSync(join(backup, "probe/result"), "utf8"), row.cwd);
    assert.ok(!existsSync(row.cwd));
    assert.equal(s.git("worktree", "list", "--porcelain"), s.before);
  } finally { f.cleanup(); }
});

test("run --ref 拒绝无效目标和指向工作区外的验收目录，不改外部目录", () => {
  const f = fixture();
  try {
    const s = refScenario(f);
    const args = ["run", "核对目标", "--seat", "research", "--ref"];
    assert.equal(f.run([...args, "no-such-ref"]).status, 2);
    symlinkSync(f.base, join(f.root, "out"), "dir");
    assert.equal(f.run([...args, s.commit]).status, 2);
    assert.ok(!existsSync(join(f.base, "qa")));
    assert.ok(!existsSync(join(f.root, ".codex-runs")));
    assert.equal(s.git("worktree", "list", "--porcelain"), s.before);
  } finally { f.cleanup(); }
});

for (const seat of ["engineering", "review", "research", "spec-review"]) {
  test(`run 的 ${seat} 席位按约定告知角色并保存进度与登记`, () => {
    const f = fixture();
    try {
      const hasRole = ["engineering", "review", "research"].includes(seat);
      if (!hasRole) rmSync(join(f.tree, "docs/roles/engineering.md"));
      const args = ["run", "只读核对角色传递", "--seat", seat, "--name", `role-${seat}`];
      if (seat === "research") {
        const config = join(f.tree, "docs/agents/run-spec.json");
        writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), workTypes: { 试跑: "走真实场景" } }));
        const trial = f.run([...args, "--work-type", "试跑", "--dry-run"]);
        assert.equal(trial.status, 0, trial.stderr);
        assert.doesNotMatch(trial.stdout, /probe-tests/);
      }
      const preview = f.run([...args, "--dry-run"]);
      assert.equal(preview.status, 0, preview.stderr);
      assert.ok(!existsSync(join(f.root, ".codex-runs")));
      assert.deepEqual(f.calls("agents.jsonl"), []);
      const result = f.run(args);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      const [call] = f.calls("agents.jsonl");
      const progress = readFileSync(join(f.root, `.codex-runs/role-${seat}.progress.log`), "utf8").split("\n")[0];
      const registry = readFileSync(join(f.env.CODEX_DISPATCH_HOME, "runs.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
      const start = registry.find(row => row.event === "start");
      assert.equal(call.prompt.includes("probe-tests"), seat === "engineering");
      assert.equal(start.role, hasRole ? "工程负责人" : null);
      if (hasRole) {
        assert.match(preview.stdout, /角色：工程负责人/);
        assert.match(preview.stdout, /docs\/roles\/engineering.md/);
        assert.match(call.prompt, /^你在本项目中的角色是「工程负责人」。/);
        assert.match(call.prompt, /请先阅读仓库根目录的 AGENTS.md（共同规则）。/);
        assert.match(call.prompt, /再阅读你的角色文档 docs\/roles\/engineering.md/);
        assert.match(progress, /（角色：工程负责人）/);
      } else {
        assert.doesNotMatch(preview.stdout, /角色：|角色文档/);
        assert.doesNotMatch(call.prompt, /本项目中的角色|角色文档/);
        assert.doesNotMatch(progress, /角色：/);
      }
      if (process.env.RUN_SPEC_TEST_EVIDENCE) {
        mkdirSync(process.env.RUN_SPEC_TEST_EVIDENCE, { recursive: true });
        writeFileSync(join(process.env.RUN_SPEC_TEST_EVIDENCE, `run-role-${seat}.txt`), `${preview.stdout}\n进度头：${progress}\n登记：${JSON.stringify(start)}\n`);
      }
    } finally { f.cleanup(); }
  });
}

for (const absolute of [false, true]) {
  test(`run 读取${absolute ? "工作仓库外的绝对路径" : "相对路径"}任务文件并启动派发`, () => {
    const f = fixture();
    try {
      const file = absolute ? join(f.base, "外部任务 空格.md") : "任务 空格.md";
      const task = "读取当前工作仓库的 git 状态。";
      writeFileSync(absolute ? file : join(f.tree, file), task);
      const result = f.run(["run", file, "--seat", "research", "--name", "file-task"]);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      const [call] = f.calls("agents.jsonl");
      assert.equal(f.calls("agents.jsonl").length, 1);
      assert.equal(call.cwd, f.tree);
      assert.ok(call.prompt.includes(`任务：\n${task}`), call.prompt);
      assert.ok(existsSync(join(f.root, ".codex-runs/file-task.md")));
    } finally { f.cleanup(); }
  });
}

test("run associates exact auxiliary names, avoids orphan collisions, and scorecard/cleanup preserve auxiliary evidence", () => {
  const f = fixture();
  try {
    mkdirSync(join(f.root, ".codex-runs"));
    writeFileSync(join(f.root, ".codex-runs/probe.md"), "历史记录");
    writeFileSync(join(f.tree, "task.txt"), "读取 git 状态");
    const args = ["run", "task.txt", "--seat", "research", "--spec", "22", "--name", "probe"];
    const first = f.run(args);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /记录名：probe-2/);
    assert.equal(f.run(args).status, 0);
    const bindingFile = join(f.root, ".codex-runs/scorecard-records.json");
    const bindings = JSON.parse(readFileSync(bindingFile, "utf8"));
    assert.deepEqual(bindings.records.map((row: { name: string }) => row.name), ["probe-2", "probe-3"]);
    assert.equal(f.calls("agents.jsonl")[0].cwd, f.tree);
    assert.match(f.calls("agents.jsonl")[0].prompt, /读取 git 状态/);
    assert.match(f.calls("agents.jsonl")[0].prompt, /不写 GitHub，可以读 issue 和 PR/);
    const card = f.run(["scorecard", "22", "--dry-run"]);
    assert.equal(card.status, 0, card.stderr);
    const parsed = JSON.parse(card.stdout);
    assert.deepEqual(parsed.recordBindings, ["probe-2", "probe-3"]);
    assert.equal(parsed.dispatches.value.length, 2);
    assert.ok(parsed.dispatches.value.every((row: { category: { value: string } }) => row.category.value === "辅助"));
    const cleanup = f.run(["cleanup", "22", "--dry-run", "--no-scorecard"], {}, f.root);
    assert.equal(cleanup.status, 0, cleanup.stderr);
    assert.doesNotMatch(cleanup.stdout, /删除文件或目录：.*probe-[23]/);
    assert.ok(existsSync(join(f.root, ".codex-runs/probe-2.json")));
    assert.equal(readFileSync(join(f.root, ".codex-runs/probe.md"), "utf8"), "历史记录");
  } finally { f.cleanup(); }
});

test("run help, dry-run, invalid seats and conflicting ownership never launch or write", () => {
  const f = fixture();
  try {
    const help = f.run(["run", "--help"]);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /--agent <codex\|claude\|pi\|agy>/);
    for (const args of [
      ["run", "task", "--seat", "research", "--spec", "22", "--name", "probe", "--dry-run"],
      ["run", "task", "--seat", "review", "--spec", "22", "--dry-run"],
    ]) assert.equal(f.run(args).status, 0);
    for (const args of [
      ["run", "task"], ["run", "task", "--seat", "unknown"],
      ["run", "task", "--seat", "research", "--name", "../escape"],
      ["run", "task", "--seat", "research", "--spec", "22", "--name", "review-23", "--dry-run"],
      ["run", "", "--seat", "research"],
      ["run", "task", "--seat", "research", "--spec", "0"],
    ]) assert.equal(f.run(args).status, 2, JSON.stringify(args));
    assert.deepEqual(f.calls("agents.jsonl"), []);
    assert.ok(!existsSync(join(f.root, ".codex-runs")));
    assert.ok(!existsSync(join(f.tree, ".codex-runs")));
    assert.deepEqual(readdirSync(f.xdg), ["agent-workflow"]);
    assert.ok(f.calls("gh.jsonl").every(call => !call.body));
  } finally { f.cleanup(); }
});

test("run review list shares a prompt, records a collision-safe batch, and comments combined usage with actual models", () => {
  const f = fixture();
  try {
    f.seats({ seats: { review: { default: [{ agent: "codex", model: "requested-codex" }, { agent: "claude", model: "requested-claude", effort: "low" }] } } });
    const args = ["run", "审查小改动", "--seat", "review", "--spec", "22", "--name", "review-22-group"];
    const preview = f.run([...args, "--dry-run"]);
    assert.equal(preview.status, 0, preview.stderr);
    assert.ok(!existsSync(join(f.root, ".codex-runs")));
    const result = f.run(args);
    assert.equal(result.status, 0, result.stderr);
    const calls = f.calls("agents.jsonl");
    assert.equal(calls.length, 2);
    assert.equal(calls[0].prompt, calls[1].prompt);
    assert.match(calls[0].prompt, /^你在本项目中的角色是「工程负责人」。/);
    const names = ["review-22-group-1-codex", "review-22-group-2-claude"];
    assert.deepEqual(JSON.parse(readFileSync(join(f.root, ".codex-runs/review-22-group.batch.json"), "utf8")).records, names);
    writeFileSync(join(f.tree, "conclusion.md"), "两份审查均通过。\n");
    const review = f.run(["review", "22", "--record", "review-22-group", "--conclusion-file", "conclusion.md"]);
    assert.equal(review.status, 0, review.stderr);
    const comment = f.calls("gh.jsonl").find(call => call.body)?.body;
    assert.match(comment, /actual-codex/);
    assert.match(comment, /actual-claude/);
    assert.match(comment, /合计.*输入 160（其中缓存 30），输出 35 tokens/);
    const card = f.run(["scorecard", "22", "--dry-run"]);
    assert.equal(JSON.parse(card.stdout).dispatches.value.length, 2, card.stdout);
    assert.equal(f.run(args, { FAIL_CODEX: "1" }).status, 1);
    assert.match(readFileSync(join(f.root, ".codex-runs/review-22-group-2.batch.json"), "utf8"), /review-22-group-2-2-claude/);
    assert.equal(f.calls("agents.jsonl").length, 4);
  } finally { f.cleanup(); }
});

test("run forwards one-shot overrides and keeps an unassociated run outside scorecard bindings", () => {
  const f = fixture();
  try {
    const result = f.run(["run", "只读核对", "--seat", "research", "--agent", "claude", "--model", "override-model", "--effort", "low", "--permission", "read-only", "--name", "overridden"]);
    assert.equal(result.status, 0, result.stderr);
    const [call] = f.calls("agents.jsonl");
    assert.equal(call.agent, "claude");
    assert.equal(call.args[call.args.indexOf("--model") + 1], "override-model");
    assert.equal(call.args[call.args.indexOf("--effort") + 1], "low");
    assert.match(call.prompt, /本次派发参数覆盖/);
    assert.ok(!existsSync(join(f.root, ".codex-runs/scorecard-records.json")));
  } finally { f.cleanup(); }
});

test("spec-review uses pi file-only tools without skill discovery, isolation or persisted sessions", () => {
  const f = fixture();
  try {
    const profile = { agent: "pi", model: "fixture/pi", effort: "low", permission: "full" };
    f.seats({ seats: { "spec-review": { default: profile } }, agents: { pi: { path: join(f.bin, "pi") } } });
    writeFileSync(join(f.tree, "spec.md"), "审查材料");
    mkdirSync(join(f.tree, "drafts"));
    writeFileSync(join(f.tree, "drafts/ticket.md"), "子工单材料");
    const review = f.run(["review-spec", "22", "--spec-file", "spec.md", "--drafts", "drafts"]);
    assert.equal(review.status, 0, review.stderr);
    const calls = f.calls("agents.jsonl");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].args[calls[0].args.indexOf("--tools") + 1], "read,grep,find,ls");
    for (const call of calls) {
      assert.ok(call.args.includes("--no-extensions"));
      assert.ok(call.args.includes("--no-mcp"));
      assert.ok(call.args.includes("--no-session"));
      assert.ok(!call.args.includes("--no-skills"));
      assert.ok(!call.args.includes("--skill"));
      assert.equal(call.args[call.args.indexOf("--model") + 1], "fixture/pi");
      assert.equal(call.args[call.args.indexOf("--thinking") + 1], "low");
    }
    const summary = JSON.parse(readFileSync(join(f.root, ".codex-runs/review-spec-22-1.json"), "utf8"));
    assert.equal(summary.framework, "pi");
    assert.equal(summary.actualModel, "fixture/pi");
    assert.equal(summary.usage.input_tokens, 20);
    assert.equal(summary.usage.cache_read_input_tokens, 5);
    assert.ok(!readdirSync(f.tree).some(name => name.endsWith("pi-sessions")));
  } finally { f.cleanup(); }
});

test("受限调用的安装、失败、缺用量与拒绝提示取适配器名称和能力", () => {
  const f = fixture();
  try {
    const preload = join(f.base, "adapter-label.mjs");
    const module = new URL("./dispatch/adapters.ts", import.meta.url).href;
    writeFileSync(preload, `import { adapters } from ${JSON.stringify(module)}; adapters.fixture = { ...adapters.pi, id: "fixture", label: "测试框架" }; adapters.claude.label = "本地 Claude"; adapters.codex.label = "本地 Codex";`);
    const env = { NODE_OPTIONS: `--import=${JSON.stringify(preload)}` };
    const capture = (name: string, output: string) => {
      if (!process.env.RUN_SPEC_TEST_EVIDENCE) return;
      mkdirSync(process.env.RUN_SPEC_TEST_EVIDENCE, { recursive: true });
      writeFileSync(join(process.env.RUN_SPEC_TEST_EVIDENCE, name), output);
    };
    f.seats({ seats: { "spec-review": { default: { agent: "fixture" } } }, agents: { fixture: { path: join(f.bin, "pi") } } });
    writeFileSync(join(f.tree, "spec.md"), "审查材料");
    mkdirSync(join(f.tree, "drafts"));
    writeFileSync(join(f.tree, "drafts/ticket.md"), "子工单材料");
    const args = ["review-spec", "22", "--spec-file", "spec.md", "--drafts", "drafts"];
    const missing = f.run(args, { ...env, FAIL_PI_VERSION: "1" });
    assert.equal(missing.status, 2, missing.stdout + missing.stderr);
    assert.match(missing.stderr, /找不到可用的 测试框架 CLI/);
    const failed = f.run(args, { ...env, FAIL_PI: "1" });
    assert.equal(failed.status, 2, failed.stdout + failed.stderr);
    assert.match(failed.stderr, /测试框架 调用失败：fixture failure/);
    const noUsage = f.run(args, { ...env, MISSING_PI_USAGE: "1" });
    assert.equal(noUsage.status, 0, noUsage.stdout + noUsage.stderr);
    const metadata = readFileSync(join(f.root, ".codex-runs/review-spec-22-1.json"), "utf8");
    assert.equal(JSON.parse(metadata).usageUnavailableReason, "测试框架 未返回完整用量。");
    f.seats({ seats: { "spec-review": { default: { agent: "codex" } } } });
    const rejected = f.run(args, env);
    assert.equal(rejected.status, 2, rejected.stdout + rejected.stderr);
    assert.match(rejected.stderr, /本地 Codex 适配器不能保证.*拒绝启动；请使用 本地 Claude 或 pi 或 测试框架/);
    capture("restricted-seat-labels.log", missing.stderr + failed.stderr + metadata + rejected.stderr);
  } finally { f.cleanup(); }
});

test("concurrent run calls reserve different batch prefixes without overwriting records", async () => {
  const f = fixture();
  try {
    const launch = () => new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [cli, "run", "只读任务", "--seat", "research", "--name", "concurrent"], { cwd: f.tree, env: f.env });
      let stderr = "";
      child.stdout.resume();
      child.stderr.on("data", chunk => { stderr += chunk; });
      child.on("error", reject);
      child.on("close", code => {
        try { assert.equal(code, 0, stderr); resolve(); } catch (error) { reject(error); }
      });
    });
    await Promise.all([launch(), launch()]);
    const directory = join(f.root, ".codex-runs");
    assert.ok(existsSync(join(directory, "concurrent.json")));
    assert.ok(existsSync(join(directory, "concurrent-2.json")));
    assert.deepEqual(JSON.parse(readFileSync(join(directory, "concurrent.batch.json"), "utf8")).records, ["concurrent"]);
    assert.deepEqual(JSON.parse(readFileSync(join(directory, "concurrent-2.batch.json"), "utf8")).records, ["concurrent-2"]);
  } finally { f.cleanup(); }
});
