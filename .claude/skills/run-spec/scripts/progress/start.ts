/** 派发只发起一次不等待的本机探测；已有监听就不启动。竞态由监听端口仲裁，子进程和所有失败均与派发的输出、状态隔离。 */
import { spawn } from "node:child_process";
import { connect } from "node:net";
import { join } from "node:path";

export const defaultPort = 47185;
export function autoProgress() {
  if (
    process.env.CI ||
    process.env.NODE_TEST_CONTEXT ||
    process.env.NODE_ENV === "test" ||
    process.env.VITEST ||
    process.env.JEST_WORKER_ID ||
    process.env.PYTEST_CURRENT_TEST ||
    process.env.RUN_SPEC_VERIFICATION_INVOCATION ||
    process.env.CODEX_DRY_RUN
  )
    return;
  try {
    const port = Number(process.env.RUN_SPEC_PROGRESS_PORT || defaultPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return;
    const probe = connect({ host: "127.0.0.1", port });
    probe.unref();
    probe.setTimeout(500, () => probe.destroy());
    probe.once("connect", () => probe.destroy());
    probe.once("error", (err: NodeJS.ErrnoException) => {
      if (err.code !== "ECONNREFUSED") return;
      try {
        const child = spawn(
          process.execPath,
          [
            join(import.meta.dirname, "../tickets.ts"),
            "progress",
            "--port",
            String(port),
          ],
          { detached: true, stdio: "ignore", windowsHide: true },
        );
        child.on("error", () => {});
        child.unref();
      } catch {}
    });
  } catch {}
}
