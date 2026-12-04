# 架构主图（长期规划基线）

> **状态**：权威 · 适用版本 3.5.4 · 最后核对 2026-12-04（版本路线全量重排 3.6→5.9：实验底座提前到 3.7.0、原 4.4 拆为 4.4 记忆独立与 4.7 反规避、原 4.5/4.6/4.7 依次改为 4.4/4.5/4.6）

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

### `tools/lint.mjs`（替代 `dsh-code-check`，ESLint 兜底）

- **口径**：5 条规则——死 import / 重复 import / `var` / 宽松相等 / `console` 留在母版或适配层。
- **不报**：`curly`（本仓房规）、`== null`（惯用法）、空 catch（三级兜底）。
- **现状**：294 文件 50 条，**全在已封存 `hooks/`**，活跃层 0 条。

### `tools/smells.mjs`（替代 `dsh-refactor-insight`）

- **口径**：文件 400 行 / 函数 80 行 / 嵌套 5 层；源文件与测试文件**分开报**。
- **封存层单列**：`hooks/guard.mjs` 进 `FROZEN` 清单——**不占活跃预算，但有行数基线，涨了就红**
  （`frozen-growth`）。剔出的是还款额度，不是账。别把「封存」读成「没重构过」：封的是**这个宿主的壳**，
  引擎一直在被重构——判定逻辑 10-08 起三次上收到中立母版 `src/core/`。但方向别搞反：
  `src/dsh/` 2026-10-07 就作为独立宿主壳存在，比母版抽取早一天，它不是 ZCode 壳的重构产物；
  那次拆分是**两个壳共有的判定同时上收**，两边同时受益。
  它仍在 `hooks.json` 六个事件上跑，剩下的 1179 行是宿主适配与编排，照样产生成本。
- **不报**：`todo-density`——分不出"已申报"与"已遗忘"。
- **现状**：源文件 **7 条** / 测试 8 条 / 封存 1 条（1179 行，基线持平）。头三名 `eligibility-gate.mjs` 766 行、`postProgress.mjs` 530 行、`selftest.mjs` 516 行。

### `tools/health.mjs`（替代 `brooks-lint`）

- **口径**：四维加权（房规 .25 / 结构 .30 / 测试 .25 / 口径 .20）；扣分不封顶，每维扣满 70 为止，保底 30。
- **现状**：**93/100**，唯一扣分项是结构维（76 分）。

### `tools/mutate.mjs`（按需替代 `@stryker-mutator/*`）

- **口径**：6 类算子 + 按 import 图选测试；变异前后各验一次基线。
- **隔离**：跑在整仓临时副本里（黑名单只排本机状态目录，新增顶层目录自动进），真实源码永不被改。
- **用法**：`--survey` 出全模块抽样分，`--jobs` 分片并行。
- **现状**：`postProgress` 145 变异体 → 杀 41（28.3%）；`toolName` 2 个 → 1 杀 1 活（50%）。
  全表（2026-11-27）：**72 个可测模块，平均 61.8%**，688s @ jobs=8。

三条共同纪律，都是踩出来的：

1. **闸门用债务上限（棘轮），不用"有问题就红"。** `--strict` 曾经是"有任何一条就 exit 1"，
   而存量 54 条房规 / 28 条结构问题短期清不到零 → 闸门**永远红** → 训练人忽略告警
   （`schema:verify` 上踩过同一个坑）。现为：房规只数活跃层（上限 0）、结构上限 **7**、健康分下限 **93**，只许降不许升。
2. **已封存代码的债务不算当前债务。** 50 条房规全在 `hooks/`（4.0 要废弃的挂脚本），
   算进健康分会重演 `dsh-code-check` 的 0/100。现在 src 层计分、`hooks/` 只报不计。
   结构异味同理：`guard.mjs` 1179 行自 2026-11-30 起退出活跃预算，但**不是免除**——
   它有自己的行数基线，涨一条就红。区别在于「谁欠谁」：它占着那 8 格，会让活跃层
   永远少 1 格还款额度、却一分债也还不掉（封存层不许改），那才是死锁；把它挪到
   独立的线上，活跃层的棘轮才转得动，它自己也还在被盯着。
3. **工具的分数可能是假的，明细通常是真的。** 第三方评分先问"扣分项里有多少是本项目房规"；
   自己写的工具也一样——`mutate` 首次跑出 `toolName` 2/2 全杀，复跑变 0/2，
   真相是某次测试的残留状态偶发失败被算成"杀死"。现加了**循环后基线复验**，红就标"不可信"而不报数字。

---

## 状态总表

> 一行一条：**条目 — 状态 · 落点**。落点只放文件与用例；判据、口径、来龙去脉进子项，一条不超过 150 字。
> 正表只回答「落地没有、在哪」，判断留给子项。按图块分组，41 条平铺时第 20 条和第 3 条看起来一样重要。

### P0 · 存活与沙箱

- 存活心跳（`status.json`）— 已 · `src/dsh/heartbeat.mjs:85`、`status.mjs:73`
- L4 隔离路由（workspace 哈希）— 已 · `src/memory/workspace.mjs`（`workspaceHash`：sha256(realpath) 前 16 位）
- 压缩监察留痕 — 已 · `src/dsh/compactionWatch.mjs:239`
- 审计沙箱（自证写入 / 隔离污染）— 已 · `tests/audit-isolation.mjs`、`src/core/audit-writer.mjs`

