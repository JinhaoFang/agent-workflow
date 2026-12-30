/** 临时仓库驱动 probe-tests，检查副本隔离、抽样与计时、测试命令、信号和强杀后的回收。 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const cli = [join(import.meta.dirname, "tickets.ts"), "probe-tests"];
const original = "# 未提交 🐈\r\nx = 2 + 1\r\n";
function fixture(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), "probe tests-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const cwd = join(base, "repo");
  mkdirSync(cwd);
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  git("init", "-q", "-b", "spec/85-example");
  const write = (file: string, text: string) => writeFileSync(join(cwd, file), text);
  const read = (file = "rules.py") => readFileSync(join(cwd, file), "utf8");
  write("rules.py", "x = 0\n");
  git("add", "rules.py");
  git("-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "-qm", "base");
  git("checkout", "-qb", "ticket/103");
  write("rules.py", original);
  const run = (...args: string[]) => spawnSync(process.execPath, [...cli, ...args], { cwd, encoding: "utf8", timeout: 30000 });
  const command = ["--", process.execPath, "test.cjs", "--help", "two words"];
  const seen = join(base, "seen");
  write("test.cjs", `const fs = require('fs');
if(process.argv[2] !== '--help' || process.argv[3] !== 'two words') process.exit(2);
fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify(fs.readFileSync('rules.py','utf8'))+'\\n');`);
  function clean() {
    assert.deepEqual(readdirSync(`${cwd}.worktrees`), []);
    assert.equal(git("worktree", "list", "--porcelain").toString().trim().split("\n\n").length, 1);
  }
  return { cwd, git, write, read, run, command, seen, clean };
}

test("外部 Git 定位变量不传给副本，测试写索引不改变用户暂存内容，保留配置和认证", t => {
  const f = fixture(t);
  f.git("add", "rules.py");
  f.write("rules.py", "x = 6 + 1\n");
  const keys = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX"];
  const env = { ...process.env, ...Object.fromEntries(keys.map(key => [key, "invalid"])),
    GIT_INDEX_FILE: join(f.cwd, ".git/index"), GIT_CONFIG_COUNT: "0", GIT_SSH_COMMAND: "fixture" };
  f.write("test.cjs", `const env = process.env;
if (${JSON.stringify([...keys, "GIT_INDEX_FILE"])}.some(key => key in env) || env.GIT_CONFIG_COUNT !== '0' || env.GIT_SSH_COMMAND !== 'fixture') process.exit(1);
require('node:child_process').execFileSync('git', ['add', 'rules.py']);`);
  const result = spawnSync(process.execPath, [...cli, "rules.py", ...f.command], { cwd: f.cwd, env, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /测试没发现的改动：[1-9]/);
  assert.equal(f.git("show", ":rules.py").toString(), original);
  assert.equal(f.read(), "x = 6 + 1\n");
});

test("基线失败用例在长输出开头，保留用例名和末尾诊断", t => {
  const f = fixture(t);
  f.write("test.cjs", `console.log('TAP version 13\\n# Subtest: 价格计算\\nnot ok 1 - 价格计算');
console.log('ok 2 - 通过'.repeat(1000)); console.log('末尾诊断'); process.exitCode = 1;`);
  const result = f.run("rules.py", ...f.command);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /失败用例：价格计算/);
  assert.match(result.stderr, /末尾诊断/);
  assert.doesNotMatch(result.stderr, /TAP version/);
});

test("测试留下的后台进程随这一次运行结束，不接着写已删除的日志", { skip: process.platform === "win32" }, t => {
  const f = fixture(t);
  f.write("test.cjs", `const fs = require('fs');
const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => console.log(1), 5)'], { stdio: 'inherit' });
fs.appendFileSync(${JSON.stringify(f.seen)}, child.pid + '\\n'); child.unref(); process.exit();`);
  const result = f.run("rules.py", ...f.command);
  assert.equal(result.status, 0, result.stderr);
  const pids = readFileSync(f.seen, "utf8").trim().split("\n").map(Number);
  assert.equal(pids.length, 2);
  for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  f.clean();
});

test("副本缺少忽略文件时提示对照和处理方法，基线只跑一次；参数错误不启动", t => {
  const f = fixture(t);
  const help = f.run("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Python.*TypeScript.*JavaScript/);
  assert.match(help.stdout, /临时副本.*忽略/);
  for (const args of [["rules.py"], ["rules.py:3-1", ...f.command], ["--seed", "1.5", ...f.command], ["--count", "0", ...f.command]])
    assert.equal(f.run(...args).status, 2);
  f.write(".gitignore", "local\n");
  f.write("local", "secret");
  f.write("test.cjs", f.read("test.cjs") + "fs.readFileSync('local');");
  const result = f.run("rules.py", ...f.command);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /出错：.*副本.*原始测试未通过.*当前工作区.*忽略.*对照.*symlinkDirectories/);
  assert.doesNotMatch(result.stderr, /失败用例：/);
  assert.equal(readFileSync(f.seen, "utf8"), JSON.stringify(original) + "\n");
  f.clean();
});

test("副本先带入暂存后又改的文件、删除和新文件再安装；不写回测试产物，也不替换源文件", t => {
  const f = fixture(t);
  f.write("removed", "gone");
  f.git("add", "removed");
  f.git("-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "-qm", "ticket");
  rmSync(join(f.cwd, "removed"));
  f.git("add", "rules.py");
  f.write("rules.py", "y = 5 - 1\n");
  const path = join(f.cwd, "rules.py");
  linkSync(path, join(f.cwd, "alias"));
  mkdirSync(join(f.cwd, "docs/agents"), { recursive: true });
  mkdirSync(join(f.cwd, "shared"));
  f.write("shared/ref", "ref");
  f.write("docs/agents/run-spec.json", JSON.stringify({ verificationCommand: ["true"], symlinkDirectories: ["shared"], acceptanceRoot: "out/qa", codexSandbox: "read-only",
    installCommand: [process.execPath, "-e", `const fs=require('fs');
if(fs.existsSync('removed') || !fs.lstatSync('shared').isSymbolicLink() || fs.readFileSync('shared/ref','utf8')!=='ref') process.exit(1);
fs.copyFileSync('rules.py','installed');`] }));
  f.write("test.cjs", `const fs=require('fs');
if(fs.readFileSync('installed','utf8')!=='y = 5 - 1\\n') process.exit(1);
fs.mkdirSync('out/qa',{recursive:true}); fs.writeFileSync('out/qa/leak','');`);
  const before = statSync(path);
  const result = f.run("rules.py", ...f.command);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /建立副本耗时 \d+ 毫秒，安装耗时 \d+ 毫秒/);
  assert.match(result.stdout, /rules.py:1:7 .*y = 5 - 1\n  "-" → "\+"/);
  assert.equal(statSync(path).ino, before.ino);
  assert.equal(statSync(path).ctimeMs, before.ctimeMs);
  assert.equal(f.read(), "y = 5 - 1\n");
  for (const name of ["out", "installed", "removed"]) assert.ok(!existsSync(join(f.cwd, name)));
  f.clean();
});

test("从工单子目录调用：在同级副本内按原相对路径运行，删除、改名和目录替换都可见", t => {
  const f = fixture(t);
  const tree = join(`${f.cwd}.worktrees`, "77");
  f.git("worktree", "add", "-qb", "ticket/77", tree);
  const cwd = join(tree, "rules.py");
  rmSync(cwd);
  mkdirSync(cwd);
  writeFileSync(join(cwd, "new file.py"), "answer = 6 + 2\n");
  const result = spawnSync(process.execPath, [...cli, "new file.py", "--", process.execPath, "-e", `
const fs = require('fs');
if(process.cwd() !== process.env.PWD || process.cwd() === ${JSON.stringify(cwd)} || fs.readFileSync('new file.py','utf8') !== 'answer = 6 + 2\\n') process.exit(1);`], { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(`已新建临时工作区：${f.cwd}.worktrees/`));
  assert.match(result.stdout, /准备改 1 处[\s\S]*测试没发现的改动：0 处/);
  assert.deepEqual(readdirSync(`${f.cwd}.worktrees`), ["77"]);
});

test("分叉点含已提交和未提交改动，排除测试，逐处运行；--base 只选后续行", t => {
  const f = fixture(t);
  f.git("add", "rules.py");
  f.git("-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "-qm", "ticket");
  const text = original + "y = 4 * 2\r\n";
  f.write("rules.py", text);
  f.write("test_example.py", "assert 3 > 2");
  f.write("rules.test.ts", "if (x) x++");
  const result = f.run("--seed", "-1", ...f.command);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /准备改 2 处.*秒/);
  assert.match(result.stdout, /rules.py:2:7 .*x = 2 \+ 1\n  "\+" → "-"/);
  assert.match(result.stdout, /rules.py:3:7 .*y = 4 \* 2/);
  const [first, ...changed] = readFileSync(f.seen, "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.equal(first, text);
  assert.deepEqual(changed.sort(), [text.replace("+", "-"), text.replace("*", "/")].sort());
  assert.equal(f.read(), text);
  assert.match(f.run("--base", "HEAD", ...f.command).stdout, /准备改 1 处/);
  f.write("fresh.py", "answer = 4 - 1\n");
  const fresh = f.run("--base", "HEAD", ...f.command);
  assert.match(fresh.stdout, /准备改 2 处/);
  assert.match(fresh.stdout, /fresh.py:1:12/);
  assert.match(f.run("rules.py:1-1", ...f.command).stdout, /没有可改/);
  assert.equal(existsSync(join(f.cwd, ".codex-runs")), false);
});

test("目标仓库的 TS 解析 TSX、JS 和 TS，混合 Python，按 seed 重现；测试发现不影响退出码", t => {
  const f = fixture(t);
  const modules = dirname(dirname(createRequire(import.meta.url).resolve("typescript/package.json")));
  symlinkSync(modules, join(f.cwd, "node_modules"), "dir");
  f.write("view.tsx", "const view = x >= 2 && y ? <b>+</b> : null;\n");
  f.write("code.js", "if (x === y) x = 2 / 1;\nconst included = x in obj;\n");
  f.write("rules.ts", "const n: number = 1 - 2;\n");
  f.write("rules.py", "if '🐈' == x and y < 2:\n    z = 2 + 3\n");
  const files = ["view.tsx", "code.js", "rules.ts", "rules.py:1-1"];
  const result = f.run(...files, ...f.command);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /准备改 11 处/);
  assert.match(result.stdout, /"and" → "or"/);
  assert.match(result.stdout, /"&&" → "\|\|"/);
  assert.match(result.stdout, /"x === y" → "false"/);
  assert.match(result.stdout, /"==" → "!="/);
  assert.doesNotMatch(result.stdout, /"\+" →|"not in"/);
  const sample = () => f.run(...files, "--count", "3", "--seed", "103", ...f.command).stdout.split("测试没发现的改动：")[1].split("已删除临时工作区：")[0];
  const one = sample();
  assert.match(one, /^3 处/);
  assert.equal(sample(), one);
  f.write("rules.py", original);
  const caught = f.run("rules.py", "--", "python3", "-c", "import rules; assert rules.x == 3");
  assert.equal(caught.status, 0, caught.stderr);
  assert.match(caught.stdout, /没发现的改动：0 处/);
});

test("慢基线按三分钟预算缩减抽样，指定处数则不受默认上限影响", t => {
  const f = fixture(t);
  const source = "x = 2 + 1\n".repeat(24);
  f.write("rules.py", source);
  f.write("test.cjs", f.read("test.cjs") + `
if (fs.readFileSync('rules.py','utf8') === ${JSON.stringify(source)}) setTimeout(() => {}, 10000);`);
  const result = f.run("rules.py", ...f.command);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /原始测试耗时.*3 分钟/);
  const count = Number(result.stdout.match(/准备改 (\d+) 处/)?.[1]);
  const duration = Number(result.stdout.match(/原始测试耗时 ([\d.]+) 秒/)?.[1]);
  assert.ok(count <= 16 && (count + 1) * duration >= 160, result.stdout);
  assert.equal(readFileSync(f.seen, "utf8").trim().split("\n").length, count + 1);
  f.write("test.cjs", "");
  assert.match(f.run("rules.py", "--count", "22", ...f.command).stdout, /准备改 22 处/);
  assert.equal(f.read(), source);
});

function hang(ready: string) {
  return `const fs = require('fs');
if (fs.readFileSync('rules.py','utf8').includes('2 - 1')) {
  fs.writeFileSync(${JSON.stringify(ready)}, process.cwd());
  setTimeout(() => {}, 10000);
}`;
}

test("卡住算发现并回收副本", t => {
  const f = fixture(t);
  f.write("test.cjs", hang(f.seen));
  const result = f.run("rules.py", ...f.command);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /超时.*发现/);
  assert.match(result.stdout, /没发现的改动：0 处/);
  f.clean();
});

test("回收不碰有分支的目录，也不把无权探测的进程当成已退出", t => {
  const f = fixture(t);
  const branch = `${f.cwd}.worktrees/run-spec-branch`;
  const owned = `${f.cwd}.worktrees/run-spec-owned`;
  const exited = spawnSync(process.execPath, ["-e", ""]).pid;
  f.git("worktree", "add", "-q", "--lock", "--reason", `probe-tests:${exited}`, "-b", "keep", branch);
  f.git("worktree", "add", "-q", "--lock", "--reason", "probe-tests:1", "--detach", owned);
  const before = f.git("worktree", "list", "--porcelain");
  const result = f.run("rules.py", ...f.command);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(f.git("worktree", "list", "--porcelain"), before);
});

test("安装期间中断同时终止安装命令，不等它继续写文件", { skip: process.platform === "win32" }, async t => {
  const f = fixture(t);
  mkdirSync(join(f.cwd, "docs/agents"), { recursive: true });
  f.write("docs/agents/run-spec.json", JSON.stringify({ verificationCommand: ["true"], symlinkDirectories: [], acceptanceRoot: "out/qa", codexSandbox: "read-only",
    installCommand: [process.execPath, "-e", `const fs=require('fs');
fs.writeFileSync(process.argv[1], 'started');
setTimeout(() => fs.writeFileSync(process.argv[1], 'finished'), 2000);`, f.seen] }));
  const child = spawn(process.execPath, [...cli, "rules.py", ...f.command], { cwd: f.cwd });
  const exit = once(child, "exit");
  for (let i = 0; i < 250 && !existsSync(f.seen); i++) await delay(20);
  assert.ok(existsSync(f.seen));
  child.kill("SIGTERM");
  assert.notEqual((await exit)[0], 0);
  assert.equal(readFileSync(f.seen, "utf8"), "started");
  f.clean();
});

for (const signal of ["SIGINT", "SIGTERM", "SIGKILL"] as const) {
  test(`${signal}：改坏时原件不变，中断回收或重跑清理`, async t => {
    const f = fixture(t);
    f.write("test.cjs", hang(f.seen));
    const child = spawn(process.execPath, [...cli, "rules.py", ...f.command], { cwd: f.cwd });
    const exit = once(child, "exit");
    for (let i = 0; i < 250 && !existsSync(f.seen); i++) await delay(20);
    const copy = readFileSync(f.seen, "utf8");
    assert.equal(dirname(copy), `${f.cwd}.worktrees`);
    assert.equal(readFileSync(join(copy, "rules.py"), "utf8"), original.replace("+", "-"));
    assert.equal(f.read(), original);
    if (signal === "SIGKILL") {
      const concurrent = f.run("rules.py:1-1", "--", process.execPath, "-e", "");
      assert.equal(concurrent.status, 0, concurrent.stderr);
      assert.ok(existsSync(copy));
    }
    child.kill(signal);
    await exit;
    if (signal === "SIGKILL") {
      assert.ok(existsSync(copy));
      const again = f.run("rules.py:1-1", "--", "python3", "-c", "import rules; assert rules.x == 3");
      assert.equal(again.status, 0, again.stderr);
      assert.match(again.stdout, /已清理上次中断/);
    }
    f.clean();
    assert.equal(f.read(), original);
  });
}
