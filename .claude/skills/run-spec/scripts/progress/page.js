/** 进展页的浏览器入口：按冻结原型呈现服务给出的本次快照，交互只切视图、打开本地详情或跳转，不回写工作流。 */
let s = JSON.parse(document.querySelector("#snapshot").textContent);
const $ = (q) => document.querySelector(q),
  app = $("#app"),
  drawer = $("#dr");
const query = new URLSearchParams(location.search);
let v = query.get("v") === "B" ? "B" : "C",
  span =
    query.has("h") && ["0", "6", "12", "24"].includes(query.get("h"))
      ? Number(query.get("h"))
      : 12;
const e = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const dt = (t) => new Date(t * 1000),
  hm = (t) =>
    dt(t).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }),
  day = (t) => `${dt(t).getMonth() + 1} 月 ${dt(t).getDate()} 日`;
const du = (t) => {
  const m = Math.max(0, Math.round(t / 60)),
    h = Math.floor(m / 60);
  return h < 1
    ? `${m} 分钟`
    : h < 24
      ? `${h} 小时${m % 60 ? " " + (m % 60) + " 分" : ""}`
      : `${Math.floor(h / 24)} 天${h % 24 ? " " + (h % 24) + " 小时" : ""}`;
};
const project = (id) =>
  "?" + new URLSearchParams({ project: id, v, h: String(span) });
const quiet = (n) => (s.silent[n] ? s.t - s.silent[n] : 0);
const stopped = () => s.stopped && !s.end && !s.closed && !s.miss
  ? `从 ${day(s.since)} ${hm(s.since)} 开始，到会话里看`
  : "";
function title() {
  if (s.key === "unavailable") return "暂时取不到工单状态";
  if (s.key === "empty")
    return s.missing.length ? "暂时取不到项目状态" : "现在没有在做的 spec";
  if (s.miss)
    return s.t - s.asOf >= 60
      ? `${du(s.t - s.asOf)}没有更新`
      : "工单状态暂未更新";
  if (s.questions.length) return `有 ${s.questions.length} 件事等你决定`;
  if (s.rev || s.walk?.on)
    return `${!s.run.length && s.done > 0 ? "这一批做完了，" : ""}正在${[s.walk?.on && "试跑", s.rev && "审查"].filter(Boolean).join("和")}`;
  if (s.verifying) return "正在验证";
  if (s.closed) return "全部做完";
  if (s.end?.stale) return "工单都关了，暂时查不到 PR 状态";
  if (s.end) return s.end.pr ? "全部做完，等你合并" : "工单都关了，还没开 PR";
  if (stopped()) return "主会话停下来了，可能在等你";
  if (!s.start) return `拆好了 ${s.total} 张工单，还没开始派发`;
  const stuck = s.run.filter((r) => quiet(r.n));
  if (stuck.length) return `${stuck.length} 个派发卡住了，其余照常`;
  if (s.dispatching) return s.run.length ? `${s.run.length} 个派发在跑` : "派发任务正在执行";
  if (s.off) return `会话 ${du(s.t - s.off)}没有动静`;
  return "正常推进，没有等你的事";
}
function doing() {
  const items = s.stages.flatMap((g) => g.items).concat(s.base),
    inferred = items.filter((i) => i.inferred).length,
    waiting = items.filter((i) => i.pending === "accept").length,
    interrupted = items.filter((i) => i.pending === "resume").length;
  return [
    s.run.length + inferred ? `${s.run.length + inferred} 张在做` : "",
    inferred ? `${inferred} 张按集成分支提交推断` : "",
    waiting ? `${waiting} 张等验收` : "",
    interrupted ? `${interrupted} 张中断，要接着做` : "",
    s.walk?.on ? "正在试跑" : "",
    s.rev ? `${s.rev} 份审查在跑` : "",
    s.ver.length ? `${s.ver.length} 张正在合并` : "",
  ]
    .filter(Boolean)
    .join("，");
}
function sub() {
  return (
    [
      stopped(),
      s.miss
        ? `下面是 ${hm(s.asOf)} 的情况。工单状态是 ${day(s.miss)} ${hm(s.miss)} 的，之后没有取到`
        : "",
      s.start
        ? `${s.total} 张工单做完 ${s.done} 张` + (doing() ? "，" + doing() : "")
        : `${s.next.filter((x) => x.w === "可以开工").length} 张现在就能开工，其余等前面的工单`,
      s.start
        ? s.end
          ? `用了 ${du(s.end.since - s.start)}`
          : `开工 ${du(s.t - s.start)}`
        : "",
    ]
      .filter(Boolean)
      .join("。") + "。"
  );
}
const options = (attr, choices, value) =>
  `<div class="seg">${choices.map(([k, t]) => `<button data-${attr}="${k}" class="${value === k ? "on" : ""}">${t}</button>`).join("")}</div>`;