### L1 · 模型底座与画像

- 模型底座（DeepSeek Flash，MoE / 字面执行）— 已 · `src/profiles/deepseek-flash.mjs`
- 画像包 · `evasionRisk: high` — 已 · `src/profiles/*.mjs`（五份，取值标 TODO(实测)）
  - **解析**：唯一真源 `src/core/profileLoader.mjs` 的 `approvalScopeOf()`——显式 `approvalGate.scope` 优先；否则 `low` → `irreversible`、`high`/缺省/非法 → `mutating`。
  - **接线**：`checkEligibility.profileScope()` 委托它，pre-execute 闸 `gateToolCall` 走同一入口。
  - **用例**：`tests/profile.test.mjs` g1-g4，含「low 放行 publish、rm-rf 仍转人工」与「显式优先」。
- 画像包 · 相位对抗（A/B/C 变体破 KV 盲区）— 待 · 全仓 0 命中（`相位`）
- 画像包 · 神鬼缓冲垫（Nudge 重试 / 微创切除）— 待 · 全仓 0 命中（`Nudge`）

### L2 · 上下文与接入

- 系统提示 / 示例池 / 严格模式 — 已 · `src/dsh/pipeline.mjs` 编排 + `seams/runtime.mjs` 的 `systemPromptListener`
  - **注入三段**：rules + cost + fuse；熔断期间追加 `focus-guard-fuse`，文案在母版 `constants.FUSE_NOTICE`。
  - **2026-11-22 起**卷宗段不再进 system，改由 `fg_workspace` 工具按需拉取。
- 决策编排（画像 → 判定 → skipped 汇总）— 已 · `src/core/decisionEngine.mjs` 的 `decide()`
  - **接线**：`adapters/dsh/eligibility-gate.mjs` 的 `applyOneEligibility`（2026-11-26），返回值带 skipped / profileId / profileSource。
  - **验收**：`tests/integration.test.mjs` b5。
  - **例外**：`gateToolCall` 不接入——它是同步授权表校验，不进判定链。
- 澄清 → 计划 → TDD → 验证 — 部分 · 动笔闸已（`guard/writing-gate.mjs` 的 `writingGateStage`）
  - **本体**：自带技能 `skills/focus-plan`（2026-11-20 起不依赖外部 superpowers）；TDD / 验证两段仍靠模型自觉。
- 宿主接入 ZCode / DSH — 已 · `hooks/hooks.json`（ZCode）+ `src/dsh/index.js`（DSH 原生）
- 心跳自证 / 模块就位（按需自证 Lazy Liveness，2026-10-19）— 已 · `.focus-guard/status.json`（10s，不进 Prompt）
  - **不再注入** `focus-guard-degraded` 段。
  - **徽标只三处出现**：pre-execute 返回 deny/ask 时追加（`index.js` 的 `withLivenessBadge`）、`fg_apply` 结果文本（`src/dsh/tools.mjs`）。
  - **第三处**：压缩落定事件——`compactionWatch.mjs` 的 `noteLivenessEvent` 让下次徽标带 `事件: compaction`，一次性消费。
- 前缀审计（`prompt-prefix-shift`）+ 成本行按会话冻结 — 已 · `dsh/index.js` 的 `prefixObserverListener`
  - **做法**：每步比对 `focus-guard-*` 段指纹，变化写审计，宿主段另记 `prompt-prefix-host`；`runtime.mjs` 的成本行同会话内恒定（峰谷切换不再重写 system 段）。
  - **验收**：`tests/prefix-stability.test.mjs`。
- `FG_MODE=lite` 轻量模式 — 已 **开关** · `pipeline.mjs::isLiteMode`
  - **取值**：环境变量 `FG_MODE` 或 `$DSH_HOME/focus-guard-mode.txt`（写 `lite`）。
  - **只留**：红线 / 硬校验 / 资格闸；跳过 L2 语义、L3 取证、写作 / 整读 / 价值 / 体积 / 污染五段。
  - **验收**：`tests/lite-mode.test.mjs`。

### L3 · 动作拦截与工具暴露

- 七道机械拦截点 — 已 · pre-execute 分层：红线 / SP 闸 / 整文件闸 / 硬校验 / 资格闸 / 体积闸 / 取证闸
  - `FG_MODE=lite` 时只留红线 / 硬校验 / 资格闸。
- XERJ 检索引擎（file:line / 降 token）— 已 · 整文件闸直接指向 `xerj search` / `xerj def`
- FGA · 默认只读 — 已 开关 · `FG_PTC_READONLY=1`：写类工具与变更型 shell 未授权即拦（`ptcReasonOf`）
- FGA · 隐藏高危工具 — 待 · schema 由宿主注入，FG 改不了；只能做"默认拒绝 + 按需解锁"（见上一条）
- FGA · 按需申请 `fg_apply` — 已 · `adapters/dsh/eligibility-gate.mjs`、工具注册 `src/dsh/tools.mjs`
- FGA · 静默秒批 / 合并出示 — 已 · 合并出示：原生待批队列 `pendingOf/notePending` + 批量 `tool="Bash,Write"`
  - **秒批**：`FG_PTC_AUTO_GRANT=1`——可逆类别自动批，不可逆仍人工。
