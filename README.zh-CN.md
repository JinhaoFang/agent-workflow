# agent-workflow

[English](README.md) · 简体中文

让 coding agent 按流程把一件大活做完。你和一个 agent 定方向，它把活拆成工单，派给别的 agent 去做，自己验收、合并、试跑、找人审查，最后交给你一个 PR 和一份汇报。

它是几个装进你仓库的技能（skill）。要做的事写成一个 GitHub issue，叫 spec；拆出来的工单是挂在它下面的子 issue。和你对话的可以是 Claude Code、Codex 或 pi，干活的还可以是 Antigravity CLI（`agy`），哪个活用哪个 agent 和模型由你配。

```mermaid
%%{init: {"theme": "base", "fontFamily": "Inter, -apple-system, Segoe UI, PingFang SC, Noto Sans CJK SC, Microsoft YaHei, DejaVu Sans, sans-serif", "flowchart": {"curve": "step", "nodeSpacing": 28, "rankSpacing": 46, "padding": 16, "wrappingWidth": 320}, "themeVariables": {"fontFamily": "Inter, -apple-system, Segoe UI, PingFang SC, Noto Sans CJK SC, Microsoft YaHei, DejaVu Sans, sans-serif", "fontSize": "14px", "primaryColor": "#ffffff", "primaryTextColor": "#1f1f1f", "primaryBorderColor": "#cfcbc1", "lineColor": "#b9b5ab", "clusterBkg": "#faf9f6", "clusterBorder": "#e2dfd7", "edgeLabelBackground": "#ffffff", "titleColor": "#5a5a5a"}}}%%
flowchart TB
  subgraph a["先定好"]
    direction LR
    you1("`**你：定方向**
    要做成什么，怎么算成`")
    proto("`**你：看原型**
    有界面的才需要`")
    plan("`**拆工单**
    第一批就走通全程`")
    you1 --> proto --> plan
  end
  subgraph b["一批一批做"]
    direction LR
    work("`**派发**
    几个 agent 同时做`")
    land("`**验收、合并**
    逐张验收，合进 spec 分支`")
    trial("`**试跑、审查**
    用真实数据走一遍`")
    work --> land --> trial
    trial -. "没走通，或还有严重问题" .-> work
  end
  subgraph c["交给你"]
    direction LR
    rep("`**PR 和汇报**
    做成了什么，还剩什么`")
    you2("`**你：合并到 main**
    不满意就退回去改`")
    rep --> you2
  end
  a --> b --> c
  classDef you fill:#e8f0fc,stroke:#2f6fd6,stroke-width:2px,color:#1f1f1f
  classDef row fill:#faf9f6,stroke:#e4e1d8,color:#6b675e
  class you1,proto,you2 you
  class a,b,c row
```

*蓝色的三步等你，其余由 agent 推进。花钱、难回头或会改变范围的事，会停下来问你。*

## 它解决什么

| 常见的麻烦 | 这里的做法 |
|---|---|
| 同一个会话又写又验，错了自己看不出来 | 定方向和验收的是一个 agent，写代码的是另一个，审查再换一个 |
| 工单全关了，真用起来走不通 | 第一批工单里就有一张用真实数据把产品从头走到尾，哪怕每一段都很简陋；之后每批都先试跑，再审查 |
| 审查和返工没完没了 | 问题要在真实代码上跑出来才算（会丢数据、泄露隐私的一定核实），返工只看改过的地方，一轮下来没有严重问题就停 |
| 界面照文字做出来，不是你要的 | 先做能操作的原型，你确认了才拆工单 |
| 不知道做到哪了，得一直问 | 看进展页；聊天里只报要你决定的事和阶段结果 |

## 真实的例子