function header() {
  return `<header class="hd">${s.tabs.length ? s.tabs.map((t) => `<a class="sp ${t.id === s.id ? "on" : ""}" ${t.id === s.id ? 'aria-current="page"' : ""} href="${e(project(t.id))}">${e(t.title)}${t.ask && t.id !== s.id ? "<em>等你决定</em>" : ""}</a>`).join("") : '<a href="/" class="sp on">进展</a>'}${
    s.key === "spec"
      ? options(
          "v",
          [
            ["C", "路线"],
            ["B", "时间轴"],
          ],
          v,
        )
      : ""
  }<span class="m n" id="sampled">${day(s.sampled)} ${hm(s.sampled)} 更新</span></header>`;
}
function empty() {
  return `<div class="c" style="max-width:760px"><h1>${title()}</h1><p class="sub">${s.key === "unavailable" || s.missing.length ? "未取到 GitHub 数据；将在下次刷新时重试。" : "新的 spec 拆好工单以后，这里会自己出现。"}</p>${s.past?.length ? `<div style="margin-top:44px"><h2 class="past-title">最近做完的</h2>${s.past.map((p) => `<a class="past" href="${e(project(p.id))}"><span>${e(p.t)}</span><span class="m n">${day(p.x)}，${p.n} 张工单，${p.d} 天</span></a>`).join("")}</div>` : ""}</div>`;
}
const opts = (q) =>
  q.opts
    .map(
      (o) =>
        `<div class="opt"><b>${e(o[0])}</b><span>${e(o[1])}${o[2] ? "<em>推荐</em>" : ""}</span></div>`,
    )
    .join("");
const asks = () =>
  s.questions
    .map(
      (q) =>
        `<div class="askc"><div><h3>${e(q.q)}</h3><p class="m n" style="margin-top:8px;font-size:14px">已经等了 ${du(s.t - s.since)}。到会话里回答。</p></div><div>${opts(q)}</div></div>`,
    )
    .join("");
const walk = () => {
  const w = s.walk;
  if (!w)
    return s.trials
      ? `<b>试跑过 ${s.trials} 次</b>，报告里没写走到哪一段，先不算走通。`
      : s.start
        ? "<b>没有找到试跑记录。</b>"
        : "第一批合并后，会先用真实数据走一遍。";
  if (w.on) return `<b>正在用真实数据走</b>，${hm(w.t)} 开始。`;
  return `<b>${day(w.t)} ${hm(w.t)}，${w.n === s.stages.length ? "用真实数据从头走到了尾。" : `用真实数据走到「${e(s.stages[w.n - 1].name)}」。`}</b>${e(w.note)}`;
};
const status = (i) => (i.s === "run" && quiet(i.n) ? "stuck" : i.s);
function cell(i) {
  const cls = status(i),
    tip = e(
      i.t +
        "：" +
        { run: "在做", wait: "没开始", stuck: "卡住", done: "做完",
          accept: "做完了，等验收", resume: "中断，要接着做" }[i.pending || cls] +
        (i.inferred ? "（按集成分支提交推断）" : ""),
    );
  return `<button class="tk ${cls}" data-t="${i.n}" data-tip="${tip}" aria-label="${tip}"></button>`;
}
function jobs(items) {
  return s.run
    .filter((r) => items.some((i) => r.n === i.n))
    .map(
      (r) =>
        `<button class="job ${quiet(r.n) ? "bad" : ""}" data-t="${r.n}">${e(r.t)}<div class="d n">${quiet(r.n) ? du(quiet(r.n)) + "没有新动静" : "已做 " + du(s.t - r.s)}，${e(r.a)}${r.attempt > 1 ? "，第 " + r.attempt + " 次派发" : ""}</div></button>`,
    )
    .join("");
}
function stage(g, j) {
  const n = g.items.filter((i) => i.s === "done").length,
    pct = g.items.length ? (100 * n) / g.items.length : 0,
    on = s.walk && j < s.walk.n,
    stop = s.walk && j === s.walk.n;
  return `<div class="st ${on ? "walked" : ""} ${stop && !s.walk.on ? "halt" : ""}">${stop ? `<span class="hl ${s.walk.on ? "now" : ""}">${s.walk.on ? "试跑正走到这里" : "上次试跑停在这里"}</span>` : ""}<div class="line" style="--h:${pct}%"><i style="width:${pct}%"></i></div><i class="kn" data-tip="${on ? "真实数据走通过" : "未找到走通记录"}">${on ? "✓" : ""}</i><h2>${e(g.name)}</h2><div class="cnt n">${n} / ${g.items.length} 张</div><div class="ticks">${g.items.map(cell).join("")}</div>${jobs(g.items)}</div>`;
}
const legend = `<div class="lg" aria-label="图例"><span>每个方块是一张工单</span>${[
  ["", "没开始"],
  ["run", "在做"],
  ["stuck", "卡住"],
  ["done", "做完"],
  ["ok2", "真实数据走通"],
]
  .map(([cls, t]) => `<span><i class="tk ${cls}"></i>${t}</span>`)
  .join("")}</div>`;