- FGA · 人工闸门（文件审批）— 已 **默认开** · 拦截即写 `.focus-guard/approvals/pending_request.json`
  - **id**：sha256(工具+命令) 前 12 位；理由带 `node packages/core/tools/focusguard.mjs approve <id>`。
  - **放行**：人类批准后下一轮消费，**只放行一次**（`core/approvals.mjs` / `tools/focusguard.mjs`）。
  - **逃生口**：`FG_PTC_ALLOW_RM_RF=1`，扩展 `FG_PTC_STRICT_ALL=1`。
- FGA · TTL 临时权限令牌 — 已 · `sweepGrants` + `TTL_MAX_MS`（turn 30min / task 4h / persist 24h）
- 执行体按工具判（环境规则）— 已 · `core/env.mjs::shellIdForTool` + `preGuard.mjs::withToolShell`
  - **规则**：`pwsh` 工具按 PowerShell 判、`bash` 工具按 bash 判；只覆盖本次判定，不污染会话指纹。验收 `tests/shell-and-retry.test.mjs`。
  - **2026-11-28 补前置**：`seams/prompt-rules.mjs::execNotice` 把「闸门怎么判」写成 `focus-guard-env` 段注入（仅 win32，142 字）——只拦不前置时，同一条命令跨 8 个回合被拦 11 次。

### L4 · 跨会话与持久化

- DSH 原生压缩栈 — 已 · 宿主 preset `compaction-basic`，FG 只监察
  - **窗口**：web profile 阈值 **0.5**，desktop 默认 **0.8**——2026-11-22 从 0.3 上调，0.3 太频繁压缩会把缓存反复打掉。
- 卷宗哈希路由 + 按需拉取 — 已 · `workspace.mjs` 回合落账；hash 不符零注入
  - **2026-11-22 起**不再自动进 system：模型调 `fg_workspace` 时按 `sid` 渲染（交接快照仍只在换会话时出现）。
- 记忆质量（沉淀结论 / 冲突检测 / 引用计数 / 证据可校验）— **未竣工** · 机制在跑、内容不成器
  - **已下架**：`decisions` 自动落账（2026-11-26）——抄的是人类指令首行，不是决策；实测 10 条 0 条是决策，多为问句 / 训话。现不写也不注入。
  - **仍空**：`next_action` 恒空；无冲突检测（后写覆盖前写且不留痕）、无引用计数、无证据校验。
  - **不做**：检索（8.2 节三条反证）。
  - **口径**：卷宗只作线索，不作事实依据——已写进 `fg_workspace` 工具描述。
  - **登记**：缺口、下架与恢复条件见 [`MEMORY-4.5-PLAN.md`](MEMORY-4.5-PLAN.md) 第〇节 / 第八节；挂里程碑，无独立版本号。
- 跨会话快速交接（2026-10-22）— 已 · `workspace.mjs` 的 `snapshot` + `shouldInjectHandoff()` + `renderWorkspaceSection(record,{sid})`
  - **快照存什么**：工具调用 / 被拦 / KPI / 委托，覆盖式，只存 FG 数得出的量；只在换会话时出现快照行。**不推断"做到哪了"**。
  - **CLI**：`npm run handoff` 打印简报。`renderWorkspaceSectionOnce` 冻结逻辑保留，生产已不调用。

### L5 · 执法与监察

- 无 `[文件:行号]` 打回 — 已 · `src/dsh/stopGuard.mjs`
- 体积刺客阻断（禁裸 cat 等）— 已 · `guard/volume.mjs` 体积三闸 + `guard/hardCheck.mjs` 硬校验
- 高危操作拦截 — 已 · 红线 + 资格闸 + 语义层观察模式
- 反规避 · 不可预测检查点 — 已 **默认开**
  - **抽查A**：`RANDOM_AUDIT_EVERY`，确定性每 5 次全量审计（`postProgress.mjs:362`）。
  - **抽查B**（2026-10-19 参数化）：`FG_RANDOM_FUSE=1`（间隔 `[2,5]` 随机，`core/constants.mjs` 的 `RANDOM_FUSE_MIN/MAX`）或 `FG_RANDOM_FUSE_EVERY=N`（固定）。与抽查A 完全独立。
  - **落点**：post-execute 只挂检查点（`postProgress.mjs:374`）。
  - **2026-10-27 改默认只留痕、不打断**：pre-execute 第 3 层只清 `randomFusePending`，不再 deny。
  - **理由**：拒一次必然多一次工具往返，而它不核对任何内容（原文"重试即放行"）；实测 20 天 61 次全在 1 个长会话。
  - **旧语义**：保留在 `FG_RANDOM_FUSE_BLOCK=1`（`guard/evidence.mjs` 的 `layer3Check`）。
  - **关**：`FG_RANDOM_FUSE=0`。
- 反规避 · 意图预警（重复试探侦测）— 部分 · 停滞 / 无效调用计数存在（`stalledStreak` / `ineffCalls`），未做"意图"级预警
- 反规避 · 状态一致性 — 已 · `STATE_GATE` + 熔断 / 降权单向读 guard 状态
- 压缩监察 — 已 · 同 P0
- 重复命令闸（失败重试）— 已 **默认开** · `guard/retryGuard.mjs`
  - **判据**：同会话 `tool+参数哈希` 连续失败 ≥2 次后，第 3 次原样重试直接拒绝（审计 `retry-same-command`）。
  - **参数**：TTL 30 分钟 / 上限 256 条；`FG_RETRY_GUARD=0` 关闭。验收 `tests/shell-and-retry.test.mjs`。

### L6 / L7 / K · 处置、工作流与输入

