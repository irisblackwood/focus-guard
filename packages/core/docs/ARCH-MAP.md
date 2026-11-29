# 架构主图（长期规划基线）

> **状态**：权威 · 适用版本 3.5.4 · 最后核对 2026-11-29（版本路线补序 4.7 面板、4.6 扩到 3.6.7）

> 来源：人类提供的 `deepseek_mermaid_20261018_f03162.mermaid`（2026-10-18）。
> 本文件把它固化为**可核对的项目基线**：每一块都给出落地状态、代码锚点、缺口。
> 图见同目录 [`architecture-map.mermaid`](architecture-map.mermaid)。
>
> 维护纪律：新增/删除能力时**同时改本表**，不要只改代码。状态只有三档：已落地 / 部分 / 未做。

---

## 全景（自上而下）

```
L1 模型底座与画像干预
  ↓
L2 上下文策略与接入存活
  ↓
L3 动作拦截与动态工具暴露（FGA-PTC）
  ↓
L4 跨会话防污染与原生持久化
  ↓
L5 执法引擎与监察（含反规避）
  ↓
L6 处置结果与伪 RLHF 反馈闭环
  ↓（反馈回流 → L1 / L2）
```

---

## FG 工具链（2026-10-27 内置化，零依赖）

四个自研工具替代了此前"临时目录里跑第三方"的做法。**全部零依赖**（不装包、不进 `node_modules`），
判定逻辑抽到 `tools/lib/` 以便测试。`dependencies` 与 `devDependencies` 至今为空。

| 工具 | 替代谁 | 口径 | 现状数字 |
|---|---|---|---|
| `tools/lint.mjs` | `dsh-code-check`（ESLint fallback） | 5 条规则：死 import / 重复 import / `var` / 宽松相等 / `console` 留在母版或适配层。**不报** `curly`（本仓房规）、`== null`（惯用法）、空 catch（三级兜底） | 128 文件，54 条，**全在已封存 `hooks/`**；活跃层 0 条 |
| `tools/smells.mjs` | `dsh-refactor-insight` | 文件行数 400 / 函数行数 80 / 嵌套 5 层；源文件与测试文件**分开报**；**不报** `todo-density`（分不出"已申报"与"已遗忘"） | 源文件 **8 条** / 测试 5 条；头三名 `guard.mjs` 1169 行（封存）、`eligibility-gate.mjs` 639 行、`postProgress.mjs` 506 行 |
| `tools/health.mjs` | `brooks-lint` | 四维加权（房规 .25 / 结构 .30 / 测试 .25 / 口径 .20），扣分**不封顶**（每维扣满 70 为止，保底 30） | **93/100**，唯一扣分项是结构维（76 分） |
| `tools/mutate.mjs` | `@stryker-mutator/*`（按需） | 6 类算子 + **import 图选测试**；跑在**整仓临时副本**里（黑名单只排本机状态目录，新增顶层目录自动进），真实源码永不被改；变异前后各验一次基线；`--survey` 出全模块抽样分（`--jobs` 分片并行） | 单模块：`postProgress` 145 变异体 → 杀 41（28.3%）；`toolName` 2 个 → 1 杀 1 活（50%）。全表（2026-11-27）：**72 个可测模块，平均 61.8%**，688s @ jobs=8 |

三条共同纪律，都是踩出来的：

1. **闸门用债务上限（棘轮），不用"有问题就红"。** `--strict` 曾经是"有任何一条就 exit 1"，
   而存量 54 条房规 / 28 条结构问题短期清不到零 → 闸门**永远红** → 训练人忽略告警
   （`schema:verify` 上踩过同一个坑）。现为：房规只数活跃层（上限 0）、结构上限 **8**、健康分下限 **93**，只许降不许升。
2. **已封存代码的债务不算当前债务。** 54 条房规全在 `hooks/`（4.0 要废弃的挂脚本），
   算进健康分会重演 `dsh-code-check` 的 0/100。现在 src 层计分、`hooks/` 只报不计。
3. **工具的分数可能是假的，明细通常是真的。** 第三方评分先问"扣分项里有多少是本项目房规"；
   自己写的工具也一样——`mutate` 首次跑出 `toolName` 2/2 全杀，复跑变 0/2，
   真相是某次测试的残留状态偶发失败被算成"杀死"。现加了**循环后基线复验**，红就标"不可信"而不报数字。

---

## 状态总表

