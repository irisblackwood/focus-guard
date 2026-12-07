# 归属边界（BOUNDARY）

> **状态**：权威 · 适用版本 3.5.5 · 最后核对 2026-12-07

> 一句话判据：**删掉它，一次本该被拦的调用会不会变成放行？** 会，就是内核；不会，另有归属。
> 本文把全仓目录与文件分成九类，每类给判据、清单、改动纪律。
> 与 [`MODULES.md`](MODULES.md) 不冲突：那套按**功能**切（一个模块 = 一起变的功能），
> 本文按**归属**切（谁的责任、按什么纪律改）。一个文件有两个身份——**排期看模块，纪律看归属**。

> **本文的结论已经写进文件头**（2026-12-07）：运行时文件第一行是 `// @layer 角色 · 位置`，
> 如 `// @layer 内核 · 母版`。查表在 `packages/core/tools/lib/layers.mjs`，
> 判据是 `tests/layer-header.test.mjs`，新文件不登记即红。
> 所以打开文件就知道该走哪道闸——不必先回来翻这一页；两处不一致时**以本文为准**，去改查表。

---

## 〇、四类定义（正式表述，2026-12-07）

四个名字分属**两个轴**，不是同一层的四分类。硬摊成一个平面，`redlines.mjs` 会同时是「内核」
和「母版」——那不是重叠，是轴搞混了。两轴各自互斥且穷尽，跨轴不构成竞争。

| 轴 | 取值 | 回答什么 | 穷尽性 |
|---|---|---|---|
| 角色 | 内核 / 外围 | 改它，判决或审计落点会不会变 | 二分，非此即彼 |
| 位置 | 母版 / 适配层 / 宿主缝 | 它离宿主多远、认不认宿主方言 | 三分，`src/**` 每件必居其一 |

四类名 = 一个角色名（内核）+ 三个位置名（母版 / 适配层 / 宿主缝）。文件头标签是两者的乘积：
`// @layer 内核 · 母版`。

### 〇·1 内核（角色）

**定义**：它一变，某一次工具调用的**判决**（放行 / 拦截 / 待批）或**审计落点**跟着变。

**范围**：`src/core/` 十九件判定与阈值、`src/profiles/` 五份画像、`src/dsh/guard/` 十一段、
`src/dsh/` 九件判定链、`src/adapters/dsh/` 四件。

**判定标准**（三问，任一为「会」即内核）：

1. 删掉它，一次本该被拦的调用会变成放行吗？
2. 删掉它，一次本该放行的调用会变成拦截吗？
3. 删掉它，某条审计记录会少写、错写，或写到别处吗？

**不是什么**：不是「重要的代码」。`temp.mjs` 很重要——清不干净会堆垃圾——但删掉它，
没有一次调用会从拦变放，所以它是外围。

### 〇·2 母版（位置）

**定义**：**不认任何宿主**的运行时。同一份代码同时服务 ZCode / Claude Code 壳与 DSH 壳，
正文里不出现宿主的工具名、事件名、环境变量前缀。

**范围**：`src/core/` 全部（内核十九 + 外围十四）、`src/profiles/` 五份画像。

**判定标准**（两问，都为「否」才是母版）：

1. 它 import 了 `src/dsh/` 或 `src/adapters/` 吗？有 → 反向依赖，分层错误。
2. 正文（非注释）出现宿主专属标识吗？有 → 泄漏，`layers:audit` 会红。

**与内核的区别**：内核是角色（管不管判决），母版是位置（认不认宿主）。母版里既有内核
（`redlines`）也有外围（`temp`）；内核里既有母版（`redlines`）也有适配层（`toolName`）。

### 〇·3 适配层（位置）

**定义**：只做**翻译**——把某个宿主的方言（工具名、参数形状、会话标识）翻成母版语义。
不含判决，只换表示。

**范围**：`src/adapters/<host>/`，现只有 `src/adapters/dsh/` 四件：`eligibility-gate`
`tool-kinds` `toolName` `session`。

**判定标准**：输入是宿主方言、输出是母版语义，中间没有「拦 / 放」的分支——满足就是适配层。

**一处故意的例外**：这四件在角色轴上都算**内核**。翻译错不是少一个功能，是静默判错：
`toolName` 不归一小写，`isMutating` 恒为 false，整条红线判定静默失效。位置是适配层，
角色是内核——两个轴各给一个答案，不矛盾。

