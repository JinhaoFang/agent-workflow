/** probe-tests 的选行和抽样。只用目标源码附近的 TypeScript 或当前 Python，候选替换逐个重解析。 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, realpathSync, lstatSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type ts from "typescript";
import { git, github, ticketIntegration } from "./shared.ts";

type Range = [number, number];
type Span = [number, number, string | null];
export type Change = {
  file: string; source: string; line: number; original: string;
  from: string; to: string; start: number; end: number;
};
const supported = /\.(?:py|[cm]?[jt]sx?)$/i;
const tests = /(?:^|\/)(?:__tests__|tests?|specs?)\/|(?:^|\/)(?:test_|conftest\.py$)|(?:^|[\/._-])(?:test|spec)s?\.[^.]+$/i;

function defaultBase(root: string) {
  const branch = git(root, ["branch", "--show-current"]);
  const main = git(root, ["worktree", "list", "--porcelain"]).split("\n\n")[0]
    .match(/^branch refs\/heads\/(.+)$/m)?.[1];
  const ticket = /^ticket\/(\d+)$/.exec(branch);
  let integration = main ?? "HEAD";
  if (ticket && !main?.startsWith("spec/")) {
    const specs = git(root, ["branch", "--format=%(refname:short)", "--list", "spec/*"]).split("\n").filter(Boolean);
    if (specs.length === 1) integration = specs[0];
    else if (specs.length > 1) integration = ticketIntegration(root, github(true).endpoint(Number(ticket[1]))).integration;
  }
  if (integration === branch && !branch.startsWith("spec/")) {
    const branches = git(root, ["branch", "--format=%(refname:short)", "--list", "main", "master"]).split("\n");
    integration = branches[0] || "HEAD";
  }
  return git(root, ["merge-base", integration, "HEAD"]);
}

export function targets(root: string, files: string[], base?: string) {
  const selected = new Map<string, Range[]>();
  function add(path: string, ranges: Range[]) {
    const file = relative(root, path);
    if (!supported.test(file) || isAbsolute(file) || file.startsWith(`..${sep}`) || realpathSync(path) !== path || !lstatSync(path).isFile())
      throw new Error(`只支持工作区内的普通源文件：${file}`);
    selected.set(file, [...selected.get(file) ?? [], ...ranges]);
  }
  if (files.length) {
    for (const arg of files) {
      const [, path, first, last] = /^(.+?)(?::(\d+)-(\d+))?$/.exec(arg) ?? [];
      if (!path || (first && (+first < 1 || +last < +first))) throw new Error(`源文件或行号范围有误：${arg}`);
      add(resolve(path), [[first ? +first : 1, last ? +last : Infinity]]);
    }
    return selected;
  }
  const ref = base ? git(root, ["rev-parse", "--verify", "--end-of-options", `${base}^{commit}`]) : defaultBase(root);
  const diff = ["--no-optional-locks", "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--diff-filter=AMT"];
  const list = (args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 32 << 20 }).split("\0").filter(Boolean);
  const changed = list([...diff, "--name-only", "-z", ref, "--"]);
  const untracked = new Set(list(["ls-files", "--others", "--exclude-standard", "-z"]));
  for (const file of [...changed, ...untracked]) {
    const path = join(root, file);
    if (!supported.test(file) || tests.test(file) || !lstatSync(path).isFile()) continue;
    if (untracked.has(file)) add(path, [[1, Infinity]]);
    else {
      const patch = git(root, [...diff, "-U0", ref, "--", `:(literal)${file}`]);
      const ranges: Range[] = [];
      for (const [, start, count = "1"] of patch.matchAll(/^@@ [^ ]+ \+(\d+)(?:,(\d+))? @@/gm))
        if (+count) ranges.push([+start, +start + +count - 1]);
      if (ranges.length) add(path, ranges);
    }
  }
  return selected;
}

function python(source: string) {
  const program = ["python3", "python"].find(name => spawnSync(name, ["-c", "import ast; assert hasattr(ast.Constant, 'end_lineno')"]).status === 0);
  if (!program) throw new Error("需要 Python 3.8 或更新版本来解析 .py 文件");
  const result = spawnSync(program, [join(import.meta.dirname, "probe-python.py")], { input: source, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`Python 解析失败：${result.stderr}`);
  return {
    spans: JSON.parse(result.stdout) as Span[],
    valid: (input: string) => spawnSync(program, ["-c", "import ast,sys; ast.parse(sys.stdin.buffer.read().decode('utf-8-sig'))"], { input }).status === 0,
  };
}

function javascript(path: string, source: string) {
  let api: typeof ts;
  try { api = createRequire(path)("typescript"); }
  catch { throw new Error(`无法从 ${path} 加载目标仓库的 typescript`); }
  const parse = (text: string) => api.createSourceFile(path, text, api.ScriptTarget.Latest) as ts.SourceFile & { parseDiagnostics: ts.Diagnostic[] };
  const tree = parse(source);
  if (tree.parseDiagnostics.length) throw new Error(`无法解析源文件：${path}`);
  const spans: Span[] = [];
  function visit(node: ts.Node) {
    if (api.isBinaryExpression(node)) spans.push([node.operatorToken.getStart(tree), node.operatorToken.end, null]);
    const condition = api.isIfStatement(node) || api.isWhileStatement(node) || api.isDoStatement(node) ? node.expression
      : api.isConditionalExpression(node) || api.isForStatement(node) ? node.condition : undefined;
    if (condition) spans.push([condition.getStart(tree), condition.end, "false"]);
    api.forEachChild(node, visit);
  }
  visit(tree);
  return { spans, valid: (text: string) => !parse(text).parseDiagnostics.length };
}

const replacements = new Map<string, string[]>([
  ["<", ["<=", ">="]], [">", [">=", "<="]], ["<=", ["<", ">"]], [">=", [">", "<"]],
  ...[["==", "!="], ["===", "!=="], ["is", "is not"], ["in", "not in"], ["and", "or"], ["&&", "||"], ["+", "-"], ["*", "/"]]
    .flatMap(([a, b]): [string, string[]][] => [[a, [b]], [b, [a]]]),
  ["//", ["*"]],
]);

export function sample(root: string, selected: ReturnType<typeof targets>, count: number, seed: number) {
  const pool: (Change & { valid: (text: string) => boolean })[] = [];
  const random = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * limit);
  };
  for (const [file, ranges] of selected) {
    const path = join(root, file);
    if (realpathSync(path) !== path) throw new Error(`副本中的源文件不能经过软链接：${file}`);
    const bytes = readFileSync(path);
    const source = bytes.toString();
    if (!bytes.equals(Buffer.from(source))) throw new Error(`不是 UTF-8 文件：${file}`);
    const bom = source.startsWith("\uFEFF") ? 1 : 0;
    const { spans, valid } = /\.py$/i.test(file) ? python(source) : javascript(path, source.slice(bom));
    const lines = source.split(/\r?\n/);
    let line = 1, cursor = 0;
    for (const [a, b, constant] of spans.sort(([x], [y]) => x - y)) {
      const start = a + bom, end = b + bom;
      const from = source.slice(start, end);
      while (cursor < start) if (source[cursor++] === "\n") line++;
      if (!ranges.some(([lo, hi]) => lo <= line && line + from.split("\n").length - 1 <= hi)) continue;
      const choices = constant ? [constant] : replacements.get(from);
      if (!choices) continue;
      const to = choices[random(choices.length)];
      if (from !== to) pool.push({ file, source, line, original: lines[line - 1], start, end, from, to, valid });
    }
  }
  const changes: Change[] = [];
  while (pool.length && changes.length < count) {
    const index = random(pool.length);
    const item = pool[index];
    pool[index] = pool[pool.length - 1];
    pool.pop();
    if (item.valid(mutated(item))) changes.push(item);
  }
  return changes;
}

export function mutated({ source, start, end, to }: Change) {
  return source.slice(0, start) + to + source.slice(end);
}
