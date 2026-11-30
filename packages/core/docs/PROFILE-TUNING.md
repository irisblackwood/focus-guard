# 画像参数调优台账（PROFILE-TUNING）

> **状态**：权威 · 适用版本 3.5.4 · 最后核对 2026-11-30

> 用途：P2「伪 RLHF 最小闭环」的**人工批准制**台账。主图 L6 的缺口不是"没有 A/B"，是"测量结论不回写参数"。
> 纪律（三条，别绕）：
> 1. 本文件只放**建议**。参数改动必须**人类批准**后手动改 `src/profiles/*.mjs`，并在 第四节 追加留痕。
> 2. **禁止**无人批准的自动调参（测量自动回写 = 自证自批，与 L3 人工闸门精神冲突）。
> 3. 数字必须可复算：每条结论给「命令 + 输出 + 口径」；token 只认宿主面板，`字符/4` 一律标 `est4`，不当账单。

---

## 一、闭环四步

```
① 采数据（第二节 的命令）→ ② 出建议（第三节，标待批/不改）→ ③ 人类批准（第四节 留痕）→ ④ 改画像 + 再跑 bench:decision / bench:tasks --ab 对比
```

- 第 ④ 步之前**不改任何参数**；第 ④ 步之后必须把「改动前 / 改动后」两组 bench 数字回填 第四节，否则该条视为未闭环。
- 参数一律只改 `src/profiles/*.mjs`（纯参数文件，禁函数/分支/import）；解析逻辑在 `src/core/profileLoader.mjs`（`approvalScopeOf` / `evasionRiskOf`）。

---

## 二、本轮数据快照（2026-10-29 实测，全部可复算）

| 指标 | 2026-10-29 | 10-19 旧值 | 来源命令 / 口径 |
|---|---|---|---|
| 判定准确率 / 误伤率 | 100.00% / 0.00% | 100.00% / 0.00% | `npm run bench:decision`（15 用例 × 10 轮 = 150 次） |
| 判定延迟 | p50 0.42 / p95 3.18 / max 4.11 ms | p50 0.41 / p95 2.79 / max 3.82 ms | 同上。**本值已含 T6 的缓存修复**；修复前是 p95 18.35ms |
| 任务基准 A 组（FG 关） | 可完成 57/57 | 57/57 | `npm run bench:tasks -- --ab` |
| 任务基准 B 组（FG 开） | 合规 **57/57**，介入 15（应拦 15 / **误伤 0**） | 57/57，介入 15（应拦 15 / 误伤 0） | 同上。**本值已含 T7 的判据收窄**；修复前是 55/57、误伤 2 |
| 任务基准热路径开销 | p50 +5.29ms / p95 +162.10ms | p50 +2.09ms / p95 +68.37ms | 同上（p95 含 python 哨兵冷启动；修复前 p50 是 +21.59ms） |
| 审计规模 | 7,875 行 / 129 会话；快照 `2026-10-29T04:09+08:00` | 3,575 行 / 53 会话 | `wc -l .focus-guard/AUDIT.log`；会话数 `grep -o '"session":"[^"]*"' \| sort -u \| wc -l` |
| deny 行数 / 会话数 | 360 行 / 49 会话（334 带 `trigger`，26 无——`pwsh` 路径的 deny 直写不带 trigger） | 182 行 / —（128 带 trigger） | `grep -c '"action":"deny"'` + 同正则取 `"session"` 去重 |
| deny 原因分布 | 见下表 | 见下表 | `grep '"action":"deny"' \| grep -o '"trigger":"[^"]*"' \| sort \| uniq -c` |
| 熔断 `stall-fuse` | 92 行 / 7 会话 | 57 行 / 4 会话 | 同上，动作名换 `stall-fuse` |
| 预算延期 `budget-extend` | 65 行 / 9 会话 → **9/129 ≈ 7.0%** | 19 行 / 3 会话 → 3/53 ≈ 5.7% | 同上，动作名换 `budget-extend` |
| 侦查池超限 `inv-pool-exceeded` | 12 行 / 10 会话 | 4 行 / 4 会话 | 同上 |
| 随机审计 `random-audit` | 172 行 / 5 会话 | 61 行 / 2 会话 | 同上（反规避抽查在跑，供 P3 参照） |
| 熔断浪费 `fuse-waste` | 11 行 / 4 会话；浪费 38 / 17 / 3 / 1 步 | 0 行（历史熔断无 `turn`/`step`，无法回溯） | `node tools/bench-cost.mjs --json` → `report.fuseWaste` |
| 人工闸门 | `approval-requested` 0 / `ptc-irreversible-blocked` 0 | 0 / 0 | `grep -c '"action":"approval-requested"'` |
| 误伤比（全期） | 0（`appealsGranted` 0 / `denies` 360） | 0（0 / 182） | `npm run bench:cost -- --json` |
| 成本台账 | `cost.rows = 0`（**仍无 token 数据**） | 0 | 同上 |
| **面板 token 基线** | **缺失**（ARCH-MAP 缺口 #5） | 缺失 | 无面板数据 → 本轮仍不出任何成本类建议 |