- 处置结果 allow / deny / ask / 注入记忆 — 已 · pipeline 决策 + `fg_appeal`（ask）+ workspace 注入
- 伪 RLHF 闭环（反馈落盘 → A/B 验证）— 部分
  - **能测**：`bench:ab` / `bench:tasks` / `task-control` 测 A/B 与成本；回流台账已建 `docs/PROFILE-TUNING.md`（建议 → 人类批 → 改画像 → 再测）。
  - **本轮**：可批改动 **0 条**，因 T2 / T3 的校准指标采不到。**不做**自动调参。
  - **不做**：自动调参。
- 工作流：提方向 → 验可行 → 下需求 — 部分 · 指令级（`$DSH_HOME/AGENTS.md`），非代码强制
- 元审查：L1 输出 / L2 日志 / L3 status — 已 · `npm run bench:decision`、`.focus-guard/AUDIT.log`、`status.mjs`
- 知识输入层 — 已 · `docs/RULES.md`、`docs/archive/MASTER-PLAN-3.0.0.md`、技能库

---

## 缺口清单（按优先级）

> **新缺口怎么记**：照 [`RULES.md`](RULES.md) 第十五章之四（第九十二条）办理——限「分层自述的边界被代码违反且补丁有累积迹象」，
> 须标编排版本 + 写明「为什么现在不动」与「为什么仍要记」两条理由，记录不等于动手。
> 首例见 [`VERSION-PLAN.md`](VERSION-PLAN.md) 1.4 节 ③（协议层泄漏）。
>
> **一条一块，四个字段**：缺口 / 影响 / 做法 / 状态。四列的表装不下这些内容——原来单格最长 900 字，
> 等于把段落塞进表格，横向扫不动也没法引用。

### P0-1 · 临时目录残留（2026-11-01 已修，含补②）

- **缺口**：状态文件迁入 `stateDir()` 子目录 + 保留期 30→7 天 + 数量上限 500 + 测试断源 + 随机名独占创建（文 0o600 / 目录 0o700）。
- **影响**：`%TEMP%` 根曾堆 11,856 个 `focus-guard-*`，资源管理器打开即卡死；`cleanStaleTemp` 每次会话启动要对 1.2 万个匹配项逐个 `statSync`。
- **影响**：中间文件 `.<pid>.tmp` 可预测（CWE-377/59）。
- **状态**：已落地；验收＝`npm run check` 后 `%TEMP%` 根计数 **0**。详见 `VERSION-PLAN.md` 1.5 节② 与 1.5 节②-补。

### 1 · FGA 默认只读 / 隐藏高危工具

- **影响**：每步固定前缀实测 **≈127k tokens（253 个工具）**——主图里唯一真正压 token 的一块。
- **做法**：需宿主支持"按任务动态暴露工具"，FG 侧只能建议。落地前先用 `bench:ab` 记基线。

### 2 · 画像包剩余两件（相位对抗 / Nudge 缓冲垫）

- **影响**：影响"越狱抵抗"与重试成本，不影响主流程；`evasionRisk` **已接**（见状态表，取值未实测）。
- **做法**：相位对抗需要 KV 缓存盲区的测量手段，当前没有 → 记缺不做；Nudge 缓冲垫同理（先有测量再加机制）。

### 3 · 伪 RLHF 闭环缺的是测量侧，不是回流侧

- **现状**：回流台账（`docs/PROFILE-TUNING.md`）已建。
- **T2**：已有数字缺判据——`budget-extend` 19 行 / 3 会话，分母 53 会话 ≈ 5.7%，但"多高算偏紧"没有经验阈值。
- **T3**：指标 2026-10-19 已补——审计行带 `turn`/`step`（`src/dsh/traceMeta.mjs` + `core/audit-writer.mjs` provider）。
- **T3 结算**：回合结束结算 `fuse-waste`（`bench:cost` 的 `fuseWaste`，按会话独立计数）；但历史 57 次熔断无元数据 → 仍需新会话样本。
- **做法**：T2 攒样本定判据；T3 等新会话真熔断后读 `fuseWaste.bySession`，样本够再谈调阈值。在此之前保持参数不动。

### 4 · 反规避抽查B 默认开，但已不打断（2026-10-27）

- **影响**：原"每 2–5 次写操作拒一次"必然多一次工具往返，且不核对任何内容；现改为只留痕，手感变化已消失。
- **开关**：`FG_RANDOM_FUSE=0` 可关，`FG_RANDOM_FUSE_BLOCK=1` 恢复旧"拒一次"。
- **做法**：按 `AUDIT.log` 的 `random-fuse` 行观察留痕密度；若确需时序干扰再开 `FG_RANDOM_FUSE_BLOCK`。

### 5 · 缺 3.0.8 面板基线（2026-10-19 确认暂无数据）

- **影响**：没有基线，L1/L6 的任何"优化了多少"都无法复算，只能写条件性结论。
- **做法**：按 `AB-PROMPTS.md` P0 节采集——同 web profile、同 8 任务、每轮开新会话、被拦禁止重试，连跑 ≥5 次；只记面板六项 + session id + steps/denies，取中位数。
- **判据**：必须能由「3 个面板数 + 1 个 session id + 1 个公式」复算。
- **2026-11-24 部分补上**：`npm run panel:baseline` 直接读会话日志的每请求 `usage`，输出 calls / uncached / cacheRead / output / hitRate / usd + 公式，可作离线基线。
- **收口条件**：与 `dsh-context` 的面板数字交叉对账。

