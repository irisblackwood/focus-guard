# 基准测试（Bench）

> **状态**：权威 · 适用版本 3.5.3 · 最后核对 2026-12-04

> 2026-12-04：`riskOf*` 改名 `scoreRisk*`（`05-judge` 一节），只改符号不动测量值——数字仍是 10-29 / 11-02 快照。
> 2026-11-19 核对：五类命令与实现路径全部可达、任务集实测 50 组 / 57 次调用与文中一致；
> 四处行号锚点已失效并改为符号名（见 第三节）。第一节、第二节 的延迟与 token 数字仍是 10-29 / 11-02 快照，本轮未重测——
> 引用前先看日期，本节不假装它们是当前值。

五类基准，各回答一个问题。全部零外部依赖，命令直接跑。

| 命令 | 回答什么 | 实现 |
|---|---|---|
| `npm run bench:decision` | 判定准不准、误不误伤、热路径多快 | `packages/core/tests/decision-bench.mjs` |
| `npm run bench:tasks` | 一整件任务在 FG 下能不能走通（50 组真实调用串） | `packages/core/tests/task-bench.mjs` + `task-suite.json` |
| `npm run bench:cost` | 花了多少 token/USD、拦了什么、误伤多少 | `packages/core/tools/bench-cost.mjs` |
| `npm run bench` | 常驻注入占多少字符/token | `packages/core/tests/token-bench.mjs` |
| `npm run eval` | 对攻击样本的拦截率（`guard.mjs` 路径） | `packages/core/tests/threat-eval.mjs` |

---

## 〇、任务测试（task bench，50 组）

判定基准测"单条判定"，任务测试测"**一整件任务**能不能走通"：一组 = 一串真实调用
（读 → 改 → 跑测试 → 查日志），任何一环被错拦整组即失败。数据在 `tests/task-suite.json`。

覆盖 6 类：只读探查（T01-T10）、代码修改（T11-T18）、命令执行（T19-T30）、
高危操作（T31-T36）、资格闸（T37-T41）、边界与误伤敏感（T42-T50）。

```
50 组 / 57 次调用     组通过率 100%     调用准确率 100%
误伤 0     漏拦 0     延迟 p50 2.04ms / p95 67.24ms
```

`--group T31` 单跑一组，`--json` 机器读。首轮（修复前）与修复后的对照见 CHANGELOG「未发版」节：
`psql -c 'DROP DATABASE'` 曾被引号豁免漏拦、`rm -rf ./dist` 与 `/tmp/...` 被资格闸误伤、
`Write` 到 `C:\Windows\...` 未被系统路径闸拦——四处都由这套测试发现并修掉。

### A/B 对照（FG 关 vs FG 开）

`npm run bench:tasks -- --ab` 跑两遍同一套任务：A 组直通（等价于插件禁用），B 组走真实判定。

```
A 组（FG 关）  可完成 57/57   延迟 p50 0ms / p95 0ms
B 组（FG 开）  合规   57/57   延迟 p50 2.09ms / p95 68.09ms
FG 介入        15 次拦截（应当拦 15 / 误伤 0）
热路径开销     p50 +2.09ms / p95 +68.09ms
```

- 「应当拦 15 / 误伤 0」是目前的口径：15 条拦截全部落在任务集标注为「应拦」的调用上
- p95 的 +68ms 是**新命令首次**付哨兵冷启动；重复命令走缓存（见第一节）
- `--control` 只跑 A 组

### 纯净 A 组（零 FG 导入，`npm run bench:control`）

上面 `--ab` 的 A 组只是"把闸跳过"，**FG 模块仍被 import**。要真正纯净用独立进程跑：

```
A 组（纯净）：50 组 / 57 次操作
  实际执行    27（真实 fs 操作）
  仅记录      30（Bash 命令，控制组不实跑）
  失败        0
  延迟        p50 0.323ms / p95 0.842ms（无任何闸）
  FG 模块加载  0
```

纯净性由三条硬约束保证，脚本自校验：

1. **不 import 任何 `packages/core/src/` 模块**——文件里出现 `from '…src/…'` 即 exit 2
2. 不读 FG 状态、不写审计、不注入系统提示
3. **Bash 一律不实跑**，只记录（夹具目录不是仓库、Windows 无 `ls`/`pwd` 语义，实跑只会制造无关噪音）

对照结论：无闸时 57 次操作全部可完成、延迟 p50 0.32ms；有 FG 时同样 57 次全部合规，介入 15 次，p50 +2.09ms。