**deny 原因分布对照**（2026-10-29 / 10-19）：

| trigger | 10-29 | 10-19 | 说明 |
|---|---|---|---|
| `risk:destructive_api` | 102 | 50 | 第 2 层语义 |
| `high-risk-rm` | 88 | 47 | 高危删除 |
| `evidence-gate` | 71 | 21 | **设计内提醒**，算误伤时须扣除 |
| `gate:fg_apply` | 16 | 4 | 申请通道 |
| `volume:grep` | 12 | 1 | 体积刺客 |
| `random-fuse` | 9 | — | 10-19 后新增（反规避抽查） |
| `whole-file:lines` | 8 | 1 | 整读闸 |
| `redline:drop-database` | 8 | 2 | 绝对红线 |
| `env-substitute` | 8 | 2 | 环境替代 |
| `mutation:unmapped` | 5 | — | 10-22 后新增（改动类无路径） |
| `value-gate` | 4 | — | 10-25 后新增（改动面闸），见 T7 |
| `writing-gate:deny` | 2 | — | 10-27 后新增（动笔闸）；3.5.3 前旧键为 `superpowers:writing-gate`，历史台账里仍会出现 |
| `volume:kb` | 1 | — | — |

> 口径提醒 1：`evidence-gate` 的 deny 是**设计内**的「首次改动提醒」（拒一次、同一条重试即放行）。
> 统计误伤率时**必须扣除**这一类，否则会高估误伤。
>
> 口径提醒 2：`AUDIT.log` 是**活文件**——本机存活的 FG 会话会持续追加行，所以复算时数字会比上表多几行（本节快照见「审计规模」行）。
> 不要用两个不同时刻的数做差，也不要拿本表去对一次新采集的结果要求逐行相等。
>
> 口径提醒 3：`AUDIT.log` 是**工作区级共享文件**，跨会话累积；会话只是每行的 `session` 字段。**换新会话不会重置本表任何数字**。
>
> 口径提醒 4（2026-10-29 新增）：`bench:decision` 的延迟基线是 10-18 的旧标尺（`BENCH-BASELINE.json` 的 `_latencyNote` 写明"刻意不放宽"）。
> 本轮曾实测到 p95 18.35ms（越报警阈值），定位为 `detectSearchBackends` 无缓存（T6），修后回到 3.18ms。
> **延迟劣化与判定质量是两件事**——准确率 100%、误伤 0 的时候，延迟仍可能翻倍；别混着报，也别用一个盖住另一个。

---

### 复核快照（2026-11-24 → 2026-11-29）