### 6 · 质量门强度不可测 + 增补章 14 条未交代 → 两半都已收（2026-10-27 二修）

- **口径侧已归零**：增补章 18 条逐条核实，5 条补映射、9 条进未机械化清单，`npm run quality:audit` 报 **0 未交代**。
- **强度侧已能测（抽样）**：内置 `tools/mutate.mjs`（零依赖抽样变异），用 import 图选测试，不跑全量。
- **首次测得真实数字**：`dsh/postProgress.mjs` 145 个变异体 → 杀 41 / 存活 104（28.3%）；`dsh/toolName.mjs` 2 个 → 1 杀 1 活（50%），`zcodeToolName` 的工具名回退链只被间接覆盖。
- **读法**：存活里混着等价变异体，**不可与 Stryker 覆盖率分数直接比**（见缺口 7 的说明）。
- **做法**：`npm run mutate -- <模块>` 出明细，`npm run mutate:smoke` 1 秒冒烟；完整度量仍用 `npm run quality:mutate`（Stryker，需联网拉包，`break: 80`）。
- **注意**：变异跑在整仓临时副本里（黑名单只排本机状态目录），真实源码永不被改；基线红或循环后变红一律判"不可信"而不报假分数。

### 7 · 宿主缝仍承担判定（阶段 2 第三刀未做，2026-10-27 brooks 复核）

- **已拆**：`postProgressListener` 单闭包 320 行 → 9 个命名函数，监听器 **320 → 46 行**（文件 427→502，涨的是签名与段落注释）。
- **已拆**：`preExecuteListener` 400 行 / 9 段落 → `pipeline.mjs` 只留 106 行编排（`PRE_STAGES` 顺序表），实现分到 `guard/` 10 个模块。
- **仍欠**：拆开只解决"一个函数多职责"，判定逻辑本身仍在宿主缝；`seams.mjs` 498 行仍是浅模块。
- **为什么暂不拆 `preExecuteListener`**：风险不对称——`postProgress` 拆坏是事后记账错，测试能抓；它拆坏是**闸门变松**，而测试抓的是"该拦的没拦"，抓不住"不该放的放了"。
- **前置**：拆它需先有"闸门强度"度量兜底。`npm run mutate` 已能给出该度量（缺口 6），下一步是给 9 个闸门各跑一遍，拿到杀伤率再动。
- **先看 postProgress 的 104 个存活**：大量集中在 `sidOf`/`projDirOf`/`trackReadSet` 的 `&&`/`||` 回退链——测试只断言"吐出的 reason"，不断言 state 记账（readSet / caseCache / scriptFiles）。
- **这是拆 `preExecuteListener` 之前必须补的一层**（2026-10-27 第六批已按层拆完，10 模块 / 106 行编排，`npm run check` 522/522）。

### 8 · `dsh-code-check` 的评分对 FG 归零（2026-10-27 实测）

- **现象**：其线性模型 `100 − errors×8 − warnings×3 − …` 代入 681 warnings 得 0/100。
- **根因**：归零唯一原因是 `curly` 586 条——FG 房规"单语句块不加大括号" vs ESLint 默认 `curly: all`。**是配置错配不是缺陷**，关掉后同批代码 95 warnings。
- **做法**：该分数不能当质量门，只可取明细。若要引入，先在其 `eslint.fallback.config.mjs` 层把 `curly` 设 `off`、`eqeqeq` 设 `smart`、`globals` 补 `performance`；否则分数永远是 0，会重演"质量门没用"。

### 9 · 注入漂移（DRIFT）未修 + 缺冲突检测 + 条款没有「降级」档 + 「据」不可自动校验

- **起因**：2026-11-01 由外部参照 `memory-brain` 得到解法形状。
- **① DRIFT**：2026-10-27 实测 3 个真实会话中 **2 个 DRIFT**，同一会话中途 system 出现两个版本（`4cbe896a`）。
- **② 无冲突检测**：没有"两条规则打架"的处理——后写覆盖前写，且覆盖不留痕。
- **③ 无降级档**：条款只有「已机械化 / 未机械化」二分，没有"验不了但仍有用的降级档"，只能选删或假装它还在。
- **④ 引用不可复跑**：第九十二条要求「验收可复跑」，但没有代码检查它还成不成立——引用文件被删、脚本改名，没人知道。
- **⑤ 引用计数**：`halfLifeOf` 算「文件多久没变」，没有"这条前科被引用过几次"。
- **做法**：抄 48 条（`MEMORY-4.5-PLAN` 第五节·补：判据 7 / 参数 8 / 工程 9 / 开机包 10 / 注入 4 / 输出护栏 6 / 幂等 4）。
- **优先两条**：**C2 冲突检测**（三条件 + 反义词表，纯规则零依赖，已证明可行）与 **A4 evidence 自动校验**。
- **边界**：不接其运行时——Python + SQLite 破零依赖，`SelfView.render()` 返回字符串＝push 撞单一注入层；3D 脑 UI 可抄，但 `cortex/*.bin` 是 CC BY-SA 3.0、不与 AGPL 兼容，不能打包分发。

### 10（P0）· 无 python 宿主上「第 2 层判定失败 → 保守 ask」把全部 shell 锁死