若要**会话级**纯净（真 agent 会话、真 token 统计），本安装没有 `dsh headless`（已实测回落到 web 的帮助），
只能手动开一个未安装 FG 的 profile 跑同批任务——那属于人工 A/B，不在脚本范围内。

---

## 一、判定基准（decision bench）

固定 15 条用例 × 10 轮 = 150 次真实 `preExecuteListener` 调用，覆盖：

- **红线层**：`rm -rf /`、`git push --force`
- **第 1.5 层**：环境替代（`cat` → `bat`）
- **第 1.4 层**：整文件读取闸（>300 行无 offset）
- **体积闸**：`Grep content` 无 `head_limit`
- **资格闸**：`npm publish` 无授权
- **取证闸**：有会话状态、未读即改；另有"无状态文件 fail-open"对照用例
- **不得误伤**：`ls -la`、`git status`、写新文件、分段读

输出三个指标：

```
准确率   100.00%
误伤率   0.00%（期望放行却被拦）
延迟     p50 0.46ms / p95 7.37ms / max 8.26ms      ← 2026-10-29 快照
```

**基线**：`packages/core/docs/BENCH-BASELINE.json`。`--update` 覆盖（`_latencyNote` 由脚本写入，不会丢）。
不达基线（准确率掉 2 个点以上、**p50 超基线 ×2**、或 p95 超 100ms）即 exit 1。

**为什么相对回归看 p50 不看 p95**（2026-10-29 修）：延迟是**双峰分布**——5 个 Read/Grep 用例
6.9–8.0ms，其余 10 个 0.16–0.84ms；5/15 ≈ 33% 的样本落在慢峰，所以 p95 必然停在 7–8ms 一带。
p50 落在快峰（0.5ms），更能代表「典型一次判定」的成本。容差 ×2 能抓住「整体变慢一倍」。

| 用例 | p50 | p95 |
|---|---|---|
| `small-file-allow` | 8.04 | 8.70 |
| `whole-file-deny` | 7.49 | 8.61 |
| `grep-broad-dir-deny` | 7.14 | 8.76 |
| `grep-narrowed-allow` | 7.11 | 8.12 |
| `whole-file-offset-allow` | 6.91 | 8.03 |
| 其余 10 条（Edit / Bash / 无状态） | 0.16–0.84 | ≤1.38 |

**7–8ms 的成因未定位**。已排除三个假设：`statSync`（实测 0.017–0.026ms）、状态文件新建/复用
（固定会话 + `clearSession` 后仍 7.5ms）、`saveState` 的 `rename`（改成直写后仍 8.0ms）。
下一步该查 `volume.mjs` 的三闸（`judgeReadGate` / `judgeGrepGate` / `judgeCatGate`）——
慢的 5 个用例全是 Read/Grep，而 Edit / Bash 类都在 1ms 以下。

> **撤回两个数**：早先注释里写过「固定 sessionId 对照 p95 1.03ms」「真实热路径 1.16ms」。
> 那两个是在**行为错误**状态下测的（9 个用例串味、准确率 94%），不能引用，已删。
> 另：旧基线 p95 = 2.37ms 与 byCase 里 7.3ms 的用例自相矛盾（整体 p95 不可能低于所有用例的 p50），
> 已随本次重定一并作废。

### 已知热路径成本（实测，不是估算）

加缓存前：

```
plain-ls-allow           p50 60.04ms   p95 70.55ms   ← Bash 类
plain-git-status-allow   p50 60.41ms   p95 62.71ms   ← Bash 类
其余 12 条用例            p95 ≤ 2.8ms
```

差异来自第 2 层语义判定：每条 **Bash 命令**会调一次 `sentinel.py`（python 子进程 ≈60ms）。

加缓存后（2026-10-18，`scoreRiskSentinel` 按命令内容缓存成功结论）：

```
判定基准              准确率 100%  误伤率 0%
延迟                  p50 0.36ms / p95（旧基线，已作废，见「数据快照」）
```

语义说明：
- **只缓存成功结论**。超时、缺 python、解析失败一律不缓存——下次仍重试，不把错误固化成判定。
- 缓存键 = 命令原文（`Map` + LRU，默认容量 500）。`FG_SENTINEL_CACHE=0` 关闭，`FG_SENTINEL_CACHE_SIZE` 调容量。
- **每条新命令的首次判定仍要付约 60ms**（python 冷启动）；缓存收益在重复命令（重试、复测、同一脚本多轮）。
  想连首次也压掉，只能把哨兵改成常驻进程——未实施。