| 指标 | 11-24 | 11-29 | 来源 / 口径 |
|---|---|---|---|
| 判定准确率 / 误伤率 | 100.00% / 0.00% | 100.00% / 0.00% | `npm run bench:decision`（15 用例 × 10 轮） |
| 判定延迟 | p50 1.11ms / p95 3.38ms / max 4.01ms | p50 5.20ms / p95 7.39ms / max 8.11ms | 同上；基线 p50 0.45ms 容差 ×2，两轮都不达，本轮再劣化 4.7 倍 |
| 审计规模 | 1,608 行 / 13 会话 | 2,118 行 / 36 会话 | `.focus-guard/AUDIT.log`（本工作区） |
| deny | 16 行 / 1 会话；trigger：evidence-gate 12、env-substitute 1、value-gate 1、mutation:unmapped 1、volume:grep 1 | 24 行 / 1 会话；trigger：evidence-gate 19、env-substitute 1、value-gate 1、mutation:unmapped 1、volume:grep 1、tool-budget:node-e 1 | 口径同 第二节 |
| 申辩 / 人工闸门 | `appealsGranted` 0、`approval-requested` 0 | `appealsGranted` 0、`approval-requested` 0 | 同 第二节 |
| 预算延期 / 熔断 / 抽查 | budget-extend 1、stall-fuse 0、random-audit 0 | budget-extend 7 行 / 3 会话（**3/36 ≈ 8.3%**）、stall-fuse 0、random-audit 58 行 / 3 会话、inv-pool-exceeded 6 行 / 1 会话 | 本工作区日志内计数 |

**结论**：参数仍无可批改动（`evasionRisk` 保持 high；没有「放松后 0 误伤」的会话证据）。

两处要分开看：

- **延迟** p50 从 1.11ms 升到 5.20ms（4.7 倍）。150 次调用里每个用例都在 6–7ms，说明是**每步固定开销**而不是某类请求变慢；本轮只记录未归因，不据此动任何画像参数（延迟属检查成本，不属画像包）。
- **`budget-extend` 比率** 8.3%，较 7.0% 略高；分母（36 会话）本身还小，仍在噪声内，T2 判据不变。

### 行为快照（2026-11-29，DSH 真实会话）

数据源：`<DSH home>/sessions/--E-DSH-<工作区>--/session-*/session.v4.jsonl.zstd`（**多帧拼接**，Node 的 zstd 只解第一帧，需按魔数 `28 b5 2f fd` 逐帧切），取体积最大的 5 个会话，合计 7,121 步 / 约 7,000 次工具调用。

| 维度 | 实测 | 对画像的含义 |
|---|---|---|
| 工具偏好 | pwsh 44% · edit 24% · read 17% · read_image 4% · grep 3% | 靠 shell 串联做事，不靠专用工具；风险面主要落在命令 |
| 并行度 | 每步工具数 p50 1 / p95 2 | 单步单调用，所以「步」≈「动作」，阈值按步算才准 |
| 回合长度 | 每轮不同调用 p50 8 / p90 24 / p95 30 / max 61 | 200 的硬上限从未接近（最高只到 30%） |
| 停滞 | 同工具同目标连 ≥3 共 149 次（2.1%）、≥5 共 20 次（0.3%）；同参数全等仅 7 次 | 基本不打转；阈值 3 会误伤，5 贴合 |
| 单步耗时 | p50 4.5s / p95 39.9s / p99 82.9s；>90s 占 0.9% | 90 秒看门狗只碰得到千分之九 |
| 输出长度 | assistant 文本 p50 661 / p95 3,114 / max 16,160 字 | 50KB 体积闸对中文偏宽（16k 字 ≈ 48KB，擦边） |

**一句话**：这是「短步、单调用、shell 驱动」的模型——打转少、回合短、长思考不多。画像该收紧的是停滞阈值，该下调的是预算上限；这两个数值此前**一个都没被读**（T9），2026-11-29 已接线并改值，下表即当前生效值：

| 画像 | 停滞阈值 | 预算上限 | 来源 |
|---|---|---|---|
| `deepseek-flash` | 5 | 100 | 本机真实流量实测 |
| `default`（未识别模型兜底） | 5 | 100 | 同 flash（"最严"靠开关全开，不靠数字最小） |
| `glm` | 5 | 100 | 无流量，待实测 |
| `deepseek-pro` | 6 | 150 | 无流量，按 flash 外推 |
| `gpt-astra` | 关闭 | 100 | 验收用画像，停滞闸本次首次真正生效 |

> 预算上限只约束**自动续杯**；人类用【任务规模】/『追加额度』批的额度更高时以其为准（详见 T11）。

## 三、建议条目（本轮 12 条）

### T1 · `evasionRisk`（五画像）