| 图块 | 条目 | 状态 | 代码锚点 / 缺口 |
|---|---|---|---|
| **P0** | 存活心跳（`status.json`） | 已 | `src/dsh/heartbeat.mjs:85`、`status.mjs:73` |
| **P0** | L4 隔离路由（workspace 哈希） | 已 | `src/memory/workspace.mjs`（`workspaceHash`：sha256(realpath) 前 16 位）|
| **P0** | 压缩监察留痕 | 已 | `src/dsh/compactionWatch.mjs:239` |
| **P0** | 审计沙箱（自证写入 / 隔离污染） | 已 | `tests/audit-isolation.mjs`、`src/core/audit-writer.mjs` |
| **L1** | 模型底座（DeepSeek Flash，MoE/字面执行） | 已 | 画像文件 `src/profiles/deepseek-flash.mjs` |
| **L1** | 画像包 · `evasionRisk: high` | 已 | 字段在五份画像（`src/profiles/*.mjs`，取值标 TODO(实测)）；解析**唯一真源** `src/core/profileLoader.mjs` 的 `approvalScopeOf()`：显式 `approvalGate.scope` 优先，否则 `low` → `irreversible`、`high`/缺省/非法 → `mutating`；`checkEligibility.profileScope()` 委托它，pre-execute 闸 `gateToolCall` 走同一入口；用例 `tests/profile.test.mjs` g1-g4（含「low 放行 publish、rm-rf 仍转人工」与「显式优先」） |
| **L1** | 画像包 · 相位对抗（A/B/C 变体破 KV 盲区） | 待 | 全仓 0 命中（`相位`）|
| **L1** | 画像包 · 神鬼缓冲垫（Nudge 重试 / 微创切除） | 待 | 全仓 0 命中（`Nudge`）|
| **L2** | 系统提示 / 示例池 / 严格模式 | 已 | `src/dsh/pipeline.mjs` 编排 + `src/dsh/guard/runtime.mjs` 的 `systemPromptListener` 注入（**rules + cost + fuse** 三段；熔断期间追加 `focus-guard-fuse`，文案在母版 `constants.FUSE_NOTICE`）。**2026-11-22 起卷宗段不再进 system**，改由 `fg_workspace` 工具按需拉取 |
| **L2** | 决策编排（画像 → 判定 → skipped 汇总） | 已 | `src/core/decisionEngine.mjs` 的 `decide()`；`adapters/dsh/eligibility-gate.mjs` 的 `applyOneEligibility` 已接入（2026-11-26），返回值带 skipped / profileId / profileSource，验收 `tests/integration.test.mjs` 的 b5。`gateToolCall` **不接入**：它是同步授权表校验，不进判定链 |
| **L2** | 澄清→计划→TDD→验证 | 部分 | 动笔闸 已（`guard/writing-gate.mjs` 的 `writingGateStage`）；方法论本体是自带技能 `skills/focus-plan`（2026-11-20 起不再依赖外部 superpowers），TDD/验证两段仍靠模型自觉 |
| **L2** | 宿主接入 ZCode / DSH | 已 | `hooks/hooks.json`（ZCode）+ `src/dsh/index.js`（DSH 原生）|
| **L2** | 心跳自证 / 模块就位（**按需自证 Lazy Liveness**，2026-10-19） | 已 | 心跳只写 `.focus-guard/status.json`（10s，不进 Prompt）；系统提示**不再注入** `focus-guard-degraded` 段。存活徽标 `[FG 存活 n/m]` 只在三处出现：pre-execute 返回 deny/ask 时追加（`index.js` 的 `withLivenessBadge`）、`fg_apply` 结果文本（`src/dsh/tools.mjs`）、压缩落定事件（`compactionWatch.mjs` 的 `noteLivenessEvent` → 下次徽标带 `事件: compaction`，一次性消费）|
| **L2** | 前缀审计（`prompt-prefix-shift`）+ 成本行按会话冻结 | 已 | `dsh/index.js` 的 `prefixObserverListener` 每步比对 `focus-guard-*` 段指纹，变化写审计、宿主段另记 `prompt-prefix-host`；`runtime.mjs` 的成本行同会话内恒定（峰谷切换不再重写 system 段）。验收 `tests/prefix-stability.test.mjs` |
| **L2/L5** | `FG_MODE=lite` 轻量模式 | 已 **开关** | `pipeline.mjs::isLiteMode`：环境变量 `FG_MODE` 或 `$DSH_HOME/focus-guard-mode.txt`（写 `lite`）；只留红线/硬校验/资格闸，跳过 L2 语义、L3 取证、写作/整读/价值/体积/污染五段。验收 `tests/lite-mode.test.mjs` |
| **L3** | 七道机械拦截点 | 已 | pre-execute 分层：红线 / SP 闸 / 整文件闸 / 硬校验 / 资格闸 / 体积闸 / 取证闸（`FG_MODE=lite` 时只留红线 / 硬校验 / 资格闸）|
| **L3** | XERJ 检索引擎（file:line / 降 token） | 已 | 整文件闸直接指向 `xerj search` / `xerj def` |
| **L3** | FGA · 默认只读 | 已 开关 | `FG_PTC_READONLY=1`：写类工具与变更型 shell 未授权即拦（`ptcReasonOf`）|
| **L3** | FGA · 隐藏高危工具 | 待 | schema 由宿主注入，FG 改不了；只能做"默认拒绝 + 按需解锁"（见上一条）|
| **L3** | FGA · 按需申请 `fg_apply` | 已 | `adapters/dsh/eligibility-gate.mjs`、工具注册 `src/dsh/tools.mjs` |
| **L3** | FGA · 静默秒批 / 合并出示 | 已 | 合并出示：原生待批队列 `pendingOf/notePending` + 批量 `tool="Bash,Write"`；秒批：`FG_PTC_AUTO_GRANT=1`（可逆类别自动批，不可逆仍人工）|
| **L3** | FGA · 人工闸门（文件审批） | 已 **默认开** | `rm-rf` 默认不自证自批：拦截即写 `.focus-guard/approvals/pending_request.json`（id = sha256(工具+命令) 前 12 位），理由带 `node packages/core/tools/focusguard.mjs approve <id>`；人类批准后下一轮消费放行**一次**（`core/approvals.mjs` / `tools/focusguard.mjs`）。逃生口 `FG_PTC_ALLOW_RM_RF=1`，扩展 `FG_PTC_STRICT_ALL=1` |
| **L3** | FGA · TTL 临时权限令牌 | 已 | `sweepGrants` + `TTL_MAX_MS`（turn 30min / task 4h / persist 24h）|
| **L3/L5** | 执行体按工具判（环境规则） | 已 | `core/env.mjs::shellIdForTool` + `preGuard.mjs::withToolShell`：`pwsh` 工具按 PowerShell 规则、`bash` 工具按 bash 规则；只覆盖本次判定，不污染会话指纹。验收 `tests/shell-and-retry.test.mjs`。**2026-11-28 补前置**：`seams/prompt-rules.mjs::execNotice` 把「闸门怎么判」写成 `focus-guard-env` 段注入（仅 win32，142 字），因为只拦不前置时同一条命令跨 8 个回合被拦 11 次 |
| **L4** | DSH 原生压缩栈 | 已 | 宿主 preset `compaction-basic`（窗口按宿主；web profile 阈值 **0.5**，desktop 用默认 **0.8**——2026-11-22 从 0.3 上调，0.3 太频繁压缩会把缓存反复打掉），FG 只监察 |
| **L4** | 卷宗哈希路由 + 按需拉取 | 已 | `workspace.mjs` 回合落账；hash 不符零注入。**2026-11-22 起不再自动进 system**：模型调 `fg_workspace` 时按 `sid` 渲染（交接快照仍只在换会话时出现） |
| **L4** | **记忆质量**（沉淀结论 / 冲突检测 / 引用计数 / 证据可校验） | **未竣工** | 机制在跑、内容不成器：`decisions` 自动落账**已于 2026-11-26 下架**（缺陷：抄的是人类指令首行，不是决策——实测 10 条 0 条是决策，多为问句/训话；现不写也不注入）、`next_action` 恒空；无冲突检测（后写覆盖前写且不留痕）、无引用计数、无证据校验；检索**明确不做**（§8.2 三条反证）。**卷宗只作线索，不作事实依据**——此口径已写进 `fg_workspace` 工具描述。缺口、下架登记与恢复条件见 [`MEMORY-4.5-PLAN.md`](MEMORY-4.5-PLAN.md) §〇/§八；挂里程碑，**无独立版本号** |
| **L4** | **跨会话快速交接**（2026-10-22） | 已 | `workspace.mjs` 的 `snapshot`（工具调用/被拦/KPI/委托，覆盖式、只存 FG 数得出的量）+ `shouldInjectHandoff()`（仅换会话时出现快照行）+ `renderWorkspaceSection(record,{sid})`；CLI `npm run handoff` 打印简报。**不推断"做到哪了"**。`renderWorkspaceSectionOnce` 冻结逻辑保留但生产已不调用 |
| **L5** | 无 `[文件:行号]` 打回 | 已 | `src/dsh/stopGuard.mjs` |
| **L5** | 体积刺客阻断（禁裸 cat 等） | 已 | `guard/volume.mjs` 体积三闸 + `guard/hardCheck.mjs` 硬校验 |
| **L5** | 高危操作拦截 | 已 | 红线 + 资格闸 + 语义层观察模式 |
| **L5** | 反规避 · 不可预测检查点 | 已 **默认开** | 抽查A：`RANDOM_AUDIT_EVERY`（确定性每 5 次全量审计，`postProgress.mjs:362`）。抽查B（2026-10-19 参数化）：独立参数 `FG_RANDOM_FUSE=1`（间隔 `[2,5]` 随机，`core/constants.mjs` 的 `RANDOM_FUSE_MIN/MAX`）或 `FG_RANDOM_FUSE_EVERY=N`（固定）；post-execute 只挂检查点（`postProgress.mjs:374`）。**2026-10-27 改：默认只留痕不打断**——pre-execute 第 3 层只清 `randomFusePending`，不再 deny（理由：拒一次必然多一次工具往返，而它不核对任何内容，理由原文就是"重试即放行"；实测 20 天 61 次全在 1 个长会话）。旧语义保留在 `FG_RANDOM_FUSE_BLOCK=1`（`guard/evidence.mjs` 的 `layer3Check`）。与抽查A 完全独立。**默认开**（2026-10-19 晚定；FG_RANDOM_FUSE=0 关闭） |
| **L5** | 反规避 · 意图预警（重复试探侦测） | 部分 | 停滞/无效调用计数存在（`stalledStreak`/`ineffCalls`），未做"意图"级预警 |
| **L5** | 反规避 · 状态一致性 | 已 | `STATE_GATE` + 熔断/降权单向读 guard 状态 |
| **L5** | 压缩监察 | 已 | 同 P0 |
| **L5** | 重复命令闸（失败重试） | 已 **默认开** | `guard/retryGuard.mjs`：同会话 `tool+参数哈希` 连续失败 ≥2 次后，第 3 次原样重试直接拒绝（审计 `retry-same-command`）；TTL 30 分钟 / 上限 256 条；`FG_RETRY_GUARD=0` 关闭。验收 `tests/shell-and-retry.test.mjs` |
| **L6** | 处置结果 allow / deny / ask / 注入记忆 | 已 | pipeline 决策 + `fg_appeal`（ask）+ workspace 注入 |
| **L6** | 伪 RLHF 闭环（反馈落盘 → A/B 验证） | 部分 | **半**：`bench:ab` / `bench:tasks` / `task-control` 能测 A/B 与成本；**回流台账已建** `docs/PROFILE-TUNING.md`（人工批准制：建议 → 人类批 → 改画像 → 再测；本轮实测可批改动 **0 条**，因 T2/T3 的校准指标采不到）。仍**不做**自动调参 |
| **L7** | 工作流：提方向 → 验可行 → 下需求 | 部分 | 指令级（`$DSH_HOME/AGENTS.md`），非代码强制 |
| **L7** | 元审查：L1 输出 / L2 日志 / L3 status | 已 | `npm run bench:decision`、`.focus-guard/AUDIT.log`、`status.mjs` |
| **K** | 知识输入层 | 已 | `docs/RULES.md`、`docs/archive/MASTER-PLAN-3.0.0.md`、技能库 |