- **一部短片**：[《雨后》](https://github.com/JinhaoFang/video-studio)，65 秒动画，画面和声音全部由代码生成，37 张工单，大约一天。[spec](https://github.com/JinhaoFang/video-studio/issues/168)
- **这个仓库自己**：第 8 版技能就是用这套技能做出来的，26 张工单，不到一天。[spec](https://github.com/JinhaoFang/agent-workflow/issues/85)、[PR](https://github.com/JinhaoFang/agent-workflow/pull/96)

技能、命令行输出、汇报和进展页目前都是中文，有的工单字段也只认中文，纯英文的团队还用不顺。

## 安装

**先准备好**

- Node.js 22，22.20 以上；[GitHub CLI](https://cli.github.com/)（`gh`）2.83 以上，已经登录。
- 一个 GitHub 仓库，你有管理权限。接入时最多建四个标签，并把合并方式改成只允许 merge commit、合并后自动删分支。团队习惯用 squash 的，先商量好再装。
- 要用的 agent 命令行，已经登录。默认由 Codex 写代码和审查，Claude Code 负责派发前审 spec。都可以换，但审 spec 的只能是 Claude Code 或 pi，所以这两个里至少要有一个，否则第 4 步的自检通不过。

**四步**

1. 在你的仓库根目录装技能：

   ```bash
   npx skills add mattpocock/skills -a claude-code -a codex -y \
     --skill setup-matt-pocock-skills --skill grill-with-docs --skill grilling \
     --skill domain-modeling --skill to-spec --skill to-tickets \
     --skill prototype --skill code-review --skill pr
   npx skills add JinhaoFang/agent-workflow#workflow-v8.1 -a claude-code -a codex -y \
     --skill run-spec --skill setup-run-spec
   ```

2. 在 agent 里运行 `/setup-matt-pocock-skills`，工单系统选 GitHub。
3. 再运行 `/setup-run-spec`。它读懂你的仓库，把角色文档和配置的草稿给你看，你同意了才写，最后开一个 PR 给你合并。
4. 自检，最后一行是“自检结束：全部通过”就装好了：

   ```bash
   node .claude/skills/run-spec/scripts/tickets.ts doctor
   ```

**要知道的**

- 第 3 步写好 `.gitignore` 以前，别把装好的技能目录加进 git。之后进 git 的是 `skills-lock.json` 和生成的文档、配置。换一台机器要重装一次技能。
- 斜杠命令是 Claude Code 的写法。Codex 里写 `$setup-run-spec`，pi 里写 `/skill:setup-run-spec`。
- 有界面的仓库，第二条命令加上 `--skill ui-design`；想让实测有固定办法的加上 `--skill verification`。
- `-a claude-code` 要留着，脚本路径以它为准；只用 Claude Code 一种 agent 时才能去掉 `-a codex`，pi 和 agy 也要用它。
- `#workflow-v8.1` 是版本标签，装好以后不会跟着 `main` 变。升级见 [docs/upgrading.md](docs/upgrading.md)。

## 日常使用

1. 和 agent 聊清楚要做什么：`/grill-with-docs`。
2. 有界面的，先让它做个原型，你试到满意。再写成 spec、拆成工单：`/to-spec`、`/to-tickets`。
3. 开一个新会话，说“你的角色是设计负责人，执行 spec #12”，`#12` 是 spec 那个 issue 的号。它从选工单一直做到开 PR；工单只合进 `spec/12-…` 分支，`main` 由你合并。
4. 想看进度，打开 <http://127.0.0.1:47185/>。派发第一张工单时它会自动启动。

![进展页：上面是做了多少张工单，左边是刚发生的事，右边是每个席位用的模型和在不在做](docs/assets/progress.webp)

前两步用的是 Matt Pocock 的技能，后两步用本仓库的 `run-spec`。哪个角色用哪个 agent 和模型，写在你自己的 `seats.json`，默认放在 `~/.config/agent-workflow/`，写法见 [seats.md](.claude/skills/setup-run-spec/seats.md)。

## 技能

| 技能 | 做什么 | |
|---|---|---|
| [`run-spec`](.claude/skills/run-spec/SKILL.md) | 执行 spec：选工单、派发、验收、合并、试跑、审查、开 PR、写汇报 | 必装 |
| [`setup-run-spec`](.claude/skills/setup-run-spec/SKILL.md) | 把流程接进一个仓库：角色文档、配置、标签 | 必装 |
| [`ui-design`](.claude/skills/ui-design/SKILL.md) | 设计界面：先判断这个界面要多好看才合适，再定内容、主次和样子 | 有界面的仓库 |
| [`verification`](.claude/skills/verification/SKILL.md) | 给仓库写一份实测办法：怎么启动、怎么操作、怎么取证 | 可选 |

## 文档

- [更新日志](CHANGELOG.md)：每个版本改了什么（英文）。
- [升级步骤](docs/upgrading.md)：从旧版本升级要做的事。
- [五条思路](.claude/skills/run-spec/principles.md)：流程背后的判断，步骤没写到时照它推断。
- [观察记录](docs/observations/README.md)：每条规则是从哪次真实使用里来的。
- [文档地图](docs/README.md)：其余文档都在这里找。

## 参与修改

```bash
pnpm install
pnpm verify
```

报问题和提改动的办法见 [CONTRIBUTING.md](CONTRIBUTING.md)（英文）。改之前先读 [AGENTS.md](AGENTS.md)。这里不直接加规则：先记下观察，分析原因，再选最轻的改法。

## 来源

- 写法和工单流程以 [Matt Pocock 的技能](https://github.com/mattpocock/skills) 为基础；验证的思路借鉴了 pstack，见[对照记录](docs/research/pstack-notes.md)。
- 2026-10-31 从 [video-studio](https://github.com/JinhaoFang/video-studio) 带着历史抽出，v3.1 及以前在那边发布。更早的提交里写的 `#号` 多数指那边的 issue。

## 许可

[MIT](LICENSE)