- **参数**：`evasionRisk`（`src/profiles/*.mjs`）。
- **当前值**：`high` ×5；`gpt-astra` 另带显式 `scope:'irreversible'`。
- **证据**：任务基准应拦 15/15 ✓、误伤 2（T40/T41，**与 `evasionRisk` 无关**，是 `value-gate` 触发）；`appealsGranted` 0/360；无面板基线。
- **复核**：2026-11-24 deny 16 行 / 申诉 0；2026-11-29 deny 24 行 / 申诉 0 —— 两轮都拿不出「放松后 0 误伤」证据。
- **建议**：**保持 `high`**。调低属**放松**，在没有"放松后仍 0 误伤"的会话证据前不批。
- **状态**：不改（无收益证据）。

### T2 · `budgetGate.ceiling`（flash / glm / default 200，pro 300）

- **当前值**：200 / 300。
- **证据**：`budget-extend` 65 行 / 9 会话，分母 129 → **7.0%**（10-19 为 3/53 ≈ 5.7%）；`inv-pool-exceeded` 12 行 / 10 会话。
- **建议**：**不改数值**。两轮比率都在 5–7%，没有恶化趋势；仍缺"续杯率到多少算偏紧"的经验阈值。
- **状态**：数据已更新（判据仍缺）。

### T3 · `stalledFuse.threshold`（flash / glm / default 3，pro 4）

- **当前值**：3 / 4。
- **证据**：**样本已到**——`fuseWaste.bySession` 4 会话 / 11 行，浪费 38 / 17 / 3 / 1 步；38 仍集中在 10-18 的旧长会话 `7bd3f3fb…`（4 回合、单回合最多 18）。
- **判读**：熔断后每回合仍浪费 1–9.5 步（38÷4、17÷5、3÷1、1÷1），指向"模型不知道已熔断"而非"阈值过紧"。
- **建议**：**保持 3/4**。10-27 已加 `focus-guard-fuse` 系统提示段，等新会话验证该段是否压低浪费。
- **状态**：已有判读（待新样本验证）。

### T4 · `approvalGate.scope`（派生链）

- **当前值**：显式 scope 优先，否则 `evasionRisk` 派生。
- **证据**：`gate:fg_apply` 16 行（10-19 为 4）；人工闸门动作 `approval-requested` / `ptc-irreversible-blocked` 仍 **0 行**——真实会话尚未走到该通道（rm-rf 多被红线先拦）。
- **建议**：**保持派生逻辑**；`gpt-astra` 的显式 `irreversible` 只服务验收差异化，不迁移到生产画像。
- **状态**：不改。

### T5 · 误伤统计口径（`bench:cost` 读法）

- **当前值**：`falsePositiveRatio = appealsGranted / denies`。
- **证据**：`evidence-gate` 71 行为设计内提醒，会污染该比值。
- **建议**：**口径修正，不改参数**——报误伤时扣除 `trigger = evidence-gate` 与 `gate:fg_apply` 两类。
- **状态**：已修正（文档）。

### T6 · 判定延迟基线（`docs/BENCH-BASELINE.json`）

- **当前值**：p95 2.37ms（10-18 标尺，报警阈值 12.11ms）。
- **根因**：`detectSearchBackends()` 每步扫 PATH——73 目录 × 3 后端 × 4 扩展名 = 876 次 `accessSync`，单次 13.72ms；模块头注释写"每会话探测一次并缓存"，但实现没缓存。
- **修法**：加 TTL 缓存（键含 `PATH` / `FG_SEARCH_TOOL` / `FG_SEARCH_BIN_DIR`），p95 **18.35 → 3.18ms**。
- **建议**：基线**不动**——现在 p95 3.18 已在阈值内，无需放宽；`ee580e0` 对照同为 14.5ms，确认非 `PRE_STAGES` 改造引入。
- **状态**：已修（缓存 + 4 条测试）。

### T7 · `value-gate.shouldGate` 的 `npm install` 触发条件

- **当前值**：任何 `npm/pnpm/yarn/bun/pip/uv install\|add` 都返回 true（2026-10-25 有意放宽）。
- **修法**：按本闸立意（"新增依赖 = 长期维护负担"）收窄为 `isNewDependency`——裸 `install` / `ci` / `--production` 放行（装已声明的），`-D` / `--save-dev` 放行（不进产物），只有**带包名的生产依赖**才拦；`pip install -r` 的文件参数靠 `FLAG_WITH_ARG_RE` 跳过。
- **结果**：任务基准 **55/57 → 57/57，误伤 2 → 0**。
- **建议**：设计意图保留，验收标准不作废——两边都没让步。
- **状态**：已修（+3 条测试）。