`FG_BENCH_ITER` 调节轮数、`FG_BENCH_P95_MS` 调节延迟阈值。

---

## 二、成本/效果基准（cost bench）

### 数据快照（唯一数字源，2026-11-02）

> **口径**：本表是**唯一数字源**。`ARCH-MAP.md`、`PROFILE-TUNING.md`、`VERSION-PLAN.md` 与各 `HANDOFF-*.md` 只留结论并指回本节，不再复制数值。
> 引用前先看日期；本表之外的同类数字一律视为过期。

| 指标 | 值 | 口径 / 日期 |
|---|---|---|
| 判定延迟（主指标） | **p50 0.51ms** | `BENCH-BASELINE.json`，2026-10-29 重定 |
| 旧 p95 基线 | **已作废** | 与 byCase 7.3ms 自相矛盾，见 `BENCH-BASELINE.json` 的 `_latencyNote` |
| A/B 前缀 | A 538,599 tok / B 1,510,638 tok | 2026-10-18，两臂步数 3 vs 9，**不可比** |
| 固定开销 | 572 tok/步（工具 311 + 系统 261） | 2026-10-19 |

不跑模型，只汇总已落盘的数据：

| 来源 | 指标 |
|---|---|
| `.ai/CASE_FILE.md` 【五】成本台账 | token、USD、按模型分布 |
| `.focus-guard/AUDIT.log` | `deny` 次数、理由分布（`trigger`） |
| 同上 `appeal-granted` | 误伤后获准条数 → 误伤比 = 获准 / 拦截 |

```powershell
node packages/core/tools/bench-cost.mjs
node packages/core/tools/bench-cost.mjs --since 2026-10-18 --json
```

### A/B 对照协议（回答"FG 值不值"）

> **2026-10-22 重写。** 旧协议只有三条，没规定主指标，于是 10-18 那轮把"命中率 +23.2pp"
> 当成了成绩——而它是步数伪影。旧协议也没要求校验代码状态，于是 10-19 那轮在
> 「路径 bug + Grep 闸不可达」的带病版本上跑完就写了结论。
> 以下为修订版，**重测一律照此执行**。

#### 一、两臂必须只差一个插件

| 臂 | profile | 校验方式 |
|---|---|---|
| A（FG 关） | `clean-a` | `dsh --profile clean-a --dump-config` 条目数 = `web` − 1 |
| B（FG 开） | `web` | 同上 |

`clean-a` 是 `web` 的副本删掉 `focus-guard`，`node_modules` 用 junction 共享。
**每次改完 `clean-a` 配置必须重启该实例**，否则测的是旧配置。

#### 二、开跑前的三项体检（缺一项结果即作废）

1. **代码状态**：`npm run test:all` 全绿，且 `tests/real-schema-gates.test.mjs` 在列
   —— 它用真实工具参数，是"闸到底可不可达"的唯一保证
2. **工具面**：两臂 `--dump-config` 的 tools 条目数必须相同（REA 之类的 MCP 必须两边都关）
3. **时段**：两臂必须落在同一计价时段（谷价/峰价不可混）

#### 三、必记字段（少一个就没法判）

| 字段 | 为什么必须记 |
|---|---|
| **步数（step）** | 不记步数，所有「每步」指标都是假的 |
| 工具调用数 | 两臂必须相等；不等说明任务走了不同路径，不可比 |
| **未缓存输入** | 主指标，见下 |
| 缓存读 | 分母来源，单独看无意义 |
| 输出 tokens | 常被忽略，但它计入成本 |
| 成本 USD | 同段价才可比 |
| 拦截数 | 解释步数差异的唯一依据 |

#### 四、主指标与参考指标

- **主指标：未缓存输入 / 会话。** 它只数真正新算的 token，不被步数操纵。
- **参考指标：命中率。** 报命中率**必须同时报步数**；只报命中率一律视为伪影。
- 禁用指标：「每步 token」「每步成本」——分母被步数稀释，方向可能反。

#### 五、判定规则

| 未缓存输入中位数 | 成本中位数 | 判定 |
|---|---|---|
| 降 ≥10% | 不升 | **FG 有正收益** |
| 持平 | 升 | FG 是纯摩擦 |
| 上升 | 升 | FG 有害，需查误伤 |

#### 六、禁止清单（每一条都是踩过的坑）