---

## 缺口清单（按优先级）

> **新缺口怎么记**：照 [`RULES.md`](RULES.md) 第十五章之四（第九十二条）办理——限「分层自述的边界被代码违反且补丁有累积迹象」，
> 须标编排版本 + 写明「为什么现在不动」与「为什么仍要记」两条理由，记录不等于动手。
> 首例见 [`VERSION-PLAN.md`](VERSION-PLAN.md) §1.4 ③（协议层泄漏）。

| # | 缺口 | 影响 | 建议做法 |
|---|---|---|---|
| **P0-1** | ~~**临时目录残留**（2026-11-01 已修，含补②）~~ → 状态文件迁入 `stateDir()` 子目录 + 保留期 30→7 天 + **数量上限 500** + 测试断源 + **随机名独占创建 0o600 / 目录 0o700** | `%TEMP%` 根曾堆 11,856 个 `focus-guard-*`，资源管理器打开即卡死；`cleanStaleTemp` 每次会话启动要对 1.2 万个匹配项逐个 `statSync`；中间文件 `.<pid>.tmp` 可预测（CWE-377/59） | 已落地；验收＝`npm run check` 后 `%TEMP%` 根计数 **0**。详见 [`VERSION-PLAN.md`](VERSION-PLAN.md) §1.5② 与 §1.5②-补 |
| 1 | **FGA 默认只读 / 隐藏高危工具** | 每步固定前缀实测 **≈127k tokens（253 个工具）**——主图里唯一真正压 token 的一块 | 需宿主支持"按任务动态暴露工具"；FG 侧只能建议。落地前先用 `bench:ab` 记基线 |
| 2 | 画像包剩余两件（相位对抗 / Nudge 缓冲垫） | 影响"越狱抵抗"与重试成本，不影响主流程；`evasionRisk` **已接**（见状态表，取值未实测） | 相位对抗需要 KV 缓存盲区的测量手段，当前没有 → 记缺不做；Nudge 缓冲垫同理（先有测量再加机制）|
| 3 | 伪 RLHF 闭环缺的是**测量侧**，不是回流侧 | 回流台账（`docs/PROFILE-TUNING.md`）已建。**T2 已有数字缺判据**（`budget-extend` 19 行 / 3 会话，分母 53 会话 ≈ 5.7%，但"多高算偏紧"没有经验阈值）。**T3 的指标 2026-10-19 已补**：审计行带 `turn`/`step`（`src/dsh/traceMeta.mjs` + `core/audit-writer.mjs` provider），回合结束结算 `fuse-waste`（`bench:cost` 的 `fuseWaste`，按会话独立计数）；但历史 57 次熔断无元数据 → 仍需新会话样本 | T2：攒样本定判据；T3：等新会话真熔断后读 `fuseWaste.bySession`，样本够再谈调阈值。在此之前保持参数不动 |
| 4 | 反规避抽查B **默认开**，但**已不打断**（2026-10-27） | 原"每 2–5 次写操作拒一次"必然多一次工具往返，且不核对任何内容；现改为只留痕。手感变化已消失；`FG_RANDOM_FUSE=0` 可关，`FG_RANDOM_FUSE_BLOCK=1` 恢复旧"拒一次" | 按 `AUDIT.log` 的 `random-fuse` 行观察留痕密度；若确需时序干扰再开 `FG_RANDOM_FUSE_BLOCK` |
| 5 | **缺 3.0.8 面板基线**（2026-10-19 确认暂无数据） | 没有基线，L1/L6 的任何"优化了多少"都无法复算，只能写条件性结论 | 按 `AB-PROMPTS.md` P0 节采集：同 web profile、同 8 任务、每轮开新会话、被拦禁止重试，连跑 ≥5 次；只记面板六项 + session id + steps/denies，取中位数；判定口径必须能由「3 个面板数 + 1 个 session id + 1 个公式」复算。**2026-11-24 部分补上**：`npm run panel:baseline` 直接读会话日志的每请求 `usage`，输出 calls/uncached/cacheRead/output/hitRate/usd + 公式，可作离线基线；与 `dsh-context` 的面板数字交叉对账后即可收口 |
| 6 | ~~**质量门强度不可测 + 增补章 14 条未交代**~~ → **口径侧已归零；强度侧已能测（抽样）**（2026-10-27 二修） | **口径侧**：增补章 18 条逐条核实，5 条补映射、9 条进未机械化清单，`npm run quality:audit` 报 **0 未交代**。**强度侧**：已内置 `tools/mutate.mjs`（零依赖抽样变异），用 import 图选测试，不跑全量。**首次测得真实数字**：`dsh/postProgress.mjs` 145 个变异体 → 杀 41 / 存活 104（28.3%）；`dsh/toolName.mjs` 2 个 → 1 杀 1 活（50%），`zcodeToolName` 的工具名回退链只被间接覆盖。读法见缺口 #7 的说明：存活里混着等价变异体，**不可与 Stryker 覆盖率分数直接比** | 强度：`npm run mutate -- <模块>`（明细）、`npm run mutate:smoke`（1 秒冒烟）；完整度量仍用 `npm run quality:mutate`（Stryker，需联网拉包，`break: 80`）。**注意**：变异跑在整仓临时副本里（黑名单只排本机状态目录），真实源码永不被改；基线红或循环后变红一律判"不可信"而不报假分数 |
| 7 | **宿主缝仍承担判定（阶段 2 第三刀未做）**（2026-10-27 brooks 复核） | ~~`src/dsh/postProgress.mjs` 的 `postProgressListener` 单闭包 320 行，按段落堆放 7 个互不相干的职责~~ → **2026-10-27 已拆**：9 个命名函数，监听器 **320 → 46 行**（文件 427→502，涨的是签名与段落注释）。**仍欠**：① ~~`preExecuteListener` 400 行、9 个段落，同一个 Divergent Change~~ → **2026-10-27 第六批已拆**：`pipeline.mjs` 只留 106 行编排（`PRE_STAGES` 顺序表），实现分到 `guard/` 10 个模块；② 拆开只解决"一个函数多职责"，判定逻辑本身仍在宿主缝；③ `seams.mjs` 498 行仍是浅模块 | **`preExecuteListener` 暂不拆，风险不对称**：`postProgress` 拆坏 → 事后记账错，测试能抓；它拆坏 → **闸门变松**，而测试抓的是"该拦的没拦"，抓不住"不该放的放了"。拆它需先有"闸门强度"度量兜底 → **`npm run mutate` 已能给出该度量**（见缺口 #6），下一步是给 9 个闸门各跑一遍，拿到杀伤率再动。**先看 postProgress 的 104 个存活**：其中大量集中在 `sidOf`/`projDirOf`/`trackReadSet` 的 `&&`/`\|\|` 回退链——测试只断言"吐出的 reason"，不断言 state 记账（readSet / caseCache / scriptFiles）。这是拆 `preExecuteListener` 之前必须补的一层——**2026-10-27 第六批已按层拆完**（10 模块 / 106 行编排，`npm run check` 522/522） |
| 8 | **`dsh-code-check` 的评分对 FG 归零**（2026-10-27 实测） | 其线性模型 `100 − errors×8 − warnings×3 − …` 代入 681 warnings 得 0/100。归零唯一原因是 `curly` 586 条——FG 房规"单语句块不加大括号" vs ESLint 默认 `curly: all`。**是配置错配不是缺陷**，关掉后同批代码 95 warnings。该分数不能当质量门，只可取明细 | 若要引入，先在其 `eslint.fallback.config.mjs` 层把 `curly` 设 `off`、`eqeqeq` 设 `smart`、`globals` 补 `performance`；否则分数永远是 0，会重演"质量门没用" |
| 9 | **注入漂移（DRIFT）未修 + 缺冲突检测 + 条款没有「降级」档 + 「据」不可自动校验**（2026-11-01 由外部参照 `memory-brain` 得到解法形状） | ① 2026-10-27 实测 3 个真实会话中 **2 个 DRIFT**，同一会话中途 system 出现两个版本（`4cbe896a`）。② **没有"两条规则打架"的处理**——后写覆盖前写，且覆盖不留痕。③ 条款只有「已机械化 / 未机械化」二分，**没有"验不了但仍有用的降级档"**，只能选删或假装它还在。④ 第九十二条要求「验收可复跑」，但**没有代码检查它还成不成立**——引用文件被删、脚本改名，没人知道。⑤ `halfLifeOf` 算「文件多久没变」，**没有"这条前科被引用过几次"** | **抄 48 条**（`MEMORY-4.5-PLAN` §五·补：判据 7 / 参数 8 / 工程 9 / 开机包 10 / 注入 4 / 输出护栏 6 / 幂等 4）。优先两条：**C2 冲突检测**（三条件 + 反义词表，纯规则零依赖，已证明可行）与 **A4 evidence 自动校验**。**不接其运行时**：Python+SQLite 破零依赖，`SelfView.render()` 返回字符串＝push 撞单一注入层。**3D 脑 UI 可抄但 `cortex/*.bin` 是 CC BY-SA 3.0、不与 AGPL 兼容**，不能打包分发 |
| **10（P0）** | **无 python 宿主上「第 2 层判定失败 → 保守 ask」把全部 shell 锁死**（2026-11-20 安卓端实测，FG 3.5.2；**Windows 默认同样触发**） | 手机 DSH（`com.dsh.android`，无 python）里 `pwd` / `echo hi` / `ls` 全部返回 `the user rejected tool`；`dsh.log` 在同一分钟连续出现 `第2层判定失败，保守走审批：spawnSync python EACCES`（19:40:18/21/30/41）。Windows 默认不带 Python；即使存在 `WindowsApps\python.exe` 的 App Execution Alias，它只是商店跳转桩，exec 同样失败 → 同一路径。根因：`src/dsh/guard/risk.mjs:167` 捕获异常后无条件 `buildAsk`，而宿主审批策略为 `never` 时 ask 被自动拒绝——安全兜底成了全量阻断。高危红线（`rm -rf /`）本身拦截正确。**同时与「零依赖」的产品口径冲突**：`dependencies: {}` 但运行时实际需要 Python | **无解释器应降级为启发式**：`ENOENT`/`EACCES`（spawn 失败）与"判定出错"分开处理，前者直接走 `riskStage` 的规则层判据（现成启发式），只有规则层命中高危才 ask；更彻底的做法是把 `sentinel.py` 的判据重写成纯 JS 兜底（Python 只作增强），另补"无 python 环境"用例（Windows 最小镜像/Android）。**2026-11-20 已实现兜底**：`guard/risk.mjs` 的 `runSentinel` 在 spawn/解析失败时走 `riskOfHeuristic`（backend=`rules-js`），不再转 ask；验收见 `tests/sentinel-fallback.test.mjs`（PATH 空 / `FG_PYTHON` 指到 node / 管道进 shell 三例） |
| **11（P1）** | **ask 决策不落审计**：审批被拒时零 FG 痕迹（2026-11-20 安卓端实测） | `src/dsh/pipeline.mjs:112` 只对第 3 层 deny 调 `auditDeny`；`riskStage` 的 `buildAsk`（`guard/risk.mjs:168`）与观察模式未写审计。手机侧连续 92 步被拒后，`profiles/web/.focus-guard/AUDIT.log` **只有一行 startup**——模型看到 `user rejected tool`，FG 侧没有任何"我提过 ask"的证据 | 在返回 `{kind:'ask'}` 前写一行 `needApproval` 审计（trigger=`risk:<category>` / `judge_failed`，含命令摘要与 level），与 deny 行同表；验收＝制造一次 ask 后 `rg '"action":"needApproval"'` 能查到。**2026-11-21 已修**：`dsh/audit.mjs::auditAsk` 落 `needApproval`，`guard/risk.mjs` 的 `judge_failed` 与观察期 ask 都走它；验收 `tests/grant-covers-l2.test.mjs` |
| **12（P0）** | **`fg_apply` 授权不覆盖 L2 风险判官**：授权后 shell 仍被拒（2026-11-20 安卓端实测） | 手机侧 `fg_apply` 已返回「资格审核·通过，ttl=turn」，`dsh.log` 同刻仍是 `spawnSync python EACCES`；随后 `pwd` 仍返回 `the user rejected tool bash`。链路：`pipeline.mjs:74` 的 eligibility（L6）先放行，`pipeline.mjs:78` 的 `risk` 阶段不读 grants，照样 `buildAsk`——**授权闭环在 L2 断掉**。`riskStage` 的 ctx（`pipeline.mjs:105`）里没有 grants | `riskStage` 接 grants 查询：已授权/已豁免的工具直接跳过 ask（审计标 `granted`）；或用"授权覆盖到本次 exec"的同一凭据在 L2 判；验收＝`fg_apply` 后同一被拦命令两次内放行。**2026-11-21 已修**：`pipeline.mjs` 把 `ctx.granted`（`grantsFor(sid).has(tool)`）传给 `riskStage`，命中即跳过第 2 层；验收同上测试文件 |
| **13（P1）** | **`FG_PYTHON` 无解释器校验、L2 判官无禁用开关**（2026-11-20 安卓端实测） | `guard/risk.mjs:80-89` 只 `existsSync`，不校验是不是 Python；指到 `node` 时 `risk.mjs:120` 用 node 执行 `sentinel.py` → SyntaxError，`risk.mjs:166` 又转保守 ask——错误形式变了，阻断没变。且 FG 变量表没有关闭 L2 的开关；`FG_PYTHON` 在模块加载时读（`risk.mjs:89`），须在 harness 启动前设 | 启动时探测 `FG_PYTHON --version` 输出含 `Python`，否则回退并不缓存；不另设独立关判定开关——关判定统一由 `FG_MODE=lite` 承担。**2026-11-21 已修校验**：`guard/risk.mjs::looksLikePython` 跑一次 `--version`，指到 node 之类即回退；验收 `lite-mode.test.mjs` |

