# agent-workflow

双角色开发流程的方法层：设计负责人拆 spec、派发、验收，工程负责人执行工单；两个角色各用哪个 agent 框架和模型（Claude Code、Codex、pi、agy）按席位配置。这里有两个主技能和两个可选的：

- `run-spec`：执行 GitHub 上的 spec 和工单，包括选单、派发、合并、验收、审查、收尾。
- `setup-run-spec`：把这套流程接进一个仓库，包括读懂仓库、生成角色文档、写配置、建标签。
- `ui-design`（可选，有界面的仓库都建议装）：界面设计的判断。先定好看要撑起多少（平常、中间、不平常），再想内容、主次和样子，看着截图改到好。做原型、写页面和组件、写官网和 HTML 汇报、评审界面时用，派出去的席位也读得到；需要时在安装命令里加 `--skill ui-design`。
- `verification`（可选）：为仓库生成和维护验证入口，【实测】照它启动、驱动、取证；需要时在安装命令里加 `--skill verification`。

## 安装

在目标仓库的根目录运行：

```bash
npx skills add JinhaoFang/agent-workflow#workflow-v8 --skill run-spec --skill setup-run-spec -a claude-code -a codex -y
```

然后由用户输入 `/setup-run-spec`，按它的步骤接入。

- `#` 后面是版本 tag。安装工具按这个 tag 取文件，目标仓库固定在这个版本上，不会跟着 `main` 变。
- 两个技能不进目标仓库的 git。`-a claude-code` 总要带，脚本路径以 `.claude/skills/` 为准；设计负责人或席位用 Codex、pi、agy 时再加 `-a codex`（它们读 `.agents/skills/`）。派出去的 agent 由派发层按名称屏蔽这两个技能。
- 装完运行 `node .claude/skills/run-spec/scripts/tickets.ts doctor`，再提交 `skills-lock.json` 里变了的两项。现在的安装器会把锁文件升到 `version: 2` 并改动别的条目，只留这两项的变化，其余还原；锁文件已经是目标版本时，重装后整份还原。
- 前提：Matt 的技能（`npx skills add mattpocock/skills`），`/setup-run-spec` 会检查，缺了会给出安装办法。派发层随 `run-spec` 自带，不再需要 DispatchDock。

## 版本

| 版本 | 内容 | 汇报 |
|---|---|---|
| `workflow-v1` | 建仓、复盘与流程改进 | `docs/reports/spec-17-run-spec.html`、`docs/reports/spec-37-run-spec-install.html`、`docs/reports/spec-54-script-hardening.html` |
| `workflow-v2` | `setup-run-spec` 读懂目标仓库后按模板生成角色文档 | — |
| `workflow-v3` | 按 PathJX 第一阶段的真实使用改进：派发排队与续做、`verify` `pr-check` `watch` `review-spec` 子命令 | `docs/reports/spec-77-workflow-v3.html` |
| `workflow-v3.1` | 判定标准第二版、验证环境与验证排队、可直接删除的被忽略文件、`accept` 核对提交、收尾目标核对 | `docs/reports/spec-94-workflow-v3-1.html`，效果评估 `docs/reports/workflow-v3-1-evaluation.html` |
| `workflow-v4` | 从 video-studio 抽出后的第一版：收拢成五条思路，测试分层、验证台账、评分表，汇报模板按六点重做 | `docs/reports/spec-2-workflow-v4.html` |
| `workflow-v5` | 按全流程核查修正授权边界和规则漂移；独立审查由用户选择；嵌套验证按实际执行统计，辅助派发显式关联，审查索引按需读取，派发明细可视化。角色与工具解绑：按席位和工作类型配置框架与模型，自带派发层支持 Codex、Claude Code、pi。汇报检查做成 `report-check` 命令；新增可选的 `verification` 技能 | `docs/reports/spec-16-workflow-v5.html`、`docs/reports/spec-22-agent-seats.html`、`docs/reports/spec-23-verification.html` |
| `workflow-v6` | 派发层支持第四个框架 agy：席位可以配 agy，`doctor` 核对 agy 的模型名，评分表读 agy 的会话；只给读文件工具或不给工具的两个席位误配时 `doctor` 当场报错。评分表修正跨天、半途中断、纯主会话几种情况的统计。汇报改为可收起的目录加页签，用图比较时间和用量，`report-check` 逐个切换页签检查 | `docs/reports/spec-50-agy-integration.html`、`docs/reports/spec-51-report-v6.html` |
| `workflow-v7` | 只删不加：删掉 `watch` 和巡检席位、评分表的子代理用量和批量折叠、字符串 spec 号、`review --session`；修 `run` 不认绝对路径和 `report-check` 在 GitHub Actions 上收尾不稳 | 观察记录第 144—148 条，spec #74 |
| `workflow-v8` | 按 PathJX、clinmesh 十二月的真实使用改：每批工单合并后先用真实数据试跑，再审查；审查的问题要跑出来才算数，返工只复核自己的差异，有明确的停止条件；`land` 可以一次收几张工单、只验证一次；挂住的派发自己结束，派出去的 agent 不和验证抢 CPU；`run --ref` 在临时工作区里跑审查和试跑；agy 的成败判断、很长的评分表修好。新页面先做原型，用户确认后才拆工单；第一批工单里有一张薄薄走通全程；本机进展页随时能打开；新增可选技能 `ui-design` 和写完测试用的 `probe-tests` | `docs/reports/spec-85-trial-and-review-exit.html`，观察记录第 162—193 条 |