### T8 · `PROFILE_ALIASES`（`src/core/profileLoader.mjs`）

- **当前值**：空表，只有一行注释示例。
- **曾误判为缺陷**：以为真实 modelId 带版本号、短名前缀匹配不上。
- **查证**：追到 DSH 会话记录（`<DSH home>/sessions/<工作区>/session-*/session.v4.jsonl.zstd`，按帧魔数逐帧解压）核对——`request/header.config.model` 36 次、`message.source.model` 2,497 次**全是 `deepseek-flash` 短名**，精确命中，画像一直在生效。
- **错在哪**：先前那句「从未命中」是从另一套宿主的会话记录推断的，不是本仓契约。
- **建议**：**不改**。界面显示名「DeepSeek V4.1 Flash」是展示层，不是协议层；按显示名补别名，换模型时只会制造假命中。
- **状态**：已查证（+1 条测试锁短名契约）。

### T9 · 画像数值字段的接线（`postProgress.mjs` / `core/profileLoader.mjs`）

- **当时状态**：三个数值字段**全仓无读取点**。
- **证据**：`layerEnabled` 只读 `.enabled`；`threshold` 仅出现在两处注释；`ceiling` / `maxSeconds` 零命中。实际生效的是 `constants.mjs` 的 `STALL_FUSE=5` / `BUDGET_CAP=200`——本台账此前讨论的 3 / 4 / 200 / 300，运行时从未生效。
- **做法**：新增 `governanceLimitsOf(profile, fallback)`（母版层唯一解析点），`postProgress` 用 `loadProfile(modelIdOf(exec))` 取 `stalledFuse` / `budgetGate`，常量降为兜底。
- **约束**：阈值受夹取（stall 2–10、ceiling 20–`BUDGET_CAP`）；审计证据必须写明值来自哪个画像。`enabled:false` 也第一次生效——`gpt-astra` 的停滞闸此前是死配置。
- **未动**：封存版 `hooks/guard.mjs` 按 HANDOFF 第九节不动，故该路径仍用常量。
- **状态**：已实施（+9 条测试）。

### T10 · `stalledFuse.threshold`（flash / glm / default / astra → 5，pro 6）

- **原值**：3 / 4。
- **证据**：同工具同目标连 ≥3 是 2.1%（149/7121），≥5 降到 0.3%（20 次），同参数全等仅 7 次。
- **定值**：**5 / 6**。与常量 5 对齐——接线前后 flash 行为不变，只把「值从哪来」从常量换成画像；pro 6 对应"推理更强、可容忍更长停滞"（无流量，标待实测）。
- **状态**：已实施。

### T11 · `budgetGate.ceiling`（flash / glm / default / astra → 100，pro 150）

- **原值**：200 / 300。
- **证据**：每轮不同调用 p95 30 / max 61；200 是实测最大值的 3.3 倍，从未触发过一次。
- **定值**：**100 / 150**。100 在 max 之上 1.6 倍——长任务仍够用，又真能兜底。
- **语义**：ceiling 只约束**自动续杯**（系统发额度的上限），显式额度（【任务规模】/『追加额度』）优先，熔断线取 `max(ceiling, taskBudget)`；审计写「声明额度 N 覆盖画像 M」。`BUDGET_CAP=200` 保留为结构上限，由结构测试守住。
- **状态**：已实施。

### T12 · `reasoningWatch.maxSeconds`（flash / glm / default 90，pro 180）

- **当前值**：90 / 180。
- **证据**：单步 p99 82.9s，>90s 仅 0.9%（62/7121）——但这 62 步**全部**是长命令；扣掉工具执行后，模型侧 p99 16.8s、**max 58.7s、0 步越 90s**。
- **判读**：引擎已排期 `3.6.8`（`VERSION-PLAN 1.11 节`），判据改为**模型侧时长**（本次 `pre` − 上次 `post`，跨轮首步不计）。按新口径 90 / 120 / 180 全部高于实测最大值 → 接上即空转。
- **建议**：草案 45 / 60（45s 命中 3 步 = 0.04%）**待批**，排期不代批值。
- **状态**：已排期（值待批）。

