# 升级

从旧版本升级时，从你现在的版本往上，一段一段照做。每个版本改了什么见 [CHANGELOG](../CHANGELOG.md)。

每次都要做的三步：

1. 在目标仓库根目录重跑 [README](../README.zh-CN.md#安装) 的第二条安装命令，换成新的版本号。
2. 运行 `node .claude/skills/run-spec/scripts/tickets.ts doctor`，全部通过再继续。
3. 提交 `skills-lock.json` 里变了的几项。安装器会顺手改动别的条目和锁文件的 `version`，只留这几项的变化，其余还原。在 worktree 里装的，合并后在主工作区也装一次。

## 从 v8 升级到 v8.1

1. **重装**：照上面三步做；装了 `ui-design`、`verification` 的一起换版本。配置和个人席位都不用改。
2. **设计角色文档加一条**：重装不会动仓库自己的角色文档。把 `setup-run-spec/roles.md`「工作流」里“没开 spec、边做边试产品时”那一条抄进 `docs/roles/design.md`。
3. **正在做的原型**：靠 agent 干活的产品，请用户定一个最看重的动作，由真的 agent 按他当场的要求去做；已经确认冻结的不用重做。

## 从 v7 升级到 v8

1. **重装**：在目标仓库根目录运行安装命令，跑 `doctor`，全部通过后提交 `skills-lock.json` 里变了的几项：两个必装的，装了 `ui-design` 的再多一项（第 8 条）。在 worktree 里装的，合并后在跑执行会话的主工作区也装一次。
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

1. **重装**：在目标仓库根目录运行安装命令，跑 `doctor`，全部通过后提交 `skills-lock.json` 里变了的两项。在 worktree 里装的，合并后在跑执行会话的主工作区也装一次。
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

1. **一次重装**：三个消费仓库和仓库甲产品线机器各运行安装命令，跑 `doctor`，再核对并提交两个技能的锁文件项。
2. **仓库自己的文字**：角色、工单约定和流程图同步用户已定；派发前独立审查由用户选择，普通恢复按已有授权判断；明确授权时执行者可只推本工单分支。实现位置交执行者，参照和产物准确定位。
3. **统计按实际执行**：旧台账保留；新调用有父子身份，嵌套包装不重复计完整验证。排队和合并调用仍保留，旧行不按时间重叠猜关系。
4. **辅助派发也计入**：`scorecard <S> --record <精确记录名>` 可重复，正常运行保存关联，重跑和 `cleanup` 自动沿用。辅助记录缺失时标缺数；新增关联后重发评分表，关联本身不授权删除原始记录。
5. **单次派发可比较**：汇报模板新增分钟横条，按框架着色，显示类别、非零退出码、输入用量和未知原因，明细表折叠保留。已有 HTML 是独立快照，不会因重装自动改变。
6. **角色与工具解绑**：各席位（工程、审查、独立审查、调研、巡检）用哪个框架和模型写在个人的 `~/.config/agent-workflow/seats.json`，格式见 `setup-run-spec` 的 `seats.md`；仓库只在 `run-spec.json` 写工作类型词表 `workTypes` 和硬要求。不配置时行为和 v4 相同。工单正文写一行 `工作类型：<名称>` 选对应档。
7. **不再需要 DispatchDock**：派发层随 `run-spec` 自带，`codex-dispatch` 可以卸掉，`run-spec.json` 的 `dispatchScript` 删掉；按批审查和辅助派发改用 `tickets.ts run`。过渡期旧 DispatchDock 正在跑的派发照常占 Codex 名额。
8. **装到会用的框架**：设计负责人会在 Codex 或 pi 里跑的，安装命令加 `-a codex`；评分表 `--session` 认 Claude Code、Codex、pi 三种主会话。
9. **汇报检查和验证入口**：汇报交付前运行 `tickets.ts report-check <文件>`，不再现写浏览器检查。想让【实测】有固定办法的仓库，安装命令加 `--skill verification`，再派一张工单按它生成 `docs/verification/<产物>/`。

E02、E03 与观察 99—104 的额外机制修复不在本次范围，测试分层效果仍等仓库甲下一个业务 spec。

## 从 v3.1 升级到 v4

1. **换安装来源**：在目标仓库根目录使用安装命令，将 tag 指定为 `workflow-v4`，`skills-lock.json` 里这两项的 `source` 会从 `JinhaoFang/video-studio` 换成本仓库，`ref` 换成 `workflow-v4`；核对锁文件里每个技能只有一条，再提交。两个技能进了 git 的仓库，先按 `setup-run-spec/existing-repo.md` 的「第三方技能进了 git」退出跟踪。每台跑执行会话的机器都要重装：v3.1 不认识新配置项，也不会报错，没重装的机器会照旧按 v3.1 跑。
2. **配测试分层（可选）**：执行配置加 `staticCheckCommand`（lint、类型检查和护栏，不跑测试）和 `staticOnlyPaths`（按扩展名写，例如 `**/*.md`；汇报是 HTML 的，加上汇报目录下的 `*.html`）。含义见 `setup-run-spec` 的配置模板，取值用 `doctor` 核对。不配时行为和 v3.1 相同。
3. **验证次数变了**：配了分层以后，Codex 开发时只跑相关测试和静态检查；设计负责人验收时不再跑 `verify <T>`，看 `land` 的完整验证；设计工单的 `verify` 按改动路径选层；spec 收尾的全套就是 `pr-check`。
4. **改工程角色文档的完成标准**：配了分层的仓库，把"验证命令通过"改成"静态检查和相关测试通过，完整验证由 `land` 跑"。设计角色文档里复述思路的条目（反馈归类、执行中重新判断、写给没参加讨论的人）可以改成一行指向 `.claude/skills/run-spec/principles.md`。
5. **`cleanup` 之前先发评分表**：收尾时运行 `tickets.ts scorecard <S> --session <会话记录>… --post`。spec 上没有评分表，或者评分表之后又有本 spec 的验证、派发记录，`cleanup` 以 1 退出；确实不要评分表时加 `--no-scorecard`。验证台账 `.codex-runs/verification.jsonl` 自动记录，`cleanup` 不删它。
6. **`watch` 成了按需工具**：命令还在，技能正文不再介绍，用法看 `tickets.ts watch --help`。