---

## 版本路线（2026-11-20 重排，2026-11-27 加密；执行清单见 [`VERSION-PLAN.md`](VERSION-PLAN.md) §1.1）

| 序 | 版本/批次 | 目标 | 状态 | 前置 |
|---|---|---|---|---|
| 0 | **3.3.1**（11-01） | 文档重置 D1/D3/D4/D6 + `docs/INDEX.md` + sessionScope 去重 + 回合出口 | 已推 GitHub（npm 未发）；tag/Release 11-17 补建 | 无 |
| 1 | **3.4.0 / 3.4.1**（11-11） | 收口批 55 条（卷宗转义 / 前缀口径 / 文档与清单 / fg_env）+ 静态分析告警 | 已发三渠道；N1 / N2 / N4 仍未做 | 无 |
| 2 | **3.5.0 – 3.5.2**（11-17/18） | 更名（司会/Keepward）/ 脑壳资产 / 记忆沉淀 / 压缩损失度量；文档修正；去 postinstall | 已发 | 序 1 |
| 3 | **3.5.3**（11-26） | 台账生成化（`STATUS.md` / `MODULES.md`）+ 兼容声明挪 `engines.dsh` + 逐份核对权威文档 + 法典 v1.2；发版链路收敛（`release:status` / 判据修正） | 已发三渠道 | 序 2 |
| 4 | **3.5.4 – 3.5.9** | 测试债务六档（§1.7 + 任务拆解 §1.7.1，**42 条**）：先修变异尺子，再补零覆盖 / 守卫入口 / tools 裸奔 | **3.5.4 已收**（72 个可测模块、`risk` 3/3 全杀；耗时 688s 超判据，见待裁决；计划外补 `docs:refs` 闸，已进 `gate:fast`）；**下一动作是 3.5.5** | 序 3 |
| 4.5 | **3.6.0 – 3.6.2** | 清理三题（§1.9 + 任务拆解 §1.9.1，12 条）：影子模块上闸 / 元工作比例 / 价值验证 | 未开始；排在测试债务之后 | 序 4 |
| 4.6 | **3.6.3 – 3.6.7** | 法典未机械化 10 条（§1.10）：证据与账 / 会话与汇报 / 编排与验证 / 经验与提问；末档 3.6.7 补两份登记表（§1.10.1：环境变量 / npm 脚本） | 未开始；可拆散并入相邻档 | 序 4.5 |
| 4.7 | **3.7.0 – 3.7.2** | DSH 原生面板（§1.11）：只读面板（余额 / 状态 / 拦截账）→ 审批 UI（走 RPC，**不注册 tool**）→ 接管 `collect-panel` 手工抄数 | 未开始；前置是 `dsh.client` 能力实测（与序 5 同窗口跑） | 序 4.6 + 实测通过（三问任一为否即整体作废） |
| 5 | **4.0 P0 spike**（无版本号） | deny / `updatedInput` / turn-step 三件实测，失败也记录 | **逾期未做**（原定 3.4 起跑，改为排在 3.5.4 之后） | 无（不碰生产代码） |
| 6 | **4.0.0** | 废除外挂 Hook，内核迁 **MCP 常驻进程**（[`MCP-4.0-PLAN.md`](MCP-4.0-PLAN.md)） | 未开始 | 序 5 + 序 4 |
| 7 | **4.5** | 记忆独立 + 静态知识库索引 + 伪 RLHF；档 4 不排进 4.5 | 未开始 | 档 3 需先定「人格档存什么」 |

