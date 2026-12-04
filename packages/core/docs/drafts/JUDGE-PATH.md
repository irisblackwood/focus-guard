# 判定路径（JUDGE-PATH）

> **状态**：实测档 · 2026-12-03 · 工具已建，生产侧待批
> **性质**：解释器已落地可跑；把路径写进审计需要决定，本节只给设计不改链。

要回答的问题只有一个：**这一次调用，到底哪几段跑了、哪一段判的、哪几段根本没跑。**

它和「函数算得对不对」是两件事。前者错了，后者再对也没意义——判在错的地方，
算得越准越糟。变异测试测的是「改坏了测试接不接得住」，它默认「跑的是该跑的那个函数」；
这个前提在本仓不成立，因为**声明顺序不等于执行顺序**。

---

## 一、AUDIT 现在答得出什么

实测 `.focus-guard/AUDIT.log`（2149 行，单会话 4 天）：

| 事实 | 值 | 说明 |
|---|---|---|
| 记录总数 | 2149 | 体积轮转按 5 MB / 30 天 |
| 带 `tool` 字段 | **10** | 99.5% 的行不知道说的是哪个工具 |
| 不同 `trigger` | 45 种 | 事件名与规则名混在一起 |
| `action=deny` | 28 | 判决 |
| `action=ask` | **0** | 一次也没问过 |
| 路径字段（stage/path） | **不存在** | 没有任何行说「跑了哪几段」 |

字段全集：`ts session seq chain ref action trigger level evidence pardon tool command run turn step`。
其中 `tool`/`command` 只在 2026-11-28 之后补的两处写入点出现。

一句话：**AUDIT 是判决书，不是庭审记录。** 它说「判了什么、凭什么判」，
不说「谁审的、有没有人该审没审」。

---

## 二、三种答不出的情形

**① 静默通过与从未执行，在日志里同形。**
一段跑完返回 falsy 不写行，一段压根没跑也不写行——两者都以「没有这行」呈现。
`evidence` 在 4 天里 deny 19 次，它跑过多少次、少跑了多少次，日志里查不出来。
内核里三条同族的病都是这一种盲：授权放大了范围看不出来、观察模式恒 false 看不出来、
指纹缺失整层跳过看不出来——**都是「闸在但没判」，而日志只能记「判了」。**

**② 判决只记规则名，不记执行段。**
`trigger: redline:rm-rf-root` 说的是命中了哪条规则，不是哪个函数产生的。
45 种 trigger 里，`reset-fired`、`kpi-settle` 是事件，`redline:…` 是规则，`evidence-gate` 是段——
三种东西共用一个字段，反查「哪一段判的」只能靠人记得代码。

**③ 图外三步不在声明里。**
`PRE_STAGE_ORDER` 锁 9 段，真实执行顺序在这 9 段之前还有：申辩（仅 `fg_appeal`）、
重复命令闸、第 3 层取证。三者直接写在 `preExecuteListener` 里，拓扑排序断言不到。
（这是 `KERNEL-DEFECTS` C1 的原文，此处不重复计入，只把它变成可观测事实。）
实测证实：任何一次调用，**先跑的两步都是图外的**，而文档口径是「红线最先」。

---

## 三、已建：判定路径解释器

`packages/core/tools/why.mjs`——用**真实监听器**跑一遍，钩子（`onStage`）埋在原链上。
不重排、不模拟：重排出来的顺序必然和真实顺序漂，而漂移正是它要测的病。

```bash
node packages/core/tools/why.mjs "rm -rf ./src"          # 为什么这条被问
node packages/core/tools/why.mjs --tool Write --cmd "…"  # 非 Bash 工具
node packages/core/tools/why.mjs --list                  # 只列声明顺序与图外步骤
node packages/core/tools/why.mjs "ls" --json             # 机器可读
```

三条真实输出（本机，2026-12-03）：

| 命令 | 判定 | 图内 | 图外 |
|---|---|---|---|
| `Glob packages/core/src/*.mjs` | allow | 9/9 全跑，顺序无偏离 | retryGuard → evidence |
| `rm -rf ./src` | ask | 5/9（后 4 段因 ask 短路） | 同上 |
| `rm -rf /` | deny | 1/9（红线即停） | 同上 |
| `fg_appeal`（表单不全） | deny | 0/9 | appeal 一步 |

