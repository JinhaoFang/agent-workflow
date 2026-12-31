/**
 * agy 启动桥：在派发进程组内先探测技能，再在同一隔离目录按原参数及标准流运行 CLI。
 * 参数为 <隔离目录> <可执行文件> [CLI 参数…]；目录由创建它的派发进程回收，强制结束启动桥也能清理。
 * 用法 --help 退出 0，启动或参数错误退出 2，正常保留子进程退出码。
 */
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { blockedSkills } from "./agy.ts";

const probeSkills = (directory: string, executable: string, args: string[]) => {
  const { prefix, expected }: { prefix: number; expected: string[] } = JSON.parse(readFileSync(join(directory, "probe.json"), "utf8"));
  const probe = spawnSync(executable, [...args.slice(0, prefix), "--output-format", "json", "-p", "/skills"], { cwd: directory, encoding: "utf8", shell: false, windowsHide: true, timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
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
  if (!Array.isArray(visible) || visible.some(skill => typeof skill?.name !== "string" || blockedSkills.includes(skill.name)) || expected.some(name => !visible.some(skill => skill.name === name))) throw new Error("agy 未返回保留其余技能且屏蔽 run-spec、setup-run-spec 的有效技能清单，拒绝派发");
  const names = visible.map(skill => skill.name);
  writeFileSync(join(directory, "visible-skills.json"), JSON.stringify(names));
  return names;
};

const [directory, executable, ...args] = process.argv.slice(2);
if (directory === "--help") console.log("用法：agy-launch.ts <隔离目录> <可执行文件> [参数…]\n内部启动桥，在派发进程组内检查技能并运行 agy。隔离目录由派发进程回收。");
else if (!directory || !executable) { console.error("出错：缺少 agy 隔离目录或可执行文件。"); process.exitCode = 2; }
else if (!basename(directory).startsWith("agy-isolation-") || basename(dirname(directory)) !== ".codex-runs" || resolve(directory, "../..") !== process.cwd()) {
  console.error("出错：agy 隔离目录必须是当前检出 .codex-runs 下的本次 agy-isolation-* 目录。"); process.exitCode = 2;
} else {
  try {
    const skills = probeSkills(directory, executable, args);
    console.log(JSON.stringify({ event: "dispatch", argv: [executable, ...args], cwd: directory, skills }));
    const child = spawn(executable, args, { cwd: directory, stdio: "inherit", shell: false, windowsHide: true });
    for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => child.kill(signal));
    child.on("error", error => { console.error(`出错：启动 agy 失败：${error.message}`); process.exitCode = 2; });
    child.on("close", code => { process.exitCode ??= code ?? 1; });
  } catch (error) {
    console.log(JSON.stringify({ event: "error", error: `启动 Antigravity CLI 失败：${(error as Error).message}` }));
    process.exitCode = 2;
  }
}
