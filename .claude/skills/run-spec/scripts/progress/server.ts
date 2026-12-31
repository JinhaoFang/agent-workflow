/** 常驻进程只保留监听、各项目上次的页面快照和汇报白名单。页面与采集器按请求从安装目录加载；
 * 临时工作区移除后优先用主仓，安装也消失时暂用内存副本，下次派发让出端口。
 */
import { createServer } from "node:http";
import { existsSync, realpathSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { Worker } from "node:worker_threads";
import { join } from "node:path";
import { entry, usageError, type Command } from "../shared.ts";
import { defaultPort } from "./start.ts";
import { projectRoot, verificationRunning } from "./sources.ts";
import type { dashboard } from "./model.ts";

type Model = Awaited<ReturnType<typeof dashboard>>;
const source = () =>
  [
    import.meta.dirname,
    import.meta.dirname.replace(/\.worktrees[/\\][^/\\]+(?=[/\\]\.(?:claude|agents)[/\\])/, ""),
  ].find((dir) => existsSync(join(dir, "collect.ts")));

function collect(id: string | null, fallback: typeof dashboard): Promise<Model> {
  const dir = source();
  if (!dir) return fallback(id);
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(dir, "collect.ts"), { workerData: id });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", () => reject(new Error("采集已退出")));
  });
}

export const progressCommand: Command = {
  positionals: 0,
  options: { port: { type: "string" } },
  help: `${entry} progress [--port <端口>]\n在前台启动本机进展页：http://127.0.0.1:${defaultPort}/，Ctrl+C 停止。先显示上次结果和时间，打开后现算；前台每分钟刷新，切回时立即刷新，每 3 秒在本机检查验证状态。\n首次 dispatch 静默启动；CI、node:test 和预览不自动启动。RUN_SPEC_PROGRESS_PORT 可隔离本机实例（设 0 关闭自动启动）；手动 --port 0 自动分配临时端口。\n工单正文单独一行「路线：<段名>」；spec 正文「路线」一节按顺序每行一个段名。未归类的工单放公共部分，无路线一节时合为「全部工单」。\n试跑报告单独一行「走到：<段名>」，填真实数据已经走通的最后一段（含本段）。没有这行或名称对不上不算走通。\nGitHub 不可用时标明缓存时间；个人缓存不写进项目。只显示主会话提问工具的问题和选项，不显示普通回复正文，不提供原记录下载。`,
  execute: async (values) => {
    const raw = String(
      values.port ?? process.env.RUN_SPEC_PROGRESS_PORT ?? defaultPort,
    );
    if (values["dry-run"] || !/^\d+$/.test(raw) || Number(raw) > 65535)
      throw usageError(
        "progress 仅接受 --port 0～65535。",
        progressCommand.help,
      );
    const { dashboard } = await import("./model.ts");
    if (existsSync(homedir())) process.chdir(homedir());
    const assets = new Map(
      ["page.js", "page.css", "page.html"].map((name) => [
        name,
        readFileSync(join(import.meta.dirname, name), "utf8"),
      ]),
    );
    const asset = (name: string) => {
      const dir = source();
      return dir ? readFileSync(join(dir, name), "utf8") : assets.get(name)!;
    };
    const reports = new Map<string, string>(),
      roots = new Map<string, string>(),
      snapshots = new Map<string | null, Omit<Model, "reportPath"> & { sampled: number }>(),
      inflight = new Map<string | null, Promise<Model>>();
    const server = createServer(async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      );
      const port = req.socket.localPort,
        host = req.headers.host;
      if (
        ![`127.0.0.1:${port}`, `localhost:${port}`].includes(host || "") ||
        (req.headers["sec-fetch-site"] === "cross-site" &&
          req.headers["sec-fetch-mode"] !== "navigate")
      ) {
        res.writeHead(403).end();
        return;
      }
      if (req.method !== "GET") {
        res.writeHead(405).end();
        return;
      }
      try {
        const u = new URL(req.url || "/", `http://${host}`);
        if (u.pathname === "/probe" && req.headers["x-run-spec"] === "dispatch") {
          const replace = !source();
          if (replace) server.close();
          res.writeHead(204, { "X-Run-Spec": replace ? "restart" : "ready", Connection: "close" }).end();
          return;
        }
        if (u.pathname === "/page.js" || u.pathname === "/page.css") {
          const content = asset(u.pathname.slice(1));
          res.writeHead(200, {
            "Content-Type": u.pathname.endsWith(".js") ? "text/javascript" : "text/css",
          }).end(content);
          return;
        }
        const report = reports.get(u.pathname);
        if (report && realpathSync(report) === report) {
          const html = readFileSync(report);
          res
            .writeHead(200, {
              "Content-Type": "text/html; charset=utf-8",
              "Content-Security-Policy":
                "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'",
            })
            .end(html);
          return;
        }
        if (u.pathname === "/verifying") {
          const id = u.searchParams.get("project");
          const root = id && snapshots.has(id) && (roots.get(id) ?? projectRoot(id));
          if (!root) {
            res.writeHead(404).end();
            return;
          }
          roots.set(id, root);
          res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(verificationRunning(root)));
          return;
        }
        if (u.pathname !== "/" && u.pathname !== "/snapshot") {
          res.writeHead(404).end();
          return;
        }
        const id = u.searchParams.get("project");
        if (u.pathname === "/snapshot") {
          if (!inflight.has(id))
            inflight.set(id, collect(id, dashboard).finally(() => inflight.delete(id)));
          const { reportPath, ...data } = await inflight.get(id)!;
          const page = { ...data, sampled: Date.now() / 1000 };
          if (reportPath) reports.set("/report/" + page.id, reportPath);
          if (page.id) snapshots.set(page.id, page);
          if (!id || (page.id && snapshots.get(null)?.id === page.id))
            snapshots.set(null, page);
          res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(page));
          return;
        }
        const page = snapshots.get(id) ?? null;
        const html = asset("page.html").replace("SNAPSHOT", () =>
          JSON.stringify(page).replaceAll("<", "\\u003c"),
        );
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);
      } catch {
        if (!res.headersSent)
          res.writeHead(503, {
            "Content-Type": "text/plain; charset=utf-8",
            Refresh: "60",
          });
        res.end("进展数据暂不可用，稍后刷新。");
      }
    });
    await new Promise<void>((ok, fail) => {
      server.once("error", fail);
      server.listen(Number(raw), "127.0.0.1", () => {
        const addr = server.address();
        console.log(
          `进展页：http://127.0.0.1:${addr && typeof addr === "object" ? addr.port : raw}/`,
        );
        ok();
      });
    });
  },
};