> **`PUBLISHED_MAX` = 3.5.3**；3.5.0 – 3.5.3 均已推齐 `main` / npm / Release。npm 最新即 `3.5.3`
> （`3.0.7` 及以前是 MIT，不可撤销）。
> **3.3.2 未独立发版**：原定两项，② 系统临时目录残留已于 11-01 落地（VERSION-PLAN §1.5②），
> ① 前缀稳定接线**已于 11-21 完成**（`prefixObserverListener` 为装配缝最外层，见 §1.5① 与
> `tests/prefix-stability.test.mjs`；2026-11-26 复查补上「顺序变化」证据与 LRU 淘汰）。
> **P0 表里依赖一直是「无」**：它是实测，不改生产代码，可与任何收口并行；「逾期」是排期没跟上，不是被阻塞。
> **C6 已撤出排期**（2026-11-11 实测：第 5 层语义探针在 DSH 真实路径上恒未注入，
> `modelSignal` 保持 `null`，影子判定没有可补跑的对象），见 VERSION-PLAN §1.6；
> **C9/C10**（相似干扰 / 巩固通道）登记在 4.5 · M3，见 §4.5.3；
> **C8**（条件重写）不排期：现状卷宗 1.4 KB，省的是毫秒不是 token，见 DESIGN-CONSTRAINTS 第十一节。
> 其余设计约束仍是「归属」不是排期，口径见 [`DESIGN-CONSTRAINTS.md`](../../../docs/DESIGN-CONSTRAINTS.md)。