function recent() {
  const seen = new Set();
  return s.ev
    .filter((x) => {
      if (x.n && seen.has(x.n)) return false;
      seen.add(x.n);
      return true;
    })
    .slice(0, 7)
    .map((x) => {
      const tag = x.n ? "button" : "div";
      return `<${tag} class="log" style="width:100%" ${x.n ? `data-t="${x.n}"` : ""}><span class="m n">${hm(x.t)}</span><i class="dot ${x.k}"></i><span>${x.name ? e(x.name) + `<span class="k">${e(x.w)}</span>` : e(x.w)}</span></${tag}>`;
    })
    .join("");
}
function route() {
  const first = !s.start
    ? s.next.filter((x) => x.w === "可以开工").slice(0, 7)
    : [];
  return `<div class="c"><h1>${title()}</h1><p class="sub n">${sub()}</p>${asks()}${s.end ? `<div>${s.end.pr ? `<a class="go" href="${e(s.end.pr)}" target="_blank" rel="noreferrer">看 PR</a>` : ""}${s.end.report ? `<a class="go" href="/report/${s.id}" target="_blank" rel="noreferrer">看汇报</a>` : ""}${s.end.left ? `<button class="go" data-left>没修的 ${s.end.left.length} 条</button>` : ""}</div>` : ""}<div class="path" style="--stages:${s.stages.length}">${s.stages.map(stage).join("")}</div><div class="key"><p class="walk n">${walk()}</p>${legend}</div><div class="two"><div>${first.length ? `<h2>先做这些</h2>${first.map((x) => `<button class="job" data-t="${x.n}">${e(x.t)}</button>`).join("")}` : `<h2>${s.off ? "断开之前" : "刚刚"}</h2>${recent()}`}</div><div><h2>谁在做</h2><div class="seats">${s.seats.map((x) => `<div class="${x[4] ? "busy" : ""}"><b>${e(x[0])}</b><span>${e(x[1])}<em>${e(x[2])}${x[3] ? " · " + e(x[3]) : ""}</em></span><span class="n">${e(x[4])}</span></div>`).join("")}</div>${s.base.length ? `<h2 style="margin-top:34px">公共部分 <span class="n">${s.base.filter((i) => i.s === "done").length} / ${s.base.length} 张</span></h2><div class="ticks">${s.base.map(cell).join("")}</div>${jobs(s.base)}` : ""}${
    s.rev_log.length
      ? `<h2 style="margin-top:34px">方向改过的地方</h2>${s.rev_log
          .slice(0, 3)
          .map((x) => {
            const parts = /^(.*?)[：:]\s*(.+)$/.exec(
              x.replace(/^\d{4}-\d\d-\d\d[：:]\s*/, ""),
            );
            return parts
              ? `<div class="turn"><b style="font-weight:560">${e(parts[1])}</b><p>${e(parts[2])}</p></div>`
              : `<div class="turn"><p>${e(x)}</p></div>`;
          })
          .join("")}`
      : ""
  }</div></div></div>`;
}
function timeline() {
  if (!s.start)
    return `<div class="c"><h1>${title()}</h1><p class="sub">开工以后，这里按时间画出每张工单的开发、检查和审查。</p></div>`;
  const T = s.end ? s.end.since : s.t,
    W = Math.max(innerWidth, 760),
    L = innerWidth < 760 ? 168 : 290,
    hrs = span || Math.max(1, Math.ceil((T - s.start) / 3600)),
    from = T - hrs * 3600,
    px = Math.max((W - L - 60) / hrs, span ? 0 : 14),
    x = (t) => L + ((t - from) / 3600) * px;
  const bar = (g, n) => {
    const a = Math.max(g.s, from),
      q = g.k === "d" && g.r && quiet(n),
      z = q ? Math.max(a, s.silent[n]) : g.e;
    if (g.k === "d" && g.label)
      return `<i class="sg d" style="left:${x(a)}px;width:3px" data-tip="${hm(g.s)} ${e(g.label)}"></i>`;
    return `<i class="sg ${g.k} ${g.ok ? "" : "bad"} ${g.r ? "live" : ""}" style="left:${x(a)}px;width:${Math.max(3, ((z - a) * px) / 3600)}px" data-tip="${e(g.label || { d: "开发", v: "合并前检查", r: "审查" }[g.k])} ${du(g.e - g.s)}，${hm(g.s)} 开始${g.ok ? "" : "，没通过"}"></i>${q ? `<i class="sg quiet" style="left:${x(z)}px;width:${Math.max(0, ((g.e - z) * px) / 3600)}px" data-tip="${du(q)}没有新动静"></i>` : ""}`;
  };
  const step =
      hrs <= 12 ? 1 : hrs <= 26 ? 3 : Math.max(12, Math.ceil(hrs / 150)),
    ticks = [];
  for (
    let t = Math.ceil(from / (step * 3600)) * step * 3600;
    t <= T;
    t += step * 3600
  )
    ticks.push(t);
  const lanes = s.lanes
    .filter((l) => l.g.some((g) => g.e > from) || l.x > from || span === 0)
    .sort(
      (a, b) =>
        Number(b.g.some((g) => g.r)) - Number(a.g.some((g) => g.r)) ||
        Math.max(b.x, ...b.g.map((g) => g.e)) -
          Math.max(a.x, ...a.g.map((g) => g.e)),
    );
  const rl = s.reviews.filter((g) => g.e > from),
    off = s.off || (s.miss ? s.asOf : 0);
  return `<div class="b"><header><h1>${title()}</h1><span class="m n">${stopped() ? stopped() + "。" : ""}${s.done} / ${s.total} 张${doing() ? "，" + doing() : ""}</span>${s.questions.length ? `<button class="pill" data-ask>${e(s.questions[0].q)}</button>` : ""}<span class="legend">${[
    ["work", "开发"],
    ["check", "合并前检查"],
    ["review", "审查"],
  ]
    .map(([c, t]) => `<span><i style="background:var(--${c})"></i>${t}</span>`)
    .join(
      "",
    )}<span><i style="border:2px solid var(--muted)"></i>没成</span></span>${options(
    "h",
    [
      [6, "6 小时"],
      [12, "12 小时"],
      [24, "一天"],
      [0, "全程"],
    ],
    span,
  )}</header><div class="grid" id="grid"><div class="gridin" style="width:${x(T) + 60}px"><div class="axis"><div class="corner"></div>${ticks.map((t) => `<span class="n" style="left:${x(t)}px">${step >= 12 ? dt(t).getDate() + " 日 " : ""}${hm(t)}</span>`).join("")}</div>${ticks.map((t) => `<i class="gl" style="left:${x(t)}px"></i>`).join("")}<i class="nowl" style="left:${x(T)}px"></i>${off && off < T ? `<div class="offb" style="left:${x(Math.max(from, off))}px;width:${((T - Math.max(from, off)) * px) / 3600}px">${T - off > 5400 ? (s.off ? "断开 " : "没有更新 ") + du(T - off) : ""}</div>` : ""}${rl.length ? `<div class="lane"><div class="lab"><b>审查</b></div>${rl.map((g) => bar(g, 0)).join("")}</div>` : ""}${lanes
    .map(
      (l) =>
        `<button class="lane ${l.x ? "off" : ""}" data-t="${l.n}"><div class="lab"><b>${e(l.t)}</b></div>${l.g.length ? `<i class="lk" style="left:${x(Math.max(from, l.g[0].s))}px;width:${Math.max(0, (((l.x || T) - Math.max(from, l.g[0].s)) * px) / 3600)}px"></i>` : ""}${l.g
          .filter((g) => g.e > from)
          .map((g) => bar(g, l.n))
          .join(
            "",
          )}${l.x > from ? `<span class="ok" style="left:${x(l.x)}px">✓</span>` : ""}</button>`,
    )
    .join("")}</div></div></div>`;
}
function acceptance(text) {
  const blocks = [];
  let list = "";
  const switchList = (tag) => {
    if (list === tag) return;
    if (list) blocks.push(`</${list}>`);
    if (tag) blocks.push(`<${tag}>`);
    list = tag;
  };
  for (const row of text.split(/\r?\n/)) {
    const line = row.trim();
    if (!line) continue;
    const marker = /^(#{1,6}|[-*+]|\d+[.)、])\s+/.exec(line)?.[1] || "",
      tag = marker.startsWith("#") ? "h4" : marker ? "li" : "p";
    switchList(tag === "li" ? (/^\d/.test(marker) ? "ol" : "ul") : "");
    const body = line.slice(marker.length).trim()
      .replace(/^(?:-\s+)+/, "")
      .replace(/^([^：]{1,32}：)-\s+/, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    const inline = e(body).replace(/`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|\*([^*]+)\*/g,
      (_, code, bold, strong, italic) => {
        if (code) return `<code>${code}</code>`;
        if (italic) return `<em>${italic}</em>`;
        return `<strong>${bold || strong}</strong>`;
      });
    blocks.push(`<${tag}>${inline}</${tag}>`);
  }
  switchList("");
  return blocks.join("");
}
function detail(n) {
  const l = s.lanes.find((i) => i.n === n),
    ev = [];
  let attempt = 0;
  for (const g of l.g) {
    if (g.k === "d" && g.label) {
      ev.push([g.s, g.label, ""]);
      continue;
    }
    ev.push([
      g.s,
      g.k === "d" ? `第 ${++attempt} 次派给 ${g.a}` : "开始合并前检查",
      "",
    ]);
    if (!g.r)
      ev.push([
        g.e,
        g.k === "d"
          ? (g.ok ? "做完，用了 " : "中断，做了 ") + du(g.e - g.s)
          : g.ok
            ? "检查通过"
            : "检查没通过" + (g.fail?.length ? "：" + g.fail.join("、") : ""),
        g.ok ? "done" : "fail",
      ]);
  }
  if (l.x) ev.push([l.x, "已关闭", "merge"]);
  if (quiet(n)) ev.push([s.silent[n], "从这时起没有新动静", "fail"]);
  ev.sort((a, b) => b[0] - a[0]);
  return `<span class="m n">工单 ${n}</span><h3>${e(l.t)}</h3>${l.block.length ? `<p>等前面的工单：${l.block.map((b) => "#" + Number(b)).join("、")}</p>` : ""}${ev.length ? ev.map((x) => `<div class="log" style="grid-template-columns:96px 16px 1fr"><span class="m n">${dt(x[0]).getDate()} 日 ${hm(x[0])}</span><i class="dot ${x[2]}"></i><span>${e(x[1])}</span></div>`).join("") : '<p class="m">还没开工</p>'}${l.accept ? `<div class="turn">${acceptance(l.accept)}</div>` : ""}`;
}
function openDrawer(html, kind = "left") {
  drawer.dataset.kind = kind;
  drawer.innerHTML = '<button class="x" aria-label="关闭">关闭</button><div class="content">' + html + '</div>';
  drawer.classList.add("on");
  drawer.querySelector("button").focus();
  drawer.scrollTop = 0;
}
function draw(preserve = false) {
  if (!s) return;
  const previous = preserve && $("#grid"),
    left = previous && previous.scrollLeft,
    top = previous && previous.scrollTop,
    y = scrollY;
  app.innerHTML =
    header() +
    (s.key === "spec" ? (v === "C" ? route() : timeline()) : empty()) +
    (s.missing?.length
      ? `<p class="notice">数据不全：${e(s.missing.join("、"))}</p>`
      : "");
  document.title = title() + (s.proj ? " · " + s.proj[0] : "");
  const grid = $("#grid");
  if (grid) {
    grid.scrollLeft = previous ? left : grid.scrollWidth;
    if (previous) grid.scrollTop = top;
  }
  if (preserve) {
    scrollTo(0, y);
    if (!drawer.classList.contains("on")) return;
    const kind = drawer.dataset.kind, n = Number(kind);
    if (kind !== "ask" && !s.lanes?.some((l) => l.n === n)) return;
    const offset = drawer.scrollTop, content = drawer.querySelector(".content");
    if (kind === "ask" && !s.questions?.length) {
      drawer.classList.remove("on");
      content.innerHTML = "";
      return;
    }
    const html = kind === "ask" ? asks() : detail(n);
    if (content.innerHTML !== html) content.innerHTML = html;
    drawer.scrollTop = offset;
  }
}
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (!b) {
    if (!ev.target.closest(".drawer")) drawer.classList.remove("on");
    return;
  }
  if (b.dataset.t) openDrawer(detail(+b.dataset.t), b.dataset.t);
  else if (b.hasAttribute("data-ask")) openDrawer(asks(), "ask");
  else if (b.hasAttribute("data-left"))
    openDrawer(
      "<h3>没修的问题</h3>" +
        s.end.left.map((t) => `<p class="turn">${e(t)}</p>`).join(""),
    );
  else if (b.classList.contains("x")) drawer.classList.remove("on");
  else if (b.dataset.v || b.dataset.h) {
    v = b.dataset.v || v;
    if (b.dataset.h) span = Number(b.dataset.h);
    drawer.classList.remove("on");
    history.replaceState(null, "", project(s.id));
    draw();
    scrollTo(0, 0);
  }
});
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") drawer.classList.remove("on");
});
document.addEventListener("mousemove", (ev) => {
  const t = ev.target.closest("[data-tip]"),
    p = $("#tip");
  if (!t) {
    p.style.opacity = 0;
    return;
  }
  p.textContent = t.dataset.tip;
  p.style.opacity = 1;
  p.style.left =
    Math.min(ev.clientX + 14, innerWidth - p.offsetWidth - 10) + "px";
  p.style.top =
    (ev.clientY + 18 + p.offsetHeight > innerHeight
      ? ev.clientY - p.offsetHeight - 12
      : ev.clientY + 18) + "px";
});
addEventListener("resize", () => v === "B" && draw(true));
let reading = false;
async function refresh() {
  if (document.hidden || reading) return;
  reading = true;
  try {
    const res = await fetch("/snapshot" + location.search);
    if (!res.ok) throw new Error();
    const page = await res.json();
    if (!document.hidden) {
      if (s && s.id !== page.id) drawer.classList.remove("on");
      s = page;
      draw(true);
    }
  } catch {
    const note = $("#sampled") || $("h1");
    note.textContent = s ? `${day(s.sampled)} ${hm(s.sampled)} 更新，暂未取到新进展` : "进展数据暂不可用，稍后重试。";
  } finally {
    reading = false;
  }
}
draw();
refresh();
setInterval(refresh, 60000);
setInterval(async () => {
  if (document.hidden || reading || s?.key !== "spec" || s.ver.length) return;
  const page = s;
  try {
    const result = await fetch("/verifying?project=" + encodeURIComponent(page.id));
    if (!result.ok) return;
    const verifying = await result.json();
    if (document.hidden || s !== page || s.verifying === verifying) return;
    if (!verifying) return await refresh();
    s = { ...page, verifying, stopped: false };
    draw(true);
  } catch {}
}, 3000);
document.addEventListener("visibilitychange", refresh);