**与母版的区别**：母版不认宿主，适配层只认宿主；母版可以有判决，适配层不该有判决。

### 〇·4 宿主缝（位置）

**定义**：挂在**某个宿主生命周期**上的入口与编排。它知道「宿主在什么时候叫我」，并把
母版能力接到那个时刻上。

**范围**：`src/dsh/` 全部——`pipeline.mjs`（九段定序）、`guard/` 十一段、`seams/` 五件、
`compactionWatch/` 两件，以及 `index.js` / `seams.mjs` 这些装配根。

**判定标准**：删掉它，宿主就不再调用母版——**功能消失**，但母版里的判决逻辑一个字没变。
（对比：删掉内核，判决结果变了；删掉外围，判决不变，只是看不见。）

**与适配层的区别**：适配层管「叫什么」（名字与形状），宿主缝管「什么时候」（时机与顺序）。
同一个事件里，宿主缝先接住，适配层再翻译，最后交给母版判决。

### 〇·5 四类互不重叠（一张表核）

| 问 | 内核 | 母版 | 适配层 | 宿主缝 |
|---|---|---|---|---|
| 改它，判决会变吗 | **会** | 不一定 | 会（翻错即判错） | 不会 |
| 认宿主吗 | 不认 | **不认** | **只认一个** | **只认一个** |
| 管什么 | 判决与审计落点 | 状态、审计、审批、临时资源 | 名字与形状 | 时机与顺序 |
| 删掉的后果 | 该拦的放行了 | 判决在，状态与审计坏 | 恒不匹配，静默判错 | 宿主不再调用，功能消失 |
| 落在哪 | 跨三处 | `src/core` `src/profiles` | `src/adapters/<host>` | `src/dsh` |

同一个文件在同一轴上只有一个答案：`redlines.mjs` 是「内核 · 母版」，
`toolName.mjs` 是「内核 · 适配层」，`temp.mjs` 是「外围 · 母版」。

### 〇·6 覆盖完整性

`packages/core/src/` 的 85 个代码文件，每一个恰好落在「母版 / 适配层 / 宿主缝」之一，
且在「内核 / 外围」里恰有一边——`layers.mjs` 逐件点名，`layer-header.test.mjs` 逐文件核。

不在四类里的只有四种，它们**都不在 `src/`**：

| 类 | 判据 | 落点 |
|---|---|---|
| 记忆 | 跨会话带来的线索，判定链不读它 | `src/memory/` |
| 封存 | 4.0 要废弃的 ZCode 挂脚本 | `hooks/` |
| 扩展 | 核心包不依赖，可选外接 | `packages/extended/` |
| 工具链 | 只在开发期、CI、发版时跑 | `tools/`、`tests/` |

新增文件不在这张表里 → 判据当场红，不兜底成「外围」——猜成外围最危险，
外围可以随手改，而它可能是判据。

---

## 一、判定顺序

四个问题从上往下问，第一个答「是」的，就是它的类。

| # | 问题 | 是 → |
|---|---|---|
| 1 | 删掉它，某次工具调用的放行结果或审计行会变吗 | **K 内核** |
| 2 | 它只在运行时说话、记录、搬参数，不改放不放行吗 | **R 外围** |
| 3 | 它只在开发期或 CI 跑吗 | **T 工具链** |
| 4 | 它跨会话被带进来、只作线索吗 | **M 记忆** |

四问都不中，落第五至九类：H 封存 / E 扩展 / X 数据 / D 文档 / P 私有面。

**判据看职责，不看目录。** `src/adapters/dsh/eligibility-gate.mjs` 物理在适配层，职责是判定，所以算内核。
反过来 `src/memory/` 物理在 `src/` 下，职责是线索，所以不算内核。第八节列了这类跨目录的六处。

## 二、九类总表

