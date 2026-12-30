/** 临时仓库驱动 probe-tests，检查抽样范围、测试命令、信号、互斥和跨进程恢复。 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, closeSync, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const cli = [join(import.meta.dirname, "tickets.ts"), "probe-tests"];
const original = "# 未提交 🐈\r\nx = 2 + 1\r\n";
function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "probe tests-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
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
  write("test.cjs", `const fs = require('fs');
if(process.argv[2] !== '--help' || process.argv[3] !== 'two words') process.exit(2);
fs.appendFileSync('seen', JSON.stringify(fs.readFileSync('rules.py','utf8'))+'\\n');`);
  return { cwd, git, write, read, run, command };
}

test("基线失败只跑一次，参数错误不启动，帮助交代就地修改风险", t => {
  const f = fixture(t);
  const help = f.run("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Python.*TypeScript.*JavaScript/);
  assert.match(help.stdout, /就地改文件.*其他测试或开发服务/);
  for (const args of [["rules.py"], ["rules.py:3-1", ...f.command], ["--seed", "1.5", ...f.command], ["--count", "0", ...f.command]])
    assert.equal(f.run(...args).status, 2);
  f.write("test.cjs", f.read("test.cjs") + "process.exit(1);");
  const result = f.run("rules.py", ...f.command);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /出错：原始测试未通过/);
  assert.equal(f.read("seen"), JSON.stringify(original) + "\n");
  assert.equal(f.read(), original);
});

test("分叉点含已提交和未提交改动，排除测试，逐处运行并恢复；--base 只选后续行", t => {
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
  const [first, ...changed] = f.read("seen").trim().split("\n").map(line => JSON.parse(line));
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
  const sample = () => f.run(...files, "--count", "3", "--seed", "103", ...f.command).stdout.split("测试没发现的改动：")[1];
  const one = sample();
  assert.match(one, /^3 处/);
  assert.equal(sample(), one);
  f.write("rules.py", original);
  const caught = f.run("rules.py", "--", "python3", "-c", "import rules; assert rules.x == 3");
  assert.equal(caught.status, 0, caught.stderr);
  assert.match(caught.stdout, /没发现的改动：0 处/);
});

for (const stage of ["before", "restore", "during", "vacant", "opened", "delayed", "installed"] as const) {
  test(`并发保存 ${stage}：停止且保留用户内容和抽样前原文`, t => {
    const f = fixture(t);
    const edit = original + "# editor save\n";
    f.write("editor", edit);
    f.write("save.cjs", `const fs = require('node:fs');
const stage = ${JSON.stringify(stage)};
const target = require('node:path').resolve('rules.py');
const save = () => fs.renameSync('editor', target);
const fd = stage === 'opened' ? fs.openSync(target, 'r+') : undefined;
const write = fs.writeFileSync, link = fs.linkSync;
let writes = 0;
fs.writeFileSync = (path, ...args) => {
  write(path, ...args);
  if (String(path).startsWith(target + '.probe-tests-')) {
    writes++;
    if (stage === 'before' && writes === 1 || stage === 'restore' && writes === 2) save();
  }
};
fs.linkSync = (from, to) => {
  if (stage === 'vacant' && to === target && fs.existsSync('editor')) save();
  link(from, to);
  if (to === target && stage === 'installed') save();
  if (to === target && stage === 'opened' && writes === 1) { write(fd, fs.readFileSync('editor')); fs.closeSync(fd); }
};
require('node:module').syncBuiltinESMExports();`);
    if (stage === "delayed") {
      f.write("test.cjs", f.read("test.cjs") + `
if (!fs.existsSync('old-handle')) fs.linkSync('rules.py','old-handle');
else fs.writeFileSync('old-handle',fs.readFileSync('editor'));`);
    }
    if (stage === "during") f.write("test.cjs", f.read("test.cjs") + `
if (fs.readFileSync('rules.py','utf8').includes('2 - 1')) fs.renameSync('editor','rules.py');`);
    const result = spawnSync(process.execPath, ["--require", "./save.cjs", ...cli, "rules.py", ...f.command], { cwd: f.cwd, encoding: "utf8", timeout: 30000 });
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stderr, /出错：.*rules\.py.*停止抽样.*probe-tests\.json.*source/);
    const backup = JSON.parse(f.read(".git/probe-tests.json"));
    assert.equal(backup.source, original);
    if (stage === "opened" || stage === "delayed") {
      const saved = join(backup.hold, "original");
      assert.ok(result.stderr.includes(saved));
      assert.equal(readFileSync(saved, "utf8"), edit);
      assert.equal(f.read(), original);
    } else assert.equal(f.read(), edit);
    if (stage === "restore") {
      const saved = join(backup.hold, "previous");
      const retry = () => {
        const result = f.run("rules.py:1-1", ...f.command);
        assert.equal(result.status, 2, result.stdout + result.stderr);
        assert.equal(readFileSync(saved, "utf8"), edit);
        return result.stderr;
      };
      assert.ok(retry().includes(saved));
      f.write("new", original.replace("+", "-"));
      renameSync(join(f.cwd, "new"), join(f.cwd, "rules.py"));
      assert.ok(retry().includes(saved));
      f.write("rules.py", original);
      renameSync(join(f.cwd, ".git/probe-tests.json"), join(f.cwd, "manual-backup"));
      const warning = retry();
      assert.match(warning, /缺少原文记录.*请核对移开的文件/);
      assert.ok(warning.includes(backup.hold));
    }
    assert.equal(f.read("seen").trim().split("\n").length, stage === "restore" || stage === "during" || stage === "delayed" ? 2 : 1);
  });
}

function holds(cwd: string) {
  const dir = join(cwd, ".git");
  return readdirSync(dir).filter(name => name.startsWith("probe-tests.json.hold-")).map(name => join(dir, name));
}

test("正常还原保留权限、原文字节和所有换下的文件，下次启动清理且不干扰后续编辑", t => {
  const f = fixture(t);
  const source = original + "y = 3 * 4\r\n";
  f.write("rules.py", source);
  const path = join(f.cwd, "rules.py");
  chmodSync(path, 0o751);
  const status = f.git("status", "--porcelain");
  const result = f.run("rules.py", "--", process.execPath, "-e", "");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(statSync(path).mode & 0o777, 0o751);
  assert.deepEqual(readFileSync(path), Buffer.from(source));
  assert.deepEqual(f.git("status", "--porcelain"), status);
  assert.equal(holds(f.cwd).length, 2);
  for (const hold of holds(f.cwd)) {
    assert.equal(readFileSync(join(hold, "original"), "utf8"), source);
    assert.notEqual(readFileSync(join(hold, "previous"), "utf8"), source);
  }
  f.write("rules.py", original);
  const next = f.run("rules.py:1-1", ...f.command);
  assert.equal(next.status, 0, next.stderr);
  assert.deepEqual(holds(f.cwd), []);
  assert.equal(f.read(), original);
});

for (const late of [false, true]) {
  test(`编辑器先打开抽样文件，${late ? "命令退出" : "还原"}后才写入，保留内容并指出位置`, async t => {
    const f = fixture(t);
    const edit = original + "# editor saved via fd\n";
    f.write("test.cjs", `const fs = require('node:fs');
if (fs.readFileSync('rules.py','utf8').includes('2 - 1')) {
  fs.writeFileSync('ready', '');
  const timer = setInterval(() => { if (fs.existsSync('resume')) clearInterval(timer); }, 10);
}`);
    f.write("wait.cjs", `const fs = require('node:fs'), link = fs.linkSync;
fs.linkSync = (from, to) => {
  link(from, to);
  if (to === require('node:path').resolve('rules.py') && fs.existsSync('resume')) {
    fs.writeFileSync('restored', '');
    while (!fs.existsSync('saved')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
};
require('node:module').syncBuiltinESMExports();`);
    const child = spawn(process.execPath, [...(late ? [] : ["--require", "./wait.cjs"]), ...cli, "rules.py", ...f.command], { cwd: f.cwd, timeout: 10000, killSignal: "SIGKILL" });
    const exit = once(child, "exit");
    let stderr = "";
    child.stderr.on("data", chunk => stderr += chunk);
    async function wait(file: string) {
      for (let i = 0; i < 250 && !existsSync(join(f.cwd, file)); i++) await delay(20);
      assert.ok(existsSync(join(f.cwd, file)), file + stderr);
    }
    await wait("ready");
    const fd = openSync(join(f.cwd, "rules.py"), "r+");
    try {
      f.write("resume", "");
      if (late) assert.equal((await exit)[0], 0, stderr);
      else await wait("restored");
      assert.equal(f.read(), original);
      writeFileSync(fd, edit);
    } finally { closeSync(fd); f.write("saved", ""); }
    const [hold] = holds(f.cwd);
    const saved = join(hold, "previous");
    const record = join(hold, "record.json");
    if (!late) {
      assert.equal((await exit)[0], 2, stderr);
      assert.ok(stderr.includes(saved) && stderr.includes(record) && stderr.includes("rules.py"), stderr);
    }
    const next = f.run("rules.py:1-1", ...f.command);
    assert.equal(next.status, 2, next.stderr);
    assert.ok(next.stderr.includes(saved) && next.stderr.includes(record) && next.stderr.includes("rules.py"), next.stderr);
    assert.equal(JSON.parse(readFileSync(record, "utf8")).source, original);
    assert.equal(readFileSync(saved, "utf8"), edit);
    assert.equal(f.read(), original);
  });
}

const hang = `const fs = require('fs');
if (fs.readFileSync('rules.py','utf8').includes('2 - 1')) {
  fs.writeFileSync('ready', String(process.pid));
  setTimeout(() => {}, 10000);
}`;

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
  assert.equal(f.read("seen").trim().split("\n").length, count + 1);
  f.write("test.cjs", "");
  assert.match(f.run("rules.py", "--count", "22", ...f.command).stdout, /准备改 22 处/);
  assert.equal(f.read(), source);
});

test("卡住算发现并还原", t => {
  const f = fixture(t);
  f.write("test.cjs", hang);
  const result = f.run("rules.py", ...f.command);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /超时.*发现/);
  assert.match(result.stdout, /没发现的改动：0 处/);
  assert.equal(f.read(), original);
});

for (const signal of ["SIGINT", "SIGTERM", "SIGKILL"] as const) {
  test(`${signal}：运行时互斥，中断还原或重跑先恢复`, async t => {
    const f = fixture(t);
    f.write("test.cjs", hang);
    const args = ["rules.py", ...f.command];
    const child = spawn(process.execPath, [...cli, ...args], { cwd: f.cwd });
    const exit = once(child, "exit");
    let output = "";
    child.stdout.on("data", chunk => output += chunk);
    for (let i = 0; i < 250 && !existsSync(join(f.cwd, "ready")); i++) await delay(20);
    assert.match(output, /手动还原/);
    assert.equal(f.read(), original.replace("+", "-"));
    const other = f.run(...args);
    assert.equal(other.status, 1);
    assert.match(other.stderr, /已经有 probe-tests/);
    child.kill(signal);
    await exit;
    if (signal === "SIGKILL") {
      process.kill(Number(f.read("ready")), "SIGKILL");
      assert.notEqual(f.read(), original);
      const again = f.run("rules.py:1-1", "--", "python3", "-c", "import rules; assert rules.x == 3");
      assert.equal(again.status, 0, again.stderr);
      assert.match(again.stdout, /上次运行中断，已还原/);
    }
    assert.equal(f.read(), original);
  });
}