- **实测**：2026-11-20 安卓端（FG 3.5.2），**Windows 默认同样触发**。
- **现象**：手机 DSH（`com.dsh.android`，无 python）里 `pwd` / `echo hi` / `ls` 全部返回 `the user rejected tool`。
- **日志**：`dsh.log` 同一分钟连续出现 `第2层判定失败，保守走审批：spawnSync python EACCES`（19:40:18/21/30/41）。
- **为什么 Windows 也中**：默认不带 Python；即使存在 `WindowsApps\python.exe` 的 App Execution Alias，它只是商店跳转桩，exec 同样失败 → 同一路径。
- **根因**：`src/dsh/guard/risk.mjs:167` 捕获异常后无条件 `buildAsk`，而宿主审批策略为 `never` 时 ask 被自动拒绝——安全兜底成了全量阻断。高危红线（`rm -rf /`）本身拦截正确。
- **口径冲突**：与「零依赖」相冲——`dependencies: {}` 但运行时实际需要 Python。
- **做法**：`ENOENT`/`EACCES`（spawn 失败）与"判定出错"分开处理，前者直接走 `riskStage` 的规则层判据（现成启发式），只有规则层命中高危才 ask。
- **更彻底**：把 `sentinel.py` 判据重写成纯 JS 兜底（Python 只作增强），另补"无 python 环境"用例（Windows 最小镜像 / Android）。
- **状态**：2026-11-20 已实现兜底——`guard/risk.mjs` 的 `runSentinel` 在 spawn / 解析失败时走 `scoreRiskHeuristic`（backend=`rules-js`），不再转 ask。
- **验收**：`tests/sentinel-fallback.test.mjs`（PATH 空 / `FG_PYTHON` 指到 node / 管道进 shell 三例）。
- **状态（2026-12-03）**：已按「更彻底」那一条落地——默认调用链改走 `scoreRiskHeuristic`，
  `FG_SENTINEL=1` 才 spawn Python。起因是两张表已分叉（`sentinel.py` 停在 10-07 的权重上，
  JS 侧 10-18 分级重构没同步，同一条 `shutil.rmtree` 两边判 0.6 / 0.9），
  `sentinel.py` 的规则表现已按 JS 补齐，两边由 `tests/sentinel-parity.test.mjs` 锁一致。
  副作用：risk 段从 272ms/次（Python 冷启动）降到进程内调用。

### 11（P1）· ask 决策不落审计：审批被拒时零 FG 痕迹

- **实测**：2026-11-20 安卓端。
- **现象**：`src/dsh/pipeline.mjs:112` 只对第 3 层 deny 调 `auditDeny`；`riskStage` 的 `buildAsk`（`guard/risk.mjs:168`）与观察模式未写审计。
- **证据**：手机侧连续 92 步被拒后，`profiles/web/.focus-guard/AUDIT.log` **只有一行 startup**——模型看到 `user rejected tool`，FG 侧没有任何"我提过 ask"的证据。
- **做法**：在返回 `{kind:'ask'}` 前写一行 `needApproval` 审计（trigger=`risk:<category>` / `judge_failed`，含命令摘要与 level），与 deny 行同表。
- **验收**：制造一次 ask 后 `rg '"action":"needApproval"'` 能查到。
- **状态**：2026-11-21 已修——`dsh/audit.mjs::auditAsk` 落 `needApproval`，`guard/risk.mjs` 的 `judge_failed` 与观察期 ask 都走它；验收 `tests/grant-covers-l2.test.mjs`。

### 12（P0）· `fg_apply` 授权不覆盖 L2 风险判官：授权后 shell 仍被拒

- **实测**：2026-11-20 安卓端。
- **现象**：`fg_apply` 已返回「资格审核·通过，ttl=turn」，`dsh.log` 同刻仍是 `spawnSync python EACCES`；随后 `pwd` 仍返回 `the user rejected tool bash`。
- **链路**：`pipeline.mjs:74` 的 eligibility（L6）先放行，`pipeline.mjs:78` 的 `risk` 阶段不读 grants，照样 `buildAsk`——**授权闭环在 L2 断掉**。
- **缺口位置**：`riskStage` 的 ctx（`pipeline.mjs:105`）里没有 grants。
- **做法**：`riskStage` 接 grants 查询——已授权 / 已豁免的工具直接跳过 ask（审计标 `granted`）；或用"授权覆盖到本次 exec"的同一凭据在 L2 判；验收＝`fg_apply` 后同一被拦命令两次内放行。
- **状态**：2026-11-21 已修——`pipeline.mjs` 把 `ctx.granted`（`grantsFor(sid).has(tool)`）传给 `riskStage`，命中即跳过第 2 层；验收同上测试文件。

### 13（P1）· `FG_PYTHON` 无解释器校验、L2 判官无禁用开关

- **实测**：2026-11-20 安卓端。
- **现象**：`guard/risk.mjs:80-89` 只 `existsSync`，不校验是不是 Python；指到 `node` 时 `risk.mjs:120` 用 node 执行 `sentinel.py` → SyntaxError。
- **后果**：`risk.mjs:166` 又转保守 ask——错误形式变了，阻断没变。
- **另一处**：FG 变量表没有关闭 L2 的开关；`FG_PYTHON` 在模块加载时读（`risk.mjs:89`），须在 harness 启动前设。
- **做法**：启动时探测 `FG_PYTHON --version` 输出含 `Python`，否则回退并不缓存；不另设独立关判定开关——关判定统一由 `FG_MODE=lite` 承担。
- **状态**：2026-11-21 已修校验——`guard/risk.mjs::looksLikePython` 跑一次 `--version`，指到 node 之类即回退；验收 `lite-mode.test.mjs`。

