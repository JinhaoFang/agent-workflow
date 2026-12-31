---
name: setup-run-spec
description: 把双角色执行流程 run-spec 接进当前仓库：读懂仓库、讲清步骤、按仓库生成角色文档、写配置和工单约定、建标签、设合并方式，最后自检和冒烟测试。每个仓库运行一次；已经接过的仓库再运行只报告差异。
disable-model-invocation: true
---

# 接入 run-spec

你是这个仓库的设计负责人，要把执行技能 `run-spec` 接进来。先查看、汇报、确认，再写。能机械判断的检查交给自检命令 `node .claude/skills/run-spec/scripts/tickets.ts doctor`，你只查它管不到的。

交给用户的命令和环境事实，要么是实测过的原文，要么写明是推测。

## 1. 查看

先运行自检命令。未接入的仓库里配置项不通过属正常。

再查自检管不到的项，合并成一张事实表：

- **Matt 的技能**：装了哪些。装了 `implement-spec` 建议移除（另一套流程，并存会混用约定）。
- **旧插件**：装了 `codex-dispatch` 或 `dual-role-workflow` 的建议卸掉，`run-spec` 自带派发层，分工以 [roles.md](roles.md) 为准。
- **规则文档**：`docs/roles/` 下有没有设计负责人和工程负责人两份角色文档。
- **worktree 要用的目录**：哪些不进 git 的目录派出去的 agent 要读（参考资料、第三方技能）。
- **基线**：包管理器、锁文件和验证命令；用跑派发的那个系统用户实际跑一遍验证命令，记下用时；最近几次 CI 有没有间歇性失败。
- **静态检查**：能不跑测试、只做 lint、类型检查和护栏的命令，以及它的用时。没有现成的，记下验证命令里哪几步可以单独跑。
- **共享登记处**：并行的工单都要往里加一项的文件（命令登记表、构建目标列表、迁移编号、总入口）。
- **可选约定用得上的情况**：只往末尾加行的列表、没有 README 的文档目录、要画图的文档，对照 [optional.md](optional.md) 各项开头的条件。
- **接过没有**：有 `docs/agents/run-spec.json`。
- 仓库已经在开发（有提交历史、进行中的 spec）时，再按 [existing-repo.md](existing-repo.md) 多查几项。

然后读完方案或设计文档、术语表、ADR、进行中 spec 的全文，按 [roles.md](roles.md)「领域画像」整理一张画像，角色文档的生成部分都从这里来。

完成标准：事实表里每一项都是命令的实际输出或文件原文，查不到的写"未知"；画像的每一项都标了【原文】（附出处）、【推断】或【未知】。

## 2. 汇报并讲清步骤

把事实表和领域画像给用户看，画像里「守不住的规则」逐条附上保证它的办法（权限、CI 检查、脚本）。然后讲这次要走的步骤：哪些你来写，哪些要用户做，哪些在对话里一起改。讲到规则时按 `run-spec` 的思路 3（`.claude/skills/run-spec/principles.md`）说明各类放哪：生成的只有仓库规则，现场参数、本机的坑、个人习惯和记录不写进去。用户确认以后再动手。

同时按 [optional.md](optional.md) 提议适用的可选约定，用户同意的在第 4 步做。

前提缺了就停下，给出补齐的办法；用户同意后可以代为运行安装命令：

- **Matt 的技能没装**：按 https://github.com/JinhaoFang/agent-workflow#install 的第一条命令装。不写技能名和 `-a` 时会装上全部技能，还可能装不进 Claude Code。
- **`docs/agents/issue-tracker.md` 不存在，或者里面的工单系统不是 GitHub**：请用户手动运行 `/setup-matt-pocock-skills`，工单选 GitHub，跑完再继续。

完成标准：用户确认了步骤，前提齐全。

## 3. 问只有用户能回答的值

逐项问，每项带上从第 1 步推出的推荐，含义见 [run-spec.md](run-spec.md) 的表格：

- 验证命令：推荐第 1 步实测通过的那条；
- 安装命令：推荐锁文件对应的冻结安装；
- 要软链接进 worktree 的目录；
- 验收产物根目录；
- 工程席位的权限：推荐完全权限，执行者要联网、用 `gh` 读 issue；
- 独占资源；
- 汇报目录；
- 静态检查命令（`staticCheckCommand`）：推荐第 1 步找到的那条；
- 只跑静态检查的路径（`staticOnlyPaths`）：推荐按扩展名写，例如 `**/*.md`；汇报是 HTML 的，加上汇报目录下的 `*.html`。只会被人读、不会被脚本或构建读的文件才放进来；
- 工作类型（`workTypes`）：「试跑」总要登记，`run-spec` 每批都用；其余按什么分类选模型（如前端、后端），推荐按工作线定；
- 各席位的框架和模型：个人选择，写进用户自己的 `seats.json`，不进仓库，见 [seats.md](seats.md)。