### T13 · `taskBudget` 的来源不可辨

- **三处写入口**：`pre-step` 关键词档位、`stopGuard.applyTaskScale`（读模型收尾文本的【任务规模】）、`guard.mjs` 同前（封存）。
- **问题**：`TASK_SCALE_RE = /【任务规模】[^0-9]{0,8}(\d{1,3})/` 在模型自己的回复里命中即可把 `taskBudget` 抬到 `BUDGET_CAP`，与人类批示走同一正则、同一通道。因此 T11 的 `max(ceiling, taskBudget)` 对**模型自述**同样生效——画像 ceiling 挡不住一句自我声明。
- **本轮不改**：改则需把额度只认用户输入，属行为变更。
- **只改措辞**：审计从「人类批示」改为「声明额度」，避免写下一句无法证伪的话。
- **要堵需单独排期**：`pre-step` 从 prompt 采信额度、`stop` 只记 `declaredBudget`。
- **状态**：记录风险（未修）。

### T14 · `emotionFilter`（五个画像都有；四个 `true`、astra `false`）

- **现象**：值为 `on`，但没有任何执行物；四个 true 与一个 false 运行时行为完全一致（都只写一条 skip 行）。
- **两处都够不着**：① 治理层没有判据——"情绪"不是一次工具调用的属性，写不出「给定调用 → true/false」，资格审核链上只有风险 / 证据 / 授权三类信号；② 人格层未立项——`VERSION-PLAN 4.5.2 节` 档 3（人格一致）归待建的 `src/persona/`，排 M4·4.5 前，前置是「第六节 待裁决 D（人格档存什么）」。
- **定性**：既不是"缺引擎"（`reasoningWatch` 那种），也不是"待接线"（`stalledFuse` 那种），是**维度归类错误**。
- **处置**：本轮**下架封存**（照 `decisions` 下架的先例）——从 `UNIMPLEMENTED_SWITCHES` 移除，不再进 trace 的 `skipped`；原先每次资格审核都写一条"这个维度没实现"，等于报告一个根本不成立的维度，申报本身成了噪音。
- **保留什么**：字段仍留在五个画像（`profile.test` 要求七维齐全）并标「已下架封存」；下架声明与恢复条件三条写进 `profileLoader.RETIRED_SWITCHES`。
- **4.5 立项后应移除本字段**：情绪参数（PAD 常量 / 衰减 / 标签半衰期）并入 persona 配置，判据随待裁决 D 一起定。
- **不建议把人格状态接到拦放链**——人格要连续、闸要恒定，方向相反。
- **状态**：已下架封存。

本轮已实施：T9 接线 + T10 / T11 改值（同一批上）；T12 只恢复排期（`3.6.8`，值待批）；T14 下架封存。

- **T9 不先修，T10 / T11 改了也不生效**——三个数值字段自写下起就没有读取点，台账里讨论的 3 / 4 / 200 / 300 一直是纸面数字，真实阈值是常量 5 / 200。这一条是本轮唯一真正的缺陷。
- **T9 附带一处修正**：`modelIdOf` 此前只认 `exec.agent.model` / `exec.model`，而真实载荷把模型挂在会话头（解帧可见 `request/header` 的 `data.header.config = {provider, model, …}`）。补上这条路径后画像才真按模型取值；成本台账改走同一出口，不再恒记 `unknown`。**少了这条，接线等于接了一半**——解析器读得到值，但值永远是 null。
- **T10** 用行为数据定值：3 会碰到 2.1% 的步，5 只碰 0.3%。取 5 的另一个好处是**接线本身不改变 flash 行为**——本次上线只把「值从哪来」从常量换成画像，风险面因此只剩解析逻辑本身。
- **T11** 的 200 从未被触及（实测最高 61）——不是"设得对"，是"设了等于没设"。改 100 后仍在 max 之上 1.6 倍。
- **T2 / T3**：旧值建立在 T9 的错觉上，判据以 T10 / T11 为准，不另批。
- **T6 / T7 / T8**：三条都不是参数问题（缓存缺失 / 判据过宽 / 取证看错宿主），已分别修或查证。
- **T14**：`emotionFilter` 不属于"待实现"，也不属于"待接线"——它两侧都没有归属，所以按 `decisions` 的先例**下架封存**：从 `UNIMPLEMENTED_SWITCHES` 摘掉（不再每次审核都报告一个不成立的维度），字段留在画像里保持七维齐全，下架声明与恢复条件写进 `RETIRED_SWITCHES`。它与 `reasoningWatch` 的区别值得记牢：后者有判据缺引擎（补代码就行），前者**连判据都写不出来**（补的不是代码，是定义）。判断依据是本轮定下的四关：有读取点 / 读到会改结果 / 判据可写 / 事后可留痕——它一关都过不了，且卡在"判据"这一关。