v3.1 及以前的版本发布在 `JinhaoFang/video-studio`，同名 tag 两边都有，内容相同；已经从 video-studio 安装的仓库照常可用，换到本仓库只需要把命令里的仓库名改掉。

## 从 v7 升级到 v8

1. **重装**：在目标仓库根目录运行上面的安装命令，跑 `doctor`，全部通过后提交 `skills-lock.json` 里变了的几项：两个必装的，装了 `ui-design` 的再多一项（第 8 条）。在 worktree 里装的，合并后在跑执行会话的主工作区也装一次。
2. **登记「试跑」**：`docs/agents/run-spec.json` 的 `workTypes` 加一项 `"试跑": "以使用者的身份从真实入口走目标场景"`。`doctor` 会提示怎么加；不加时，`run-spec/SKILL.md` 第 6 步的试跑命令会以"词表里没有"退出 2，其余照常。
3. **选试跑用的框架和模型**：个人 `~/.config/agent-workflow/seats.json` 的 `seats.research` 加一档 `"试跑"`，写法见 `setup-run-spec` 的 `seats.md`，权限要能运行程序（`full`）。不加时用调研席位的默认档；默认档是只读的话，试跑跑不起来。这份文件几个仓库共用，还在 v7 的仓库不受影响。
4. **审查席位要能运行代码**：`run-spec/SKILL.md` 第 6 步的命令带 `--permission full`，不用改个人配置。临时工作区建在 `<仓库目录>.worktrees/` 下，每次都会跑一遍 `installCommand`，安装要下载大文件的仓库先确认本机有缓存。跑完会把验收产物目录带回主工作区，用不着带回的写进 `disposableIgnored`。
5. **中断的行为变了**：派发进程收到中断信号时，agent 会一起结束；以前会留在后台继续跑。超过 55 分钟没有任何事件、CPU 又几乎不用的派发会自动结束，记为挂住，并打印续做命令；工单工作区里的改动都保留。
6. **改仓库自己的角色文档**：重装不会动这些文件，照 `setup-run-spec/roles.md` 的新模板对一遍。设计角色里“自己做最后的微调”这类话删掉，换成“查出的问题写清复现，退回原席位；改起来比写清楚还快的才自己改”；加上“新页面和大改版先做原型，用户确认后才派发”，指向 `.claude/skills/run-spec/prototype.md`。
7. **完整验证失败时会写出是哪几条用例**：`verify`、`land`、`pr-check` 都记进台账，`land` 和 `pr-check` 的失败日志留在 `.codex-runs/`。评分表多出 `failureCases`，列出产品没改、后来又通过的用例。旧台账照常能读，旧的失败补不出用例名。
8. **有界面的仓库装 `ui-design`**：安装命令加 `--skill ui-design`，锁文件会多一项。工程角色文档的「技能」一节加一句：写界面用 `ui-design`，有冻结原型的照原型，它只补原型没定的。原来各自装的界面技能不用卸，两边说法冲突时在角色文档里写明听谁的。
9. **派发指令多了一句 `probe-tests`**：工程席位改了带规则的代码，写完测试会随机改坏几处，看测试发现不发现。不设通过线。它在 `<仓库目录>.worktrees/` 下的临时副本里改，不碰正在用的工作区；副本里会跑一遍 `installCommand`，测试要用到被忽略的文件时在副本里跑不起来，工具会说明。
10. **进展页**：第一次派发时自动在本机启动，地址是 `http://127.0.0.1:47185/`，几个仓库共用，不用配置。想按路线看进度，就在 spec 写一节「路线」、工单写一行「路线：<段名>」，照 `setup-run-spec/issue-tracker-conventions.md` 补进自己的工单约定。
11. **不用改的**：单张 `land`、派发排队、验证锁、评分表原有的统计口径、旧汇报和旧评分表。