## 待裁决（2026-11-27 建）

> 计划执行时会撞出「要不要改判据」这类问题。**改判据属于立法，执行者不许自行下调**——
> 所以它们必须有地方落，否则就变成「反正没人问，我先这么办」。
> 每条写四样：问题 / 选项 / 各自代价 / 卡住哪一档。裁掉一条就从表里删一条，不留「已处理」行。

| # | 问题 | 选项 | 代价 | 卡住 |
|---|---|---|---|---|
| 1 | `mutate:survey` 实测 **688s**，而 3.5.4 的判据写「一条命令 ≤5 分钟」 | ① 继续加并行度（8 路 → 12 路）<br>② 判据改「≤15 分钟、发版前跑一次」 | ① 20 核 8 路已近饱和，再往上抢 CPU 可能更慢<br>② 判据放宽，但它是发版前的一次性动作，不进提交链 | 3.5.4 的退出判据（其余 4 条已达标） |
| 2 | 4 个巨型文件拆不拆：`hooks/guard.mjs` 1179 行 / `eligibility-gate.mjs` 726 / `selftest.mjs` 516 / `postProgress.mjs` 489 | ① 拆<br>② 不拆 | ① 它们恰好改动频率最低，拆只增风险<br>② 结构异味长期挂着，但棘轮只许降不许升 | 3.5.9 第 7 条 |

## 成本事实（结论版；数字唯一源见 [BENCH.md](BENCH.md)「数据快照」）

> 2026-10-31（D4 数字单点）：本页不再复制 token/USD/p95 数字——同一标签曾在三处挂着不同值。
> 需要引用时去 BENCH.md 取数，那里每条都带日期与 session id（早期未记录的会标「未记录」）。

- **固定开销主要来自宿主工具 schema**（REA MCP 占大头），FG 自身固定开销只是几百 tok/步量级。
- **A/B 总量差异主要来自步数**，不能读成"FG 每步更贵"；真实便宜的是缓存读取单价（约为未缓存价的 1/50）。
- **工具面裁剪是配置变更**（关掉 `mcp-client-rea`），收益与 FG 版本无关；Lazy Liveness 在正常态节省 = 0。
- 恢复裁剪：`web` profile 的 `cordis.patch.yml` 取消三行注释 → 托盘退出并重启 Desktop。