它回答的正是「有没有跑在错误的函数」这一问，且答案是**逐段可读的**，不是一句「应该没问题」。

**隔离**：审计、审批单、案卷、会话状态全部重定向到临时目录，跑完即删。
真实 `.focus-guard` 与 `.ai/CASE_FILE.md` 零增长（`npm test` 的 audit-isolation 段可验）。

**锁**：`packages/core/tests/judge-path.test.mjs`（7 条）。钩子默认关闭，
坏了没有断言会红——而它是解释器唯一的数据来源。所以锁四件事：九段全跑的顺序等于
`PRE_STAGE_ORDER`、图外两步排在红线之前、拒绝后其余段不再执行、不传钩子时行为不变。

---

## 四、顺手读出来的四个数

1. **判定成本 93% 在一段**：`Glob` 全路径 293–300ms，其中 `risk` 272–278ms；
   其余 8 段合计不到 25ms（`wholeFile` 约 18ms，别的都是 0–1ms）。三次复测一致。
2. **一次 `ask` 写 3 行审计**，其中一行 `action=deny / trigger=gate:human-approval`
   ——请示被记成拒绝（`APPROVAL-UI` P6 已记，此处给出行数）。
3. **`ls -la` 在本机被 `hardCheck` 直接 deny**（提示「用 eza 替代 ls」）。
   这是 C5 的正面证据：指纹层在本机是活的，不是睡的；换机才睡。
4. **`evidence` 在会话首调时 fail-open**，warn 原文「本会话尚无状态文件」。
   这是设计（`evidence.mjs:206`），不是缺陷——但它说明「第 3 层在会话开头是空转的」，
   而这在判决书里完全看不出来。

---

## 五、还缺的一半：生产侧

解释器是**按需**的：它答「这条命令会怎么走」，不答「过去 4 天里哪次走错了」。
补这一半有三个方案：

| 方案 | 做法 | 代价 | 判不了什么 |
|---|---|---|---|
| A 每调用一行 | 每次调用写一行 `path` 数组 | 每行约 300 B，按量估每天数百行 | 无 |
| B 仅异常写 | 只在 `deny`/`ask` 时写一行 | 4 天 28 行（1%） | 放行路径的存活 |
| C 心跳汇总 | `status.json` 加一张段计数表 | 每 10s 覆写一次，体积不变 | 单次归因，只能看总量 |

**推荐 B + C 组合**，理由：判决书已经记了「判了什么」，缺的只是「判在哪个函数、跳过哪几段」；
异常路径才是需要归因的地方，而放行路径的存活由 C 的计数表守（某段 24h 计数为 0 就该报）。

B 的字段设计（待批）：

```json
{"action":"decision-path","stage":"eligibility","kind":"ask",
 "ran":["retryGuard","evidence","redline","writingGate","wholeFile","hardCheck","eligibility"],
 "skipped":["valueGate","volume","pollution","risk"],"offGraph":["retryGuard","evidence"],
 "ms":51}
```

落地成本：`auditActions` 加一行 `"decision-path": "verdict"`，`pipeline.mjs` 在 `kind !== 'allow'`
时写一次即可；`onStage` 钩子已经在了，不需要再动判定逻辑。

**未做的理由**：新增 action 会碰 `tests/audit-row-contract.test.mjs` 的形状契约，
且 4.1 未开工——先给设计，不为一个字段提前动内核。

---

## 六、复跑

```bash
node packages/core/tools/why.mjs "rm -rf ./src"                    # 看路径
node packages/core/tools/why.mjs --tool Glob --cmd "src/*.mjs"     # 全跑样例
node --test packages/core/tests/judge-path.test.mjs                # 钩子回归
node -e "const l=require('fs').readFileSync('.focus-guard/AUDIT.log','utf8').split('\n').filter(Boolean);console.log(l.length, l.filter(x=>x.includes('\"tool\"')).length)"  # 判决书覆盖率
```
