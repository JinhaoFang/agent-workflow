/** 本机进展页前台服务；只允许本机 Host。静态资源不触发采集，汇报按已发现的 ID 白名单提供，使用独立沙箱。 */
import { createServer } from "node:http";
import { realpathSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { entry, usageError, type Command } from "../shared.ts";
import { defaultPort } from "./start.ts";

export const progressCommand: Command = {
  positionals: 0,
  options: { port: { type: "string" } },
  help: `${entry} progress [--port <端口>]\n在前台启动本机进展页：http://127.0.0.1:${defaultPort}/，Ctrl+C 停止。每次打开现算，每分钟刷新。\n首次 dispatch 静默启动；CI、node:test 和预览不自动启动。RUN_SPEC_PROGRESS_PORT 可隔离本机实例（设 0 关闭自动启动）；手动 --port 0 自动分配临时端口。\n工单正文单独一行「路线：<段名>」；spec 正文「路线」一节按顺序每行一个段名。未归类的工单放公共部分，无路线一节时合为「全部工单」。\n试跑报告单独一行「走到：<段名>」，填真实数据已经走通的最后一段（含本段）。没有这行或名称对不上不算走通。\nGitHub 不可用时标明缓存时间；个人缓存不写进项目。只投影派发主会话待答的问题、选项或等人时的末段，不提供原记录下载。`,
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
    const assets = new Map(
      ["page.js", "page.css"].map((k) => [
        "/" + k,
        readFileSync(join(import.meta.dirname, k)),
      ]),
    );
    const reports = new Map<string, string>(),
      inflight = new Map<string | null, ReturnType<typeof dashboard>>();
    const server = createServer(async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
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
        const u = new URL(req.url || "/", `http://${host}`),
          asset = assets.get(u.pathname);
        if (asset) {
          res
            .writeHead(200, {
              "Content-Type": u.pathname.endsWith(".js")
                ? "text/javascript"
                : "text/css",
            })
            .end(asset);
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
        if (u.pathname !== "/") {
          res.writeHead(404).end();
          return;
        }
        const id = u.searchParams.get("project");
        if (!inflight.has(id))
          inflight.set(
            id,
            dashboard(id).finally(() => inflight.delete(id)),
          );
        const model = await inflight.get(id)!;
        const { reportPath, ...page } = model;
        if (reportPath) reports.set("/report/" + page.id, reportPath);
        res
          .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
          .end(
            `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>进展</title><link rel="stylesheet" href="/page.css"></head><body><main id="app"></main><aside class="drawer" id="dr" aria-label="工单经过"></aside><div id="tip" role="status"></div><script type="application/json" id="snapshot">${JSON.stringify(page).replaceAll("<", "\\u003c")}</script><script src="/page.js"></script></body></html>`,
          );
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