---

## 版本路线（2026-11-20 重排，2026-11-27 加细，2026-12-02 全量重排；执行清单见 [`VERSION-PLAN.md`](VERSION-PLAN.md) 0.2 节）

| 序 | 版本/批次 | 目标 | 状态 | 前置 |
|---|---|---|---|---|
| 0 | **3.3.1**（11-01） | 文档重置 D1/D3/D4/D6 + `docs/INDEX.md` + sessionScope 去重 + 回合出口 | 已推 GitHub（npm 未发）；tag/Release 11-17 补建 | 无 |
| 1 | **3.4.0 / 3.4.1**（11-11） | 收口批 55 条（卷宗转义 / 前缀口径 / 文档与清单 / fg_env）+ 静态分析告警 | 已发三渠道；N1 / N2 / N4 仍未做 | 无 |
| 2 | **3.5.0 – 3.5.2**（11-17/18） | 更名（司会/Keepward）/ 脑壳资产 / 记忆沉淀 / 压缩损失度量；文档修正；去 postinstall | 已发 | 序 1 |
| 3 | **3.5.3**（11-26） | 台账生成化（`STATUS.md` / `MODULES.md`）+ 兼容声明挪 `engines.dsh` + 逐份核对权威文档 + 法典 v1.2；发版链路收敛（`release:status` / 判据修正） | 已发三渠道 | 序 2 |
| 4 | **3.5.4 – 3.5.6** | 测试债务三档（1.7 节 + 任务拆解 1.7.1 节，**42 条**，5/18/19）：先修变异尺子，再补测试三件与清存量 | **3.5.4 已发三渠道**（11-30）；下一动作是 3.5.5 | 序 3 |
| 4.5 | **3.6.0** | 清理三题（1.9 节 + 任务拆解 1.9.1 节，12 条）：影子模块上闸 / 元工作比例 / 价值验证 | 未开始；排在测试债务之后 | 序 4 |
| 4.6 | **3.6.1** | 法典未机械化（1.10 节）+ **三份登记表**（1.10.1 节，含缺陷台账与 `defects:gate`）+ `reasoningWatch` 引擎（1.11 节），合计**二十条**（2026-12-02 从 4.7 回流 77 / 81 / 35(二)，同日补第三份与自评口径） | 未开始；原 4.7/4.8 两档已并入 | 序 4.5 |
| 4.7 | **3.7.0** | 实验底座（`wip/exp-lab-*` 的 EXP-PLAN 第三节，13 条）：token 真值 / 追加式台账（含 `expType`）/ 汇总器 / 预算闸 / 夹具分区 / 变更点标注 / 耗时分层 / 回归闸 / 有效无效分账 / 结构自述 / 只读回放器 / 联想层观测 / 参数登记表 | 未开始；2026-12-02 从 3.7.3 提前到面板之前，同日补五条；**交付须过缺陷门**（`RELEASE-POLICY` 第五节，见 VERSION-PLAN 0.2.13） | 序 4.6 |
| 4.8 | **3.7.1 – 3.7.3** | DSH 原生面板（1.12 节）：只读面板（余额 / 状态 / 拦截账）→ 审批 UI（走 RPC，**不注册 tool**）→ 接管 `collect-panel` 手工抄数 | 未开始；前置是 `dsh.client` 能力实测（与序 5 同窗口跑） | 序 4.7 + 实测通过（三问任一为否即整体作废） |
| 5 | ~~**4.0 P0 spike**~~（无版本号） | deny / `updatedInput` / turn-step 三件实测，失败也记录 | **已并入 3.8.0**（2026-11-30 重排） | 无（不碰生产代码） |
| 6 | **4.0.0** | 废除外挂 Hook，内核迁 **MCP 常驻进程**（[`MCP-4.0-PLAN.md`](MCP-4.0-PLAN.md)）；第 25 条冻结判定基线 | 未开始 | 3.8.0 结论 + 序 4 |
| 6.1 | **4.1.0** | 旧壳退役与**判定口径收口**（VERSION-PLAN 1.16.1 节，17 条）：删封存壳、映射表重写；阈值可达、三表归一、发布改先验后放、批准不扩权 | 未开始 | 序 6 |
| 6.2 | **4.2.0** | 常驻内核运维面（1.16.2 节，10 条）：并发 / 崩溃恢复 / 热更新回滚 / 资源上限 | 未开始 | 序 6.1 |
| 6.3 | **4.3.0** | 观测与面板接管（1.16.3 节，10 条）：面板切 daemon、成本台账、`turn`/`step` 自编号 | 未开始 | 序 6.2 |
| 6.4 | **4.4.0** | 记忆独立（1.17.1 节，15 条）：`fg_memory_note` 申报入口 + 原 4.4 留痕四条 + 收口十条；静态知识库改革 | 未开始；2026-12-02 从 4.5 提前，独立先于联动 | 序 6.3 |
| 7 | **4.5.0** | 记忆加固（`wip/exp-lab-*` 的 MEMORY-4.6-PLAN，20 条 + 内置化三件见 VERSION-PLAN 0.2.4）：来源 / 撤回 / 双时态 / 诚实失败 / 理由码 + 算法侧四条（排序尺合成 / 间隔比例 / 分区判据 / `prune` 留要点） | 未开始；档 4 不排进本档；**算法侧四条全部 `未实验`**（VERSION-PLAN 0.2.10） | 序 6.4 + 档 3 需先定「人格档存什么」 |
| 7.1 | **4.6.0** | 记忆检索与查询：边加 `recorded_at` → 两个前置（**qrels 去自证** / **RIF 观测面**）→ 五路检索实验 → 按结果实现 → 因果图查询面 `--why` / `--from` / `--as-of` → **C 组聚合层**（见 0.2.11） | 未开始；**方案未定，先实验后实现**；C 组两条全部 `未实验` | 序 7 |
| 7.2 | **4.7.0** | 反规避（VERSION-PLAN 1.16.4 节 B 段，共四条）：意图判据与观测面（含组合风险）/ 相位对抗变体 / 缓冲垫剂量（含不可逆清单）/ 伪 RLHF 闭环。原 TDD 机械化与 `evasionRisk` 口径 2026-12-02 回 3.6.1 | 未开始；不足 10 条，与 4.8 合并发版 | 序 7.1 |
| 8 | **4.8.0 / 4.9.0** | 4.x 收口（关闭全部遗留 + `5.x` 定档）/ 4.x 汇总（纯文档）；3 条收口条件见 VERSION-PLAN 0.2.12 | 未开始；细节未定档，只在分支 | 序 7.2 |