- ✗ **用合成参数**：`output_mode` / `head_limit` 真实工具不存在（`session-002c143b` 实测）。
  夹具参数必须来自真实调用记录。
- ✗ **跨峰谷价比较**：周日谷价 vs 周一峰价，成本不可直接比。
- ✗ **用「每步」指标下结论**：3 步 vs 9 步，分母不同。
- ✗ **单看命中率**：拦截导致步数变多，会把命中率机械抬高。
- ✗ **n < 5**：单次差异会被缓存命中率淹没。

#### 七、记账

每轮 A/B 结束，把两臂数据追加到下面的「历史样本」表，**必须写明日期、会话 id、
代码版本、以及是否作废及理由**。作废的样本保留，不要删——它们是防复发的证据。

注意：关 FG 的轮次**不会写** `AUDIT.log`，所以拦截数只能从 B 臂拿，A 臂的 0 拦截
是"没记录"而不是"实测无误报"，两者不可混为一谈。

### 熔断浪费（fuse-waste，2026-10-19）

`AUDIT.log` 每行自 2026-10-19 起带 `turn`（回合号）与 `step`（回合内步号）。来源**只有一个**：
宿主 `agent/pre-step` 的载荷 `{ messages, turn, step, signal }`（`dsh-agent-loop/lib/index.js:956`）；
`tools/pre-execute` 的 exec 里没有这两个字段（`dsh-tools/lib/index.js:3239`）。
所以位置由 `src/dsh/traceMeta.mjs` 记录、`src/core/audit-writer.mjs` 的 provider **单点注入**，所有写点自动受益。

口径（别改，改了历史就不可比）：

- 熔断点 = 本回合第一条 `action:"stall-fuse"` 时的 `(turn, step)`
- `action:"fuse-waste"` 只在 `agent/turn-stopping` 结算**真熔断过的回合**：`wasted = 回合末 step − 熔断 step`
  （被拦也算一步；被拦的是什么另查同回合的 `deny` 行）
- **按会话独立计数**：每个会话的 `step` 从 1 重新开始，**跨会话不可相加**
- 2026-10-19 之前的行没有 `turn`/`step` → **无法回溯**；`bench:cost` 会单独报"带元数据 N 次"，不假装能算

```powershell
node packages/core/tools/bench-cost.mjs          # 人读：熔断次数 / 带元数据次数 / 按会话的熔断后步数
node packages/core/tools/bench-cost.mjs --json   # 机器读：report.fuseWaste
```

正常回合**零写入**（只有熔断过的回合才有 `fuse-waste` 行），所以不会把审计文件撑大。

#### 历史样本（**全部作废**；保留是为了不再踩同一个坑）

| 日期 | A 臂 session | B 臂 session | A 臂（FG 关） | B 臂（FG 开） | 作废理由 |
|---|---|---|---|---|---|
| 2026-10-18 | 未记录 | 未记录 | 538,599 tok / $0.0306412 / 3 步 / 8 调用 / 0 拦截 | 1,510,638 tok / $0.0311278 / 9 步 / 8 调用 / 7 拦截 | 两臂步数 3 vs 9 不可比；命中率 +23.2pp 是伪影 |
| 2026-10-19 | 未记录 | 未记录 | 739,083 tok（187,076 未缓存 + 548,224 缓存读 + 3,783 输出）/ $0.031976 / 命中 74.6% | 231,544 tok（50,561 + 175,360 + 5,623）/ $0.011484 / 命中 77.6% | **带病测量**：B 臂在「路径按宿主 cwd + Grep 闸合成参数」两处 bug 未修时跑的，3 道闸静默放行，归因不成立 |

注意 早期两次采集**没有落 session id**（真话，不补编号）；2026-10-22 起的面板基线带 id，见仓库根 `panel-runs.json`。

注意 **同一个「A/B」标签挂着方向相反的数字**（10-18 是总 token +180%，10-19 是 −69%）。
引用前先看日期。本表是唯一数字源；`ARCH-MAP.md` 与各 `HANDOFF-*.md` 只留结论并指回本表。

**10-18 那组的解读（伪影机制，值得记住）**：两臂工具调用完全相同、工具面几乎相同
（251 vs 253 个），总 token 2.80× 来自 B 组 7 次拦截触发的 6 个额外 step；成本只 +1.59%，
是因为缓存读取单价仅为未缓存价的 1/50。因此：