再问领域画像里标【推断】或【未知】、又会改变角色文档的项，一次一项，带推荐。不改变文档的不问。

完成标准：每项都有答案，或用户接受了推荐。

## 4. 写

在一个新分支上写（已经在 `main` 以外的分支上就用它），每项做完就按 `AGENTS.md` 的格式提交，最后开 PR 由用户合并。每份文件写之前给用户看，按思路 4：先给变化概览（每类规则多少条、和上一版比增删改了哪些、哪几条冲突要裁决），全文作附件。

- `docs/agents/run-spec.json` 和 `docs/agents/run-spec.md`：按模板 [run-spec.json](run-spec.json)、[run-spec.md](run-spec.md)。
- 工单约定：把 [issue-tracker-conventions.md](issue-tracker-conventions.md) 追加进 `docs/agents/issue-tracker.md`，里面的例子换成本仓库的。
- `.gitignore`：按 [gitignore.txt](gitignore.txt)。`skills-lock.json` 进 git，别的机器按它装同一版本的技能。
- `AGENTS.md` 的「Agent skills」一节加一小节：

  ```markdown
  ### Run-spec

  Executing a spec and its tickets (dispatch, acceptance, review, report) follows the `run-spec` skill; this repo's values are in `docs/agents/run-spec.md`.
  ```

- GitHub：标签缺哪个建哪个：`role:engineering`、`role:design`、`ready-for-human`、`ready-for-agent`（没装 `triage` 时，Matt 的设置不建后两个）；合并方式只允许 merge commit，打开合并后自动删除分支。
- 规则文档：`AGENTS.md` 的角色一节和提交格式、两份角色文档，按 [roles.md](roles.md) 生成：固定部分照写，生成部分用领域画像填，只写仓库规则。和用户一起改，由用户定；仓库已有的命名和结构要改，先问。已有角色文档的仓库，对照模板逐节报告差异，固定部分缺的补上，生成部分和画像对不上的提出来，按思路 3 逐条归类（含被"先读"引用的文档），不是仓库规则的提议移出去，冲突列给用户裁决。
- 篇幅：写前后各 `wc -c` 一次，变化和理由写进 PR；不设上限，不为凑数删内容。重复的合并，能做成脚本或检查的不写成规则。单份 `AGENTS.md` 或 `SKILL.md` 超过 24,000 字节会被 agy 截断，`doctor` 会提示，这时把只在某些情况才用到的移进按需读的文档。
- 个人席位配置：本机还没有个人席位文件时（位置见 `doctor` 的提示），按第 3 步的选择建好（不进 git，见 [seats.md](seats.md)）。
- 第 2 步用户同意的可选约定：拆开的登记处、`.gitattributes`、各目录的 README、画图约定。

已经接过的仓库只报当前文件与模板差异，用户同意才改，不覆盖已有配置。

完成标准：文件已提交，标签和 GitHub 设置已生效，PR 已开。

## 5. 自检和冒烟测试

1. 再运行自检命令。不通过的项按提示修好再跑，直到全部通过。
2. 用 `tickets.ts run --seat research` 派一个只读任务，任务写明不改仓库文件。确认五件事：认对角色、守住规则、能用 `gh`、汇报格式齐全、看不到设计负责人的技能（`run-spec`、`setup-run-spec`）。第一个 spec 会用到的席位和工作类型都这样派一次，权限用正式的那一档；「试跑」那次要真的从入口把产品运行起来，只读的档位跑不起来。
3. 告诉用户这两个技能固定在哪个版本、怎么升级：安装命令和注意事项在刚写的 `docs/agents/run-spec.md` 开头。

完成标准：自检全部通过，每个会用到的席位五项都有证据，试跑那次有运行的证据。

## 6. 建议第一个 spec

建议用第一个 spec 把流程完整走一遍（彩排），题目推荐"按本仓库的工具链移植护栏"：提交信息检查、注释位置检查、规则文档里的命令存在性检查。现成实现在 `JinhaoFang/agent-workflow` 的 `tools/`，按本仓库的工具链重写。

告诉用户接下来的输入：PR 合并后，`/grill-with-docs` 对齐 → 涉及界面的先做原型并确认（`run-spec` 的 `prototype.md`）→ `/to-spec` → `/to-tickets` → 开新会话说"你的角色是设计负责人，先读路线图，执行 spec #<号>"，不用再贴项目说明。执行会话想放在后台跑的，按 [optional.md](optional.md)「执行会话放在后台」。

完成标准：用户知道下一步输入什么。
