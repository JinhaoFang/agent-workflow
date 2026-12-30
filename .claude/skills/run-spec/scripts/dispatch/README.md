# 内置派发层

来源为 [LBEILC/DispatchDock v0.1.3](https://github.com/LBEILC/DispatchDock/tree/v0.1.3)，以已安装的同版本公共层和 Codex 适配器为移植底稿。上游 [LICENSE 原文](https://github.com/LBEILC/DispatchDock/blob/v0.1.3/LICENSE) 保存在本目录 `LICENSE`；移植文件头保留版权和 MIT 许可声明。

| 本文件 | 上游底稿 |
|---|---|
| `protocol.ts` | `lib/options.mjs` 的参数和任务生成、`lib/records.mjs`、`lib/progress.mjs` |
| `run.ts` | `lib/run.mjs` 的直接启动和生命周期 |
| `codex.ts` | `adapters/codex.mjs` |

兼容样本 `../fixtures/dispatchdock-0.1.3.json` 在修改派发入口前，用旧安装的 `run`、`taskDetails`、`command` 和假 Codex 录制；只归一化时间与绝对路径。测试只读此样本，不加载旧安装。`../fixtures/codex-success.jsonl` 取自新入口的真实只读派发，移除时间、替换会话 ID，供 CLI 回放。

入口为 `node .claude/skills/run-spec/scripts/dispatch-task.ts --help`。`tickets.ts dispatch` 自动调用这个随技能分发的入口，无需安装 DispatchDock。模型、强度未指定时仍交给框架默认，过渡期继续读取旧 `config.json` 的 Codex 设置和 `CODEX_*` 环境变量。全局登记的位置、`v:1` 及 start/spawned/interrupted/end 事件保持兼容，旧登记没有框架字段时视为 Codex；各框架分别计名额，`agents.<框架>.concurrency` 可配置上限，Codex 兼容 `codexConcurrency`。`tickets.ts slots` 按已配置或正在运行的框架展示派发和生效空余名额；仅 Codex 时沿用原输出，默认工具裁剪的 `review-spec` 不额外引入 Claude 名额。

未移植配置编辑器、Windows 查看窗口、监控软件托管/请求交接。派发直接由调用者持有进程，实时状态读进度文件；已有托管或旧安装的运行仍由原实现管理，照常计名额。旧安装及其配置不被修改。

## 挂住和优先级

`dispatch` 和 `run` 共用这项保护，不用改配置。`slots` 的「事件静默」从事件文件创建或最后写入算起；它是观察值，不等于挂住。四个框架在支持的系统上都单独建进程组，只将框架及其后代的 nice 值增加 5，不改变主工作区直接运行的 `verify`、`land`。

连续 **55 分钟**没有统一事件才开始查 CPU：两仓回放中 181 次成功派发最长静默 46.49 分钟，四段异常静默均超过 105 分钟。随后每分钟采样本组和可追溯后代。两次采样都没有可运行或不可中断 I/O 的成员，且期间合计用量**低于单核的 2%**，才向本组发 `SIGKILL`。在每秒 100 滴答的机器上，一分钟的分界是 120 滴答，允许框架有少量心跳。Linux 读 `/proc`，其余 POSIX 系统用支持累计子进程时间和亚秒精度的 `ps -S`；汇总自身和已回收子进程的 CPU，不要求成员名单相同。新事件重新计时。查不清不杀；没有 `nice` 时提示并按原优先级运行。Windows 不支持这里的组信号和 nice，照常派发，不自动判挂。

判挂后汇总和全局结束记录写 `failureReason: "hung"`，派发退出 1、打印续做命令，不自动重排。工单 worktree 原样保留，有未提交改动才提示 `--resume`。只等待远端、GPU 或网络且本机 CPU 用量很低的长任务仍可能被误判；持续耗 CPU 的死循环可能漏判。

派发进程收到 `SIGINT`、`SIGTERM` 或 `SIGHUP` 时，先登记 `interrupted`，再向框架进程组转发原信号；350 毫秒后仍在的原组补 `SIGKILL`，不写正常结束记录。工单 worktree 保留；`run --ref` 的临时工作区由外层回收。派发进程自身被 `SIGKILL` 时无法清理，存活的孤儿仍占名额。组长先退出时，只对仍有已知原成员的组发信号；主动离组的后代不受组信号约束。

## 适配器

`adapter.ts` 声明接口，保留原 `id`、`writesReport`、`detect`、`command`、`mapLine`、`failureHint`。`command` 返回数组与 stdin，公共层固定 `shell:false`。逐行映射仍只产生统一事件，公共层补 `v/seq/at`，只通过 `formatProgress` 写进度，不解析框架事件。stdout JSON 补 `_at`，stderr 原样保留。

新增成员：

| 成员 | 用途 |
|---|---|
| `label` | 进度起止行的框架名称；Codex 文字保持不变 |
| `isConcurrencyLimit(output)` | 判断滚动输出是否含可重排的并发超限；派发失败时才重排。Codex 识别 `Concurrency limit exceeded`；agy 识别并发超限、HTTP 429 和短时限流，配额耗尽直接失败；Claude、pi 暂无已知样本，返回 `false` |
| `restrictedCommand({root,prompt,settings,detection,env})` | 可选的受限调用，只给文件读取工具；未提供时拒绝启动，可用框架提示从登记中筛选并取 `label` |
| `outcome({code,failed,events,settings,root})` | 适配器决定 `success`，统一 `usage:{input,cached,output}` 与 `actualModel/actualEffort`；未知为 `null`，不猜配置即实际值 |
| `isolationArgs()` | 生成显式隔离参数；Codex 按名称禁用两项技能，保留其他技能 |
| `permissions` | 将 `read-only/workspace-write/full` 映射为框架参数数组，`loss` 为中文损失说明或 `null`；供后续 doctor 展示 |

`SeatSettings` 承载 `seat/workType/agent/model/effort/permission`，并保留 Codex 的 `tier/path`；新增 `sources` 保存逐字段来源、`fallbackReason` 保存工作类型回落原因，两项写入同名汇总及全局 start/end 登记。`settings.ts` 统一解析四个席位、用户 `seats.json`、仓库 `seats/agents/workTypes`、兼容环境及命令覆盖，字段和优先级见 setup-run-spec 的 `run-spec.md`。`tickets dispatch` 通过内部 `--settings <JSON>` 把已解析值传到工单 worktree，避免用 worktree 的旧仓库配置再次解析。

`adapters.ts` 是适配器登记处；接入框架时在这里登记。`agentNames()` 从登记实时取得框架名称，席位配置、框架配置及内部设置校验共用，不另维护名单；未登记的名称在配置解析时拒绝。`doctor` 直接取适配器的 `permissions` 显示参数、损失及只读限制，不复制权限表；安装探测调用同一适配器的 `detect`，与派发共用 `.cmd/.bat` 包装及 Node 入口解析，版本输出为空时按适配器结果判断可用并显示“版本未知”。

`codexSandbox` 是可选兼容项：配置时仍校验 `read-only/workspace-write/danger-full-access`，仅作为 Codex 工程席位的默认权限，显式席位权限优先。省略时在仓库 `docs/agents/run-spec.json` 或用户 `$XDG_CONFIG_HOME/agent-workflow/seats.json`（默认 `~/.config/agent-workflow/seats.json`）的 `seats.engineering.default.permission` 配置工程权限；两处都未提供时，`dispatch --dry-run` 和 `doctor` 以 2 退出并指出位置，不回落到旧 DispatchDock 沙箱或内置写权限。显式命令权限及非空 `CODEX_SANDBOX` 环境覆盖继续生效。

`doctor` 的技能隔离检查逐个列出已配置席位所用框架，要求适配器提供 `isolationArgs()` 及非空隔离参数；缺少时报失败。`run-spec`、`setup-run-spec` 可装在 `.claude/skills` 或共享的 `.agents/skills`，目录不再承担隔离判断；`review-spec` 沿用工具裁剪隔离。

`doctor` 另外对 `spec-review` 的每个实际配置检查 `restrictedCommand`，缺少时退出 1，列出当前支持的 `claude`、`pi`。个人席位文件不存在时提示可创建的绝对路径，继续检查。使用 agy 时，每组不同模型/强度分别通过 `--output-format json -p /model`、`/effort` 验证 `status:SUCCESS`、`command.data`、零耗时和零 Token；`/model` 返回的完整 ID 必须与配置一致，裸前缀即使被 CLI 自动补全也失败。根 `AGENTS.md`、`GEMINI.md` 及 `.claude/skills`、`.agents/skills` 已安装技能的 `SKILL.md` 超过 **24000 字节**时只提示截断风险，软链接别名按真实路径去重。

`tickets.ts run <任务文件|任务文字> --seat <席位> [--spec <S>] [--name <记录名>]` 在当前工作区执行，记录统一写主工作区 `.codex-runs`；覆盖参数见 `run --help`。`--spec <S>` 接受正整数 Issue 编号，逐份复用 `scorecard --record` 的精确关联存储，失败记录也保留关联；评分表将 `review` 席位归为“审查”，其余非规范命名的记录计为辅助派发，cleanup 沿用辅助原始证据保护。预览不启动模型、不写记录、清单、关联或 GitHub。已安装仓库无需迁移旧记录或配置。

`engineering`、`review`、`research` 与 `dispatch` 一样传 `--role engineering`，告知工程负责人角色和角色文档；角色写入进度头和全局 start 登记，预览也显示。`spec-review` 不告知角色。已安装仓库使用前三种席位时需有 `docs/roles/engineering.md`，沿用 `dispatch` 的角色文档约定。

`review` 列表的各项依次收到相同提示，记录名为 `<批次前缀>-<序号>-<框架>`；单项保留前缀本身。带 spec 的 review 默认前缀为 `review-<S>`，重名将整个前缀追加 `-2`、`-3`。原子创建的 `<前缀>.batch.json` 保存全部精确名，`review --record <前缀>` 按清单合计、逐份列出实际模型；缺失或失败仍保留已知用量并注明不完整。批次清单不作为额外派发计入评分表。

Codex 审查已有 `.json` 汇总而根会话缺失时，仍从根会话 ID 查找子代理及后代；根用量取汇总，后代用量取各自会话，保留已知合计并注明根会话缺失、合计不完整。

`review-spec` 读取 `spec-review` 席位。默认 Claude 的参数保持原样，只给 `Read,Glob,Grep`，关闭 MCP 与会话持久化；配置的路径、模型和强度生效，权限配置不能扩充工具。`seat-call.ts` 复用适配器检测、事件和成败用量；Claude 与 pi 均提供 `restrictedCommand`，只给文件读取工具。pi 使用 `read,grep,find,ls`，关闭扩展和 MCP，使用 `--no-session`；不运行技能发现，不另加技能隔离开关，Claude 专有费用明细不可用。未提供受限调用的适配器拒绝启动；安装、调用失败、缺用量及拒绝提示取适配器 `label`，建议框架从提供受限调用的登记生成。Codex exec 的现有适配器无法保证同等工具集合，受限席位配置为 Codex 时以 2 拒绝启动，普通 research/review 派发照常支持 Codex。

Codex 以进程非零退出、`turn.failed`、顶层 `error` 或非配置警告的 item `error` 判失败。缺用量不等于失败，用量记 `null`；完整 `turn.completed` 用量按轮相加。实际模型/强度优先从原始事件或匹配 cwd/thread 的本机 Codex 会话中读取。技能开关依据 [Codex 官方技能文档](https://developers.openai.com/codex/skills)：`skills.config` 支持每项以 `name` 或绝对 `path` 作为唯一选择器，`enabled=false` 禁用。

Claude 使用 `claude -p --output-format stream-json --verbose`，任务经 stdin 传入，席位模型与强度分别传 `--model/--effort`；可执行路径沿用 `agents.claude.path`，支持原生程序或 Node 入口。启动关闭 MCP、会话持久化、hooks 和自动记忆，`--permission-prompts none` 自动拒绝无人回答的权限提示。按 [Claude 官方技能设置](https://code.claude.com/docs/en/skills#override-skill-visibility-from-settings) 传 `skillOverrides:{"run-spec":"off","setup-run-spec":"off"}`，同时隐藏名称并拒绝显式调用，其余技能保留；该设置适用于本技能的项目目录安装，不适用于插件技能。

| Claude 权限 | 参数 | 损失 |
|---|---|---|
| `read-only` | `--permission-mode plan --tools Read,Glob,Grep,Bash,Skill`，设置 `useAutoModeDuringPlan:false` | 保留只读 Bash（如固定点到 HEAD 的 `git diff`），无头 `--permission-prompts none` 下未放行 `gh` 等需审批命令，实测无法读 GitHub issue/PR；依赖框架的命令判断，没有操作系统只读沙箱，不开放写文件、退出 plan 或子代理工具 |
| `workspace-write` | `--permission-mode acceptEdits` | 自动批准文件编辑；其他操作仍可能拒绝，没有仅限工作区的操作系统沙箱 |
| `full` | `--permission-mode bypassPermissions` | 跳过权限确认，没有操作系统沙箱；宿主或托管策略仍可限制 |

Claude 的共享 `message.id` 文本分片按顺序拼接，工具开始和返回按 `tool_use.id/tool_use_id` 关联；`parent_tool_use_id` 非空的文本不进入汇报。最终主线程 `result` 必须为 `subtype:success/is_error:false`，同时进程退出 0，才算成功；缺最终结果或被信号打断都失败。用量只取最后一条主线程结果，不累加 assistant 分片中的重复占位用量：优先汇总 `modelUsage`（含子代理），缺失时读取 `usage`（仅主循环），两者均缺失则记 `null`。总输入为普通输入加缓存创建加缓存读取，`cached` 只计缓存读取，输出已含思考用量。实际模型优先取最后一条主线程 assistant 的响应模型，退回结果中唯一模型；不把启动选择当实际值。普通事件不提供实际强度，`actualEffort` 记 `null`。用量语义见 [Claude 官方用量文档](https://code.claude.com/docs/en/agent-sdk/cost-tracking)。

`../fixtures/claude-success.jsonl` 截自工单 #26 的 Claude Code 2.1.314 真实只读派发：保留消息分片、工具关联、最终结果和用量；移除时间、签名、会话标识和辅助字段，替换消息/工具 ID、根路径，并缩短源码读取结果。`../claude-dispatch.test.ts` 从 CLI 用假可执行文件回放，失败、子代理文本、重复事件、中断及缺失用量由同一样本受控变换。

pi 通过 `--mode json` 接收 stdin；`model` 原样传 `--model 提供商/模型`，`effort` 传 `--thinking`。只认 `message_end` 的完整 assistant 消息，不重复累计流式更新、`turn_end` 或 `agent_end` 的消息副本。输入总数为 `input + cacheRead + cacheWrite`，其中缓存为 `cacheRead`，输出为 `output`；任一消息缺字段或计数不合法，整次用量为 `null`。实际模型记作 assistant 的 `provider/model`，强度优先取 `thinkingLevel`，再取会话中的 `thinking_level_change`，未知保留 `null`。会话放在 `.codex-runs/<记录名>.pi-sessions/`，对应 `--session-dir`，无需到用户默认会话目录寻找。

pi 必须在最后一次自动工作之后收到 `agent_settled` 且 `aborted:false`、最后 assistant 正常 `stop`、进程退出 0 才可成功。自动重试的最终 `auto_retry_end success:true` 表示恢复，此前的失败消息和错误事件只记录过程；恢复之后仍有错误或重试失败则判失败。缺少结束事件、最后消息 `error/aborted/length`、最终重试失败或进程非零也都判失败。工具使用 `toolCallId` 关联开始与结束，bash 退出码只取 `result.structuredContent.exit_code`，缺少时记未知；可恢复的工具错误记录到进度，由模型继续完成任务，不直接判整次失败。协议以 [pi JSON 文档](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/json.md) 为准，本机核对版本为 1.5.0。

pi 先以无模型 RPC `get_commands` 取得原有技能及其文件路径，再通过 `--no-skills --skill <文件>…` 显式加载允许项，按名称排除 `run-spec`、`setup-run-spec`。保留默认目录、配置及已安装包的技能与重名优先级；无法读取有效清单时拒绝派发。清单探测使用同一 cwd、环境及本次 `--approve` 信任；不保存信任决定，不更改用户配置。探测加 `--offline --no-session`，未安装包的技能不在允许列表内，需提前安装。RPC 来自 [pi 命令文档](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc-commands.md#get_commands)，资源加载约定见 [技能文档](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/skills.md)。

pi 各权限均关闭扩展和 MCP，防止扩展重新加入屏蔽技能；可写与完全档保留默认内建工具。只读档启用 `read,grep,find,ls,bash`，由附加任务说明禁止写入。pi 没有系统沙箱：bash 及其子进程仍能写文件、访问网络或运行会生成缓存/报告的测试；可写档也无法限制在工作区内。这些损失保存在适配器 `permissions`，doctor 展示由后续工单统一处理。只读可以完成代码审查和不产生文件的复测；会写缓存或产物的复测需要另行授权可写权限。pi 自身启动可能初始化缓存及临时锁，工具的“只读”不承诺进程零写入。

pi 回放样本为 `../fixtures/pi-{success,model-error,tool-error,aborted}.jsonl`：成功取自本机 GLM 只读实测；其余来自本机 pi 连接本地受控 OpenAI 兼容服务，其中模型错误返回 HTTP 400，工具错误实际执行退出 3 的 Python 命令，中止通过 RPC `abort`。四种进程均退出 0；样本仅截取完整消息和生命周期、工具事件，移除时间、响应 ID、重复快照并归一化工作区及用户路径。缺用量、缺结束事件和恢复运行由假可执行文件基于真实样本生成，全部从 CLI 入口回放。

`../fixtures/pi-retry-{success,failed}.jsonl` 是上述真实样本的受控变换：将 `pi-model-error` 的 400 错误改为 503 服务暂不可用，保留失败 assistant 消息、用量和会话结构；将首个 `agent_end.willRetry` 改为 `true`，移走中间的 `agent_settled`，按 pi 1.5.0 的 `AgentSessionEvent` 和 `_prepareRetry/_handleAgentEvent/_handlePostAgentRun` 加入 `auto_retry_start`（`attempt/maxAttempts/delayMs/errorMessage`）与新的 `agent_start/turn_start`。成功样本接入 `pi-success` 的最后一条完整 assistant 消息，随后 `auto_retry_end success:true attempt:1`、`agent_end willRetry:false`、`agent_settled aborted:false`；失败样本重放两次失败响应，按 1、2 次重试计数增加延迟，耗尽后在 `agent_end willRetry:false` 后发出 `auto_retry_end success:false attempt:2 finalError`，最后同样 settled。两种假进程均退出 0；中止、截断、缺 settled、恢复后错误和进程非零由成功重试样本继续受控变换。

Antigravity CLI（`agy`，本机核对版本 1.5.9）接入 `engineering`、`review`、`research`，不提供 `restrictedCommand`。路径和并发复用 `agents.agy.path/concurrency`，环境覆盖为 `RUN_SPEC_AGY_CONCURRENCY`；`slots` 显示独立名额。启动参数为数组，`--model/--effort` 传席位值，任务经 stdin 传一行 `{"event":"user","message":{"content":"…"}}`，使用 `--input-format stream-json --output-format stream-json`，不传 `-p`，不使用会展开 `/plan` 的 `--mode plan`。

agy 从当前检出的 `.codex-runs/agy-isolation-<随机值>/` 启动。该目录仍位于当前检出，只包含本次技能副本、`.agents/skills.json` 和探测结果；从原 `.agents/skills`（包括共享软链接）复制其余完整技能目录，按目录名与正文名称排除 `run-spec`、`setup-run-spec`，再以顶层 `exclude:["run-spec","setup-run-spec"]` 防止继承重新加载（使用技能名原值，不加正则锚点）。agy 1.5.9 不发现软链接技能目录，故使用可删除的实体副本，保留相对脚本和参考文件。启动前用同一权限参数执行零配额 `/skills`：探测连不上服务时报连接错误；探测成功后才检查清单，列表无效、仍含屏蔽项或漏掉已复制技能时拒绝启动。其他仓库、全局及内置技能继续发现。适配器 `isolationArgs()` 同时提供 `--settings` 中的默认定向读取拒绝规则；`command()` 按原仓库根补齐两项技能在 `.agents/skills/<名称>/SKILL.md`、`.claude/skills/<名称>/SKILL.md` 的相对及绝对路径拒绝（本仓开发技能时要改 `scripts/**`，这部分读写保留），三档均合成一次传入。Windows 权限目标去掉盘符并将反斜杠转为正斜杠。规则在所有模式下按 `Deny > Ask > Allow` 生效，拒绝读取同时拒绝同路径的写文件工具访问；shell 和子进程仍无操作系统路径边界。仅传读取拒绝规则不会从 `/skills` 隐藏技能，不能替代清单隔离。启动桥 `agy-launch.ts` 改变 CLI 的发现起点，以 `--add-dir <原仓库根目录>` 保留工作区访问，并显式允许读取原仓库；提示要求从原仓库绝对路径读写和执行 git；结束时删除本次目录，原 `.agents` 和主工作区不改动。启动参数、起点及已验证技能名作为 `dispatch` 事件写原始日志和统一事件，便于核查。

| agy 权限 | 参数与约束 | 损失 |
|---|---|---|
| `read-only` | `--mode accept-edits`、`toolPermission:request-review`、`allowNonWorkspaceAccess:false`；允许仓库根 `read_file` 及下列命令正则，拒绝 `write_file(*)`、`mcp(*)`、`execute_url(*)`，附只读任务说明 | 没有操作系统只读沙箱；命令正则不验证全部参数，shell 参数、子进程、原生子代理/工作流、网络、CLI 缓存和会话仍可能写入；不是受限工具席位 |
| `workspace-write` | `--mode accept-edits`、`allowNonWorkspaceAccess:false`；无头模式显式放行仓库根 `write_file`、`read_file` 及 `command(*)`，拒绝 `mcp(*)`、`execute_url(*)` | 工程任务可编辑文件、运行测试与静态检查、执行 `git add/commit`；shell 和子进程没有操作系统工作区边界，仍可写工作区外 |
| `full` | `--dangerously-skip-permissions`，保留技能隔离和路径拒绝设置 | 跳过确认，无操作系统沙箱；显式技能文件拒绝仍生效 |

只读命令用跨平台 `command(regex:...)` 匹配命令自身或后跟水平空白参数（兼容 `.exe`）：`git diff/status/show/log/merge-base/rev-parse/branch/ls-files/blame/cat-file`（支持前置 `-C <路径>`、`--git-dir`、`--work-tree`、`--no-pager`/`-P`、`--no-optional-locks`，拒绝 `-c` 等配置注入）、`gh issue/pr view/list/diff/status`、`gh api --method GET`，以及 `rg`、`grep`、`find`、`ls`、`pwd`、`cat`、`head`、`tail`、`wc`、`stat`、`jq`。整行正则排除分号、管道、重定向、命令替换与换行等连接符；CLI 的逐词前缀匹配仍依赖其对各子命令的权限判断。此列表不校验每种参数，`find -exec/-delete`、`git branch` 写操作、`jq` 参数等仍须遵守只读任务约束；任务提示词会明确列出被拒形态并警告无头只读下被拒一次即中止回合。无头调用中未获批准的动作会软拒绝并写入 `denied_actions`，显式 `deny` 规则在 `--dangerously-skip-permissions` 下也会通过 `step_type:"tool", state:"ERROR"` 返回权限拒绝错误而不写入 `denied_actions`；两类拒绝即使进程退出 0 也一律判派发失败，可写档因此显式放行 `command(*)`。

agy 的 `init/step_update/result` 事件中，`agent_response.text_delta` 按 `step_index` 分别累加，每步的 `say` 只含自身文本；新命令和 `init` 清空累加状态。`result.response` 可能包含早先的过程发言，不能单独证明交付。进程退出 0、无顶层错误或权限拒绝、以 `result` 正常结束，且最后一步是带正文的 `agent_response:DONE`、`result.response` 也有正文，才算成功。正文至少含一个文字或数字，单个 `}` 不算。中途错误后符合以上条件且 `status:SUCCESS`、无终态错误，按恢复处理；保留 agy 1.5.9 自动重试后 `status:ERROR` 仍复述旧 `API error (attempt N):` 的兼容。结尾网络错误、缺最终回答或结果后仍有活动都失败。`step_type:"tool"` 的普通工具执行错误（如路径探查 `file does not exist`、编辑目标未命中、命令非零退出等非权限拦截的 `state:"ERROR"`）按 `kind:"tool"` 的 `phase:"end"` 记录（输出取 `tool.output ?? tool.error?.message ?? ""`），由模型自行处理，不计入模型错误步；但错误文本命中权限拦截特征（`permission check failed`、`Permission denied for <工具>(...)` 或 `Matches user-configured deny rule`）时发 `agy 权限拒绝：<错误消息>`，即使 `result.status` 为 `SUCCESS` 且 `denied_actions` 为空也强阻断判失败。只取最后一个 `result.usage`（累计计数），不重复累加步骤或流式分片；输入为 `input_tokens + cache_read_tokens`，缓存为 `cache_read_tokens`，输出为 `output_tokens`（已含思考 Token），缺字段或非法计数记 `null`。`init.model` 仅是启动选择，不当成实际模型；实际模型优先取响应字段，再查同会话 `transcript.jsonl` 的 `source:MODEL` 行。实际强度优先取响应明确字段，再取实际完整模型 ID 的标准档位后缀，未知保留 `null`，不读全局设置猜测。新增可选汇总字段 `sessionId/sessionPath` 保存会话与 `~/.gemini/antigravity-cli/brain/<会话号>/.system_generated/logs/transcript.jsonl`，进度也打印该路径。

`../fixtures/agy-success.jsonl` 来自本工单本机 agy 1.5.9 的最小只读真实流：只回复 OK，保留原始工具清单、文本分片、用量及结束事件；仅替换会话 ID 和工作区绝对路径。`../fixtures/agy-final-report.jsonl` 和 `agy-network-end.jsonl` 分别裁自 PathJX #406 的 `gh-450` 和 `gh-446`：保留错误步、最后回复分片、累计响应与终态，替换正文及会话号，省去工具参数、用量和时间。`../agy-adapter.test.ts` 经 CLI 假可执行文件回放；普通工具错误、工具权限拒绝、瞬时错误恢复与未恢复、模型错误、配额/短时限流、缺结果、未完成、缺用量、缓存和实际模型字段为受控变体，排队与重排走 `tickets.ts dispatch` 的真实临时 git 仓库。

同名 `.json` 与全局 end 记录保存席位、工作类型、框架、配置模型/强度、权限、成功与否、进程/派发退出码、统一用量、实际模型/强度。其余四种记录不变。验收、审查、评分表优先读此汇总；新记录用量缺失保持未知，旧记录继续用原日志/会话读取方式。清理和保护仍按原记录名规则，涵盖新增 `.json` 和已有旧文件。