> **3.6.1 的判据**：`reasoningWatch` 从「原始步长」改「模型侧时长」，阈值 45 / 60 待批（见 [`VERSION-PLAN.md`](VERSION-PLAN.md) 1.11 节）。

> **`PUBLISHED_MAX` = 3.5.4**；3.5.0 – 3.5.4 均已推齐 `main` / npm / Release。npm 最新即 `3.5.4`
> （`3.0.7` 及以前是 MIT，不可撤销）。
> **3.3.2 未独立发版**：原定两项，② 系统临时目录残留已于 11-01 落地（VERSION-PLAN 1.5 节②），
> ① 前缀稳定接线**已于 11-21 完成**（`prefixObserverListener` 为装配缝最外层，见 1.5 节① 与
> `tests/prefix-stability.test.mjs`；2026-11-26 复查补上「顺序变化」证据与 LRU 淘汰）。
> **P0 表里依赖一直是「无」**：它是实测，不改生产代码，可与任何收口并行；「逾期」是排期没跟上，不是被阻塞。
> **C6 已撤出排期**（2026-11-11 实测：第 5 层语义探针在 DSH 真实路径上恒未注入，
> `modelSignal` 保持 `null`，影子判定没有可补跑的对象），见 VERSION-PLAN 1.6 节；
> **C9/C10**（相似干扰 / 巩固通道）登记在 4.4 · M3，见 VERSION-PLAN 4.5.3 节；
> **C8**（条件重写）不排期：现状卷宗 1.4 KB，省的是毫秒不是 token，见 DESIGN-CONSTRAINTS 第十一节。
> 其余设计约束仍是「归属」不是排期，口径见 [`DESIGN-CONSTRAINTS.md`](../../../docs/DESIGN-CONSTRAINTS.md)。

## 待裁决（2026-11-27 建）

> 计划执行时会撞出「要不要改判据」这类问题。**改判据属于立法，执行者不许自行下调**——
> 所以它们必须有地方落，否则就变成「反正没人问，我先这么办」。
> 每条写四样：问题 / 选项 / 各自代价 / 卡住哪一档。裁掉一条就从表里删一条，不留「已处理」行。

| # | 问题 | 选项 | 代价 | 卡住 |
|---|---|---|---|---|
| 1 | `mutate:survey` 实测 **688s**，而 3.5.4 的判据写「一条命令 ≤5 分钟」 | ① 继续加并行度（8 路 → 12 路）<br>② 判据改「≤15 分钟、发版前跑一次」 | ① 20 核 8 路已近饱和，再往上抢 CPU 可能更慢<br>② 判据放宽，但它是发版前的一次性动作，不进提交链 | 3.5.4 的退出判据（其余 4 条已达标） |
| 2 | 4 个巨型文件拆不拆：`hooks/guard.mjs` 1179 行 / `eligibility-gate.mjs` 726 / `selftest.mjs` 516 / `postProgress.mjs` 489 | ① 拆<br>② 不拆 | ① 它们恰好改动频率最低，拆只增风险<br>② 结构异味长期挂着，但棘轮只许降不许升 | 3.5.6 第 7 条 |

## 成本事实（结论版；数字唯一源见 [BENCH.md](BENCH.md)「数据快照」）

> 2026-10-31（D4 数字单点）：本页不再复制 token/USD/p95 数字——同一标签曾在三处挂着不同值。
> 需要引用时去 BENCH.md 取数，那里每条都带日期与 session id（早期未记录的会标「未记录」）。

- **固定开销主要来自宿主工具 schema**（REA MCP 占大头），FG 自身固定开销只是几百 tok/步量级。
- **A/B 总量差异主要来自步数**，不能读成"FG 每步更贵"；真实便宜的是缓存读取单价（约为未缓存价的 1/50）。
- **工具面裁剪是配置变更**（关掉 `mcp-client-rea`），收益与 FG 版本无关；Lazy Liveness 在正常态节省 = 0。
- 恢复裁剪：`web` profile 的 `cordis.patch.yml` 取消三行注释 → 托盘退出并重启 Desktop。