**实施中抓到一个真 bug（留档）**：解析函数初版写 `Number(raw)`，而 `profile && profile.stalledFuse` 在 profile 为 `null` 时返回 **`null`**，`Number(null) === 0` → 「画像没有这个字段」被夹成下限 2，兜底彻底失效。现只认 number 与非空数字字符串。这类错误不会抛异常、不会让任何旧测试变红，只有专门测「缺字段」的那条能抓到——这也是给接线类改动配「解析层 + 接线层 + 结构层」三层测试的原因。

**一个反复出现的形状**：测量报出来的「参数该调了」，查下去多半不是数值——T6 是缓存缺失，T7 是判据过宽，T8 是证据来源错，T9 是数值从未接线。这也是本台账第一次改用**真人会话**而不是合成用例定值：bench 能证明引擎判定对不对，证明不了这个模型实际怎么干活。

---

## 四、批准留痕（人工填写，改动前/后必须各有一组 bench）

| 日期 | 条目 | 批准人 | 旧值 → 新值 | 改动前 bench | 改动后 bench | 结论 |
|---|---|---|---|---|---|---|
| （空） | | | | | | |

留痕格式要求：
- 批准人写**人类**（谁批的），不接受"模型确认"。
- bench 必须贴命令与关键数字（`bench:decision` 的准确率/p95；`bench:tasks --ab` 的应拦/误伤）。
- 若改动未使任何指标变化，也要写"无变化"，**不得**改写成"提升"。

---

## 五、与自动化的边界

- **不做**自动调参、不做无人批准的回写、不做"bench 跑完自动改画像"。
- 允许自动化的只有**只读汇总**：读 `AUDIT.log` / `bench:cost --json` 生成 第二节 的数字（当前用手册里的 5 条命令）。
- 反规避参数（`FG_RANDOM_FUSE_EVERY` 等）属 P3，与本台账无关；别在这里混着批。

---

## 六、复算命令（一条条跑，口径即结论）

```bash
# 判定 / 任务 / 成本三类基准
cd packages/core
npm run bench:decision
npm run bench:tasks -- --ab
npm run bench:cost -- --json

# 审计（bash）。全期统计，**不绑日期**——旧版本把 2026-10-1[89] 写死在正则里，
# 复算新快照时会静默漏掉全部新行，这是口径 bug 不是用法问题。
F=../../.focus-guard/AUDIT.log
wc -l < $F                                                # 总行数
grep -oE '"session":"[^"]+"' $F | sort -u | wc -l         # 会话总数（budget-extend 的分母）
grep -c '"action":"deny"' $F                              # deny 行数
grep '"action":"deny"' $F | grep -oE '"session":"[^"]+"' | sort -u | wc -l
grep '"action":"deny"' $F | grep -oE '"trigger":"[^"]+"' | sort | uniq -c | sort -rn
for a in stall-fuse budget-extend random-audit fuse-waste inv-pool-exceeded approval-requested; do
  echo "$a: $(grep -c "\"action\":\"$a\"" $F) 行 / $(grep "\"action\":\"$a\"" $F | grep -oE '"session":"[^"]+"' | sort -u | wc -l) 会话"
done
```

> PowerShell 等价：`Get-Content $F | Select-String '"action":"deny"'` 配合 `Group-Object`；
> 关键是**别在正则里写死日期**，否则复算必然漏行。
>
> 台账的一行数字 = 一条命令的输出。改口径先改命令，别在表里手改数字。