## 从 v6 升级到 v7

v7 只删不加：按 v5 期间的真实使用删掉没用上的功能，修两处缺陷。被删的都能从 `workflow-v6` tag 找回。

1. **重装**：在目标仓库根目录运行上面的安装命令，跑 `doctor`，全部通过后提交 `skills-lock.json` 里变了的两项。在 worktree 里装的，合并后在跑执行会话的主工作区也装一次。
2. **巡检没有了**：`watch` 子命令和巡检席位删除。个人或仓库的席位配置里写了 `watch` 的，`doctor` 会指出文件和位置，删掉那一项即可。
3. **评分表升到第 3 版**：不再有子代理用量、子代理通知两项，也不再把同前缀的派发折叠成批次。旧评分表和旧汇报不受影响，`cleanup` 照旧认得。
4. **spec 号只能是数字**：`run --spec` 和 `scorecard` 不再接受字符串标识；`review --session` 参数删除。
5. **不用改的**：派发排队、验证锁、四个框架、`review-spec`、`report-check` 都没动。`run` 的任务文件现在可以用绝对路径。
6. **两处不再有的提示和分支**：`doctor` 不再提示旧配置项 `dispatchScript`（五个仓库都已不写）；"不给工具"的受限调用随巡检一起删除，派发前审查照旧只给读文件工具。

## 从 v5 升级到 v6

1. **重装**：在目标仓库根目录运行 `#workflow-v6` 的安装命令（主会话或席位用 Codex、pi、agy 的保留 `-a codex`），跑 `doctor`，全部通过后提交 `skills-lock.json` 里变了的两项。
2. **想用 agy（可选）**：在个人 `~/.config/agent-workflow/seats.json` 里把工程、审查或调研席位配成 agy，写法见 `setup-run-spec` 的 `seats.md`，跑 `doctor` 核对。派发前审查和巡检两个席位不能配 agy。
3. **评分表**：同一个会话跨了几个 spec 时，用 `scorecard` 的时间窗参数切开；agy 会话的记录里没有思考强度，用 `--main-effort` 补上。参数见 `scorecard --help`。
4. **汇报**：新汇报用新版 `report-template.html`，按 `report.md` 填；已有的旧汇报是独立快照，不用重做，`report-check` 照旧能查。

## 从 v4 升级到 v5

