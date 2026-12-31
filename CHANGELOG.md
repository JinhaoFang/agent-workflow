# 更新日志

每个版本对应一个 `workflow-v<N>` 标签。升级要做的事见 [docs/upgrading.md](docs/upgrading.md)，每条改动的来由见[观察记录](docs/observations/README.md)。

## 未发布

- 修复：`land` 会把同一个文件搬两次，然后报“文件不存在”停下。
- 修复：派发日志超过约 5 亿字符时，`accept` 报错退出。
- 修正：接入说明漏了先运行 `/setup-matt-pocock-skills`；安装命令写明要装哪些技能、装给谁；`doctor` 不查登录，模板里原来说它会查。
- 文档：README 重写；更新日志、升级步骤、观察记录各自成篇；别人看不到的使用仓库改用代号。

## workflow-v8（2026-12-31）

按两个工程仓库十二月的真实使用改。[汇报](docs/reports/spec-85-trial-and-review-exit.html)

- **先试跑再审查**：每批工单合并后，先用真实数据从真实入口走一遍目标场景。
- **审查有出口**：问题要跑得出来才算，返工只复核自己的差异，没有新的严重问题就停。
- **先原型再拆工单**：新页面和大改版由用户看过能操作的原型，确认后才派发。
- **第一批就走通全程**：第一批工单里有一张很薄、但从头通到尾的。
- **进展页**：派发时在本机自动启动，几个仓库共用一个地址。
- `land` 可以一次收几张工单，只验证一次；挂住的派发自己结束；`run --ref` 在临时工作区里跑审查和试跑。
- 新增可选技能 `ui-design`，新增 `probe-tests`：随机改坏几处代码，看测试发现不发现。
- 脚本比 v7 多了三分之一。

## workflow-v7（2026-11-16）

只删不加。[汇报](docs/reports/spec-74-subtract.html)

- 删除 `watch` 和巡检席位、评分表的子代理用量和批量折叠、字符串 spec 号、`review --session`。
- 修复 `run` 不认绝对路径，`report-check` 在 GitHub Actions 上收尾不稳。

## workflow-v6（2026-11-15）

- 派发支持第四个框架 agy。[汇报](docs/reports/spec-50-agy-integration.html)
- 汇报改成可收起的目录加页签，用图比较时间和用量。[汇报](docs/reports/spec-51-report-v6.html)
- 评分表修正跨天、半途中断、只有主会话几种情况的统计。

## workflow-v5（2026-11-06）

- **角色和工具解绑**：按席位和工作类型配置框架与模型，自带派发层，支持 Codex、Claude Code、pi。[汇报](docs/reports/spec-22-agent-seats.html)
- 新增 `report-check` 和可选技能 `verification`。[汇报](docs/reports/spec-23-verification.html)
- 全流程核查后修正授权边界和统计口径；派发前的独立审查改由用户选择。[汇报](docs/reports/spec-16-workflow-v5.html)

## workflow-v4（2026-10-31）

从 video-studio 抽出后的第一版。[汇报](docs/reports/spec-2-workflow-v4.html)

- 规则收拢成五条思路。
- 测试分层：开发时只跑相关测试，合并时跑完整验证。
- 新增验证台账和评分表，汇报模板重做。

## 更早的版本

在 [video-studio](https://github.com/JinhaoFang/video-studio) 发布，同名标签两边都有，内容相同。

- **workflow-v3.1**（2026-10-31）：验证环境和验证排队，`accept` 核对提交，收尾时核对目标。[汇报](docs/reports/spec-94-workflow-v3-1.html)、[效果评估](docs/reports/workflow-v3-1-evaluation.html)
- **workflow-v3**（2026-10-29）：派发排队和续做，新增 `verify`、`pr-check`、`watch`、`review-spec`。[汇报](docs/reports/spec-77-workflow-v3.html)
- **workflow-v2**（2026-10-21）：`setup-run-spec` 读懂目标仓库后按模板生成角色文档。
- **workflow-v1**（2026-10-15）：第一个稳定版本。[执行技能](docs/reports/spec-17-run-spec.html)、[安装](docs/reports/spec-37-run-spec-install.html)、[脚本加固](docs/reports/spec-54-script-hardening.html)