| 类 | 判据 | 在哪 | 文件数 |
|---|---|---|---|
| **K 内核** | 决定放行 / 拦截 / 待批，或决定写哪条审计 | `src/core`、`src/dsh`、`src/adapters/dsh`、`src/profiles` | 48 |
| **R 外围** | 同仓同链，只说话、只记录、只支撑、只装配 | 同上，见第三节 | 28 |
| **H 封存** | 4.0 要废弃的 ZCode 挂脚本，不修只缩 | `hooks/` | 2 |
| **M 记忆** | 跨会话或跨工作区带过来的线索，不参与判定 | `src/memory`、`tools/brain-*`、索引类 | 18 |
| **T 工具链** | 只在开发期、CI、发版时执行 | `packages/core/tools/` | 80 |
| **E 扩展** | 核心包不依赖，可选外接 | `packages/extended/` | 5 |
| **X 数据** | 测试、夹具、资产、技能文本、清单 | `tests/`、`assets/`、`skills/`、插件清单 | 131 |
| **D 文档** | 规则、计划、状态；改了不改行为 | `docs/`、`packages/core/docs/`、仓根说明 | 47 |
| **P 私有面** | 本机状态，不进仓 | 见第七节 | 不计数 |

数字为 2026-12-03 实测，复核命令见第十节。**变的是数字，不变的是判据**——文件增删只改数，不改类。

## 三、K 内核（48）

判据再收一次：**这段代码决定「这一次调用怎么办」**。三档结果（放行 / 拦截 / 待批）任一由它产生，
或审计里那条记录由它决定写不写，才在册。

### K1 判定链与执法缝（20）

| 文件 | 管什么 |
|---|---|
| `src/dsh/pipeline.mjs` | 九段定序；申辩、retry、取证三步在图外直写 |
| `src/dsh/preGuard.mjs` | pre-execute 补充执法缝（孤儿机制移植批 5） |
| `src/dsh/postProgress.mjs` | post-execute 进度与执法缝，KPI 结算 |
| `src/dsh/stopGuard.mjs` | stop 收尾缝：能不能停 |
| `src/dsh/tools.mjs` | `fg_apply` / `fg_appeal` 注册，唯一合法申请口 |
| `src/dsh/testRuntime.mjs` | 关闭闸门的唯一准入判定 |
| `src/dsh/sessionScope.mjs` | 会话 / 工作区取值唯一入口，决定审计落哪 |
| `src/dsh/audit.mjs` | 拦截留痕接入 |
| `src/dsh/traceMeta.mjs` | turn / step 元数据，审计可比性靠它 |

`src/dsh/guard/` 十一个判定段：

| 文件 | 段 |
|---|---|
| `redline.mjs` | 第 1 层·绝对红线 |
| `writing-gate.mjs` | 第 1.3 层·动笔闸 |
| `wholeFile.mjs` | 第 1.4 层·整文件读取闸 |
| `hardCheck.mjs` | 第 1.5 层·命令硬校验（规则源 `.ai/env-fingerprint.json`） |
| `risk.mjs` | 第 2 层·语义预判 + 观察模式 |
| `evidence.mjs` | 第 3 层·状态校验 + 取证闸 |
| `authz.mjs` | 授权 / 改动面两道闸 |
| `value-gate.mjs` | 改动面闸（Blast-Radius） |
| `volume.mjs` | 体积刺客三闸 + 污染核实 |
| `retryGuard.mjs` | 重复命令闸 |
| `tooling.mjs` | 工具 / 路径 / 命令的基础取形（判错的源头） |

### K2 母版判定（19）

`src/core/` 二十七件里，十九件在内核：

| 组 | 文件 |
|---|---|
| 判定 | `redlines` `patterns` `checkEligibility` `decisionEngine` `risk` `stageGraph` `stopPolicy` |
| 审批与授权 | `approval` `approvals` `grants` |
| 状态 | `state` `session` `kpi` |
| 审计 | `audit` `audit-writer` `auditActions` |
| 阈值与画像 | `constants` `env` `profileLoader` |

### K3 适配闸（4）

`src/adapters/dsh/` 四件全部算内核：名字翻错不是少一个功能，是静默判错。

| 文件 | 为什么不能算外围 |
|---|---|
| `eligibility-gate.mjs` | 资格闸本体，`gateToolCall` 在这里 |
| `tool-kinds.mjs` | 宿主方言 → 语义类别，`isMutating` 全靠它 |
| `toolName.mjs` | 小写工具名归一化，不归一则恒不匹配 |
| `session.mjs` | 会话标识；哨兵值 `dsh-native` 只能放这层 |