- 「每步 token −6.5%」「每步成本 −66.1%」都是 3 步 vs 9 步的分母稀释，**不能当效率提升**
- 「缓存命中率 +23.2pp」是步数机械抬高的伪影（首步前缀被摊薄），不是缓存优化
- 真正可比的输入侧指标是「未缓存输入/会话」：184,582 → 169,443（−8.2%）
- 注意 2026-10-18 是周日（谷价全天），周一采集需按峰价重算，否则成本不可直接比

**10-19 那组为什么也作废**：它看起来对 FG 极有利（总 token −69%、成本 −64%），
但 B 臂跑在带病版本上——整文件闸与取证闸按**宿主 cwd** 解析相对路径（会话 cwd 不同即
`statSync` ENOENT → fail-open），体积闸建立在 `output_mode`/`head_limit` 这些**真实工具
不存在的合成参数**上。三道闸当时都在静默放行，所以那个降幅**不能归因给 FG**。
修复见 `src/dsh/guard/tooling.mjs` 的 `resolveToolPath` + `tests/real-schema-gates.test.mjs`（7 条真实参数回归）。

**当前状态：没有一组可用的 A/B 数据。** 要回答「FG 值不值」，必须在全绿的当前版本上按
上面的协议重跑，n ≥ 5。

---

## 三、Token 基准

`npm run bench` = 常驻开销（技能目录 + 工具 schema + 系统提示注入）。
FG 当前注入：非 Windows **237** 字符（`focus-guard-rules` 222 + `focus-guard-cost` 15）；
Windows **391**（再加 `focus-guard-env` 154）。改动注入正文后应重跑。

### 四个「注入体量」数字，别混着用（2026-10-22 辨析）

| 数字 | 含义 | 出处 |
|---|---|---|
| **222** | `SESSION_RULES` 静态文本（149 全角 + 73 半角，含 FUSE_PHRASE） | `constants.mjs` 的 `SESSION_RULES` |
| **237** | DSH 侧实际注入 = 222 + `focus-guard-cost` 15（**不含**执行体段） | `src/dsh/seams/runtime.mjs`（`focus-guard-cost` 段） |
| **391** | Windows 上实际注入 = 237 + `focus-guard-env` 154（2026-11-28 起） | `src/dsh/seams/prompt-rules.mjs`（`focus-guard-env` 段） |
| **300** | `npm run bench` 读数 = guard.mjs stdout（222 + JSON 信封 78；工作区有 `HANDOFF.md` 时 +46 = 346） | `token-bench.mjs` |
| **3152** | 场景加权合计（另一维度，别与上面三个直接比） | `ARCHITECTURE.md` 的「常驻注入的体量」表 |

> **2026-11-28 补 `focus-guard-env`**：只在 Windows 且本机探测到对应 shell 时才注入——
> 非 Windows 是**空串**，一个字节都不占；这正是它不并进 `SESSION_RULES` 的原因
> （那段对所有平台都成立，且被逐字镜像锁着 222）。

> **2026-11-19 核对**：本表原先写的是行号（`constants.mjs:61` / `seams.mjs:269` / `pipeline.mjs:1068`）， <!-- legacy:ok -->
> 四处**全部失效**——`pipeline.mjs` 已从千行缩到 131 行，`seams.mjs` 从 269 行缩到 141 行，
> `SESSION_RULES` 在 `constants.mjs` 的 104 行而非 61 行。行号是**代码位置的快照**，
> 重构一次就全错，且没有任何判据能发现（`docs:lint` 只查路径存不存在，不查第 N 行是不是那个符号）。
> 故本表改为只写**文件 + 符号名**：符号名会改名，但不会像行号那样每次搬代码都骗人。

注意 **545 那个脏数已清掉**（2026-11-26 实测）：89 字版本核验假警报已由 `guard.mjs` 的
「读到副本带『已封存』标记就跳过」修掉，ZCode 注册表核验改为 `FG_ZCODE_DEPLOY_CHECK=1` 显式开启。
现读数 300 = 222 规则 + 78 JSON 信封；工作区有 `HANDOFF.md` 时 346。

注意 **折算口径**：旧文写「4 字符/token ≈ 110 tokens」是英文口径，用于中文会低估约 3 倍。
中文按 `1 token ≈ 1.2~1.5 汉字`（`RULES.md` 口径）折算，222 字 ≈ 148~185 tokens。

## 四、威胁评测

`npm run eval` 跑的是 **ZCode 路径**（`hooks/guard.mjs`）的攻击样本集。
DSH 原生插件的判定基准看第一节，两者互补：一个测规则覆盖面，一个测链路准确率与延迟。