1. **一次重装**：三个消费仓库和 PathJX 产品线机器各运行上面的安装命令，跑 `doctor`，再核对并提交两个技能的锁文件项。
2. **仓库自己的文字**：角色、工单约定和流程图同步用户已定；派发前独立审查由用户选择，普通恢复按已有授权判断；明确授权时执行者可只推本工单分支。实现位置交执行者，参照和产物准确定位。
3. **统计按实际执行**：旧台账保留；新调用有父子身份，嵌套包装不重复计完整验证。排队和合并调用仍保留，旧行不按时间重叠猜关系。
4. **辅助派发也计入**：`scorecard <S> --record <精确记录名>` 可重复，正常运行保存关联，重跑和 `cleanup` 自动沿用。辅助记录缺失时标缺数；新增关联后重发评分表，关联本身不授权删除原始记录。
5. **单次派发可比较**：汇报模板新增分钟横条，按框架着色，显示类别、非零退出码、输入用量和未知原因，明细表折叠保留。已有 HTML 是独立快照，不会因重装自动改变。
6. **角色与工具解绑**：各席位（工程、审查、独立审查、调研、巡检）用哪个框架和模型写在个人的 `~/.config/agent-workflow/seats.json`，格式见 `setup-run-spec` 的 `seats.md`；仓库只在 `run-spec.json` 写工作类型词表 `workTypes` 和硬要求。不配置时行为和 v4 相同。工单正文写一行 `工作类型：<名称>` 选对应档。
7. **不再需要 DispatchDock**：派发层随 `run-spec` 自带，`codex-dispatch` 可以卸掉，`run-spec.json` 的 `dispatchScript` 删掉；按批审查和辅助派发改用 `tickets.ts run`。过渡期旧 DispatchDock 正在跑的派发照常占 Codex 名额。
8. **装到会用的框架**：设计负责人会在 Codex 或 pi 里跑的，安装命令加 `-a codex`；评分表 `--session` 认 Claude Code、Codex、pi 三种主会话。
9. **汇报检查和验证入口**：汇报交付前运行 `tickets.ts report-check <文件>`，不再现写浏览器检查。想让【实测】有固定办法的仓库，安装命令加 `--skill verification`，再派一张工单按它生成 `docs/verification/<产物>/`。

E02、E03 与观察 99—104 的额外机制修复不在本次范围，测试分层效果仍等 PathJX 下一个业务 spec。

## 从 v3.1 升级到 v4

1. **换安装来源**：在目标仓库根目录使用安装命令，将 tag 指定为 `workflow-v4`，`skills-lock.json` 里这两项的 `source` 会从 `JinhaoFang/video-studio` 换成本仓库，`ref` 换成 `workflow-v4`；核对锁文件里每个技能只有一条，再提交。两个技能进了 git 的仓库，先按 `setup-run-spec/existing-repo.md` 的「第三方技能进了 git」退出跟踪。每台跑执行会话的机器都要重装：v3.1 不认识新配置项，也不会报错，没重装的机器会照旧按 v3.1 跑。
2. **配测试分层（可选）**：执行配置加 `staticCheckCommand`（lint、类型检查和护栏，不跑测试）和 `staticOnlyPaths`（按扩展名写，例如 `**/*.md`；汇报是 HTML 的，加上汇报目录下的 `*.html`）。含义见 `setup-run-spec` 的配置模板，取值用 `doctor` 核对。不配时行为和 v3.1 相同。
3. **验证次数变了**：配了分层以后，Codex 开发时只跑相关测试和静态检查；设计负责人验收时不再跑 `verify <T>`，看 `land` 的完整验证；设计工单的 `verify` 按改动路径选层；spec 收尾的全套就是 `pr-check`。
4. **改工程角色文档的完成标准**：配了分层的仓库，把"验证命令通过"改成"静态检查和相关测试通过，完整验证由 `land` 跑"。设计角色文档里复述思路的条目（反馈归类、执行中重新判断、写给没参加讨论的人）可以改成一行指向 `.claude/skills/run-spec/principles.md`。
5. **`cleanup` 之前先发评分表**：收尾时运行 `tickets.ts scorecard <S> --session <会话记录>… --post`。spec 上没有评分表，或者评分表之后又有本 spec 的验证、派发记录，`cleanup` 以 1 退出；确实不要评分表时加 `--no-scorecard`。验证台账 `.codex-runs/verification.jsonl` 自动记录，`cleanup` 不删它。
6. **`watch` 成了按需工具**：命令还在，技能正文不再介绍，用法看 `tickets.ts watch --help`。

## 历史

本仓库 2026-10-31 用 `git filter-repo` 从 `JinhaoFang/video-studio` 抽出，带着两个技能和方法文档的完整历史。

- 提交尾注里的工单号已改写为 `Refs: JinhaoFang/video-studio#号`，合并提交标题里的 PR 号也一样，链接仍指向原仓库。
- 已知限制：旧提交正文里的其他 `#号`（例如"spec #94"）没有改写，在 GitHub 上会链到本仓库同号的 issue，不是原来那个。看旧提交时以 video-studio 为准。