### K4 画像（5）

`src/profiles/*.mjs`：`default` `deepseek-flash` `deepseek-pro` `glm` `gpt-astra`。
只放参数，但参数就是阈值——改一行等于改判据。

## 四、R 外围（28）

与内核同仓、同一条链，但**不改变放不放行**。分四个子类。

| 子类 | 数量 | 为什么不进内核 |
|---|---|---|
| **R1 输出面** | 2 | 管的是话说得对不对，不是动作能不能做 |
| **R2 观测自检** | 13 | 只记录、只自检；坏了不改变任何一次判定 |
| **R3 运行支撑** | 4 | 备份、清理、临时目录、内存态容器 |
| **R4 宿主胶水** | 9 | 注册监听、注入提示、被拦后给建议 |

清单按子类：

- **R1**：`core/outputGate` `core/progressPolicy`
- **R2**：`core/prefixStability` `core/schemaDrift`；`dsh/bridgeCheck` `dsh/compactionWatch`（+`anchors` `announce`）
  `dsh/cost-ledger` `dsh/heartbeat` `dsh/hookOrder` `dsh/policy-audit` `dsh/toolKindAudit` `dsh/status`；`src/peak-cost`
- **R3**：`core/backup` `core/scratch` `core/sessionScratch` `core/tempPath`
- **R4**：`dsh/index.js` `dsh/seams.mjs` `dsh/seams/*`（5 件） `dsh/repeatGuard` `dsh/search-hints`

R2 里有一条容易误判：`policy-audit` 与 `toolKindAudit` 专门检查「闸会不会永不触发」。
它们是**测判定的**，不是判定本身——坏了只会看不见问题，不会多拦或少拦。

R4 的 `repeatGuard` 读「刚被拦了什么」再给换法提示，不改结果，所以在外围；
它对外号称为「执法辅助」，但执法的是 K1 的那几段。

## 五、H 封存（2）

`hooks/guard.mjs`（1179 行）与 `hooks/protocol.mjs`：ZCode 路径的挂脚本，4.0 整段废弃。

- **纪律**：不修、不加功能、只许缩。行数有独立基线，涨了就红（`frozen-growth`）。
- **为什么不并入 K**：它在 `hooks.json` 六个事件上仍产生成本，但 DSH 侧的判定已全部上收
  `src/dsh` 与 `src/core`。改它不改变 DSH 的判定结果。
- **一处例外**：`layers:audit` 把 `hooks/` 按**母版**扫描（不许出现宿主名）。
  那条查的是「代码成色」，本文管的是「还要不要维护」——两回事，别互相引用。

## 六、M 记忆（18）

判据：**它带来的是线索，不是结论**。判定链不读它做放行决定。

| 位置 | 内容 |
|---|---|
| `src/memory/`（3） | `index` 唯一入口 / `tags` 四状态 / `workspace` 工作区身份 |
| `tools/`（8） | `brain.mjs` `brain-cosmic.mjs` `brain-view.html` `memory-audit` `memory-distill` `memory-recall-eval` `knowledge` `index-stale` |
| `tools/lib/`（7） | `brain-core` `brain-docs` `brain-regions` `brain-relate` `brain-text` `index-io` `index-registry` |

两条纪律已经写在代码里，不靠本文维持：`src/memory` 不 import `src/dsh`；宿主只准从 `memory/index.mjs` 进。

## 七、T 工具链（80）、E 扩展（5）、X 数据（131）、D 文档（47）

### T 工具链

`packages/core/tools/` 九十五件里，八十件是开发期工具（记忆的十五件已归 M）。
含闸门（`lint` `smells` `health` `mutate`）、文档（`docs-*` `library-*`）、
模块与索引（`modules-*` `manifest-*`）、基准（`bench-*`）、发版（`release` `version`）。
`.githooks/` 与 `.github/` 同属此列（两个目录，不进上面的 80 件）：只在提交与 CI 时跑。

### E 扩展

`packages/extended/` 五件：三座桥（Viking / Needle2 / Semantica）+ 契约 README + 一个测试。
**核心包不得 import 本包**——反向依赖一旦出现，删扩展就要动内核。

### X 数据

| 位置 | 是什么 |
|---|---|
| `packages/core/tests/`（126） | 测试与真实参数夹具；夹具随宿主 schema 过期，最容易忘 |
| `packages/core/assets/`（2） | `cortex.bin` 脑可视化资产 + 出处声明 |
| `packages/core/skills/`（3） | 三份 SKILL 文本，面向模型的规则表述 |
| 仓根清单 | `.claude-plugin/` `.zcode-plugin/` `cordis.patch.yml` `marketplace.json` `package.json` `stryker.config.json` |

### D 文档

`packages/core/docs/` 十九份（含 `drafts/` 一份）、`docs/` 十八份（含归档十份）、
仓根说明四份（`README` `CHANGELOG` `CONTRIBUTING` `INSTALL`）。
`HANDOFF.md` 虽在仓根，但**不进仓**，归 P。

## 八、跨目录的六处例外

| 文件 | 物理位置 | 归属 | 理由 |
|---|---|---|---|
| `eligibility-gate.mjs` | `adapters/dsh` | K | 适配层只该放方言翻译，闸的判定逻辑本身是内核 |
| `tool-kinds.mjs` `toolName.mjs` | `adapters/dsh` | K | 翻译错等于静默判错，后果与判定错同级 |
| `src/memory/*` | `src/` | M | 模块纪律禁止它 import `dsh`，判定链不经过它 |
| `hooks/guard.mjs` | `hooks/` | H | `layers:audit` 按母版扫它，但归属看「还要不要维护」 |
| `src/peak-cost.mjs` | `src/` | R | 只算钱，不改判据 |
| `HANDOFF.md` | 仓根 | P | `git ls-files` 查不到，clone 不带 |

## 九、改了哪类，走哪道闸

| 类 | 必过 | 缺陷记在哪 |
|---|---|---|
| **K 内核** | `bench:decision` 保持 100% + `layers:audit` + `gate:fast` | `wip/exp-lab-*` 的 KERNEL-DEFECTS |
| **R 外围** | `gate:fast` | `ARCH-MAP.md` 的缺口行 |
| **H 封存** | 行数基线不涨 | 不记（不修） |
| **M 记忆** | `memory:audit`、`memory:recall` | `MEMORY-4.5-PLAN.md` |
| **T 工具链** | `lint:gate` `health` `smells:gate` | `VERSION-PLAN.md` 对应版本段 |
| **E 扩展** | `test:bridges` | `extended` 模块行 |
| **X 数据** | `test` | `VERSION-PLAN.md` 1.7 节 |
| **D 文档** | `docs:lint` `docs:drift` `docs:refs` | 不记 |
| **P 私有面** | `privacy:gate` | 不入库 |

内核的额外一条：**改判据必须同时给复跑方式**。没有复跑的判定改动，等于没有改动——
这是分支 `wip/exp-lab-*` 上那份 `KERNEL-DEFECTS.md` 每条都带命令的原因。

## 十、复核

```bash
# 各类文件数（目录级；K/R/M 的分界靠本文清单，不靠这条）
find packages/core/src -name '*.mjs' -o -name '*.js' | wc -l   # 79 = K 48 + R 28 + M 3
find packages/core/tools -type f | wc -l                        # 95 = T 80 + M 15
find packages/core/tests -name '*.mjs' | wc -l                  # 126
find packages/core/docs -name '*.md' | wc -l                    # 25
```

三条机器兜底，已进闸门，本文不重复实现：

- `npm run modules:check-doc`：模块划分无重叠、无遗漏——**功能切法**的覆盖性。
- `npm run privacy:gate`：私有面清单已装、已跟踪文件零命中——**P 类**的真值。
- `npm run layers:audit`：母版不出现宿主名——**K 与 R 的上游约束**。

**归属层本身没有机器校验。** 加文件时按第一节四问自判，再同步本节数字；
判不清的，看它被谁 import：被 `pipeline.mjs` 直接调的多半是 K，被 `seams.mjs` 挂的多半是 R。

## 十一、维护

- **新增目录先归位再写代码**：没归位就写，等于默认它属于最近的那个目录。
- **本文与 `modules-list.mjs` 冲突时，以本文判据为准**，并同步改模块表的 `note`。
- **数字每季核一次**，只核数与清单是否对得上，不重写判据；判据要改，先提审。
