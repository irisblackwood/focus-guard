# 内核问题清单（KERNEL-DEFECTS）

> **状态**：实测档 · 2026-12-03 重写 · 3.6.1c 缺陷台账的前身
> **性质**：只登记，不改代码。每条带复跑方式，数可重算。

## 范围：只算内核

上一版把 `packages/core` 整个算进来了，于是记忆层、文档工具链、封存壳的问题也占着「内核缺陷」的名义。
按 `MCP-4.0-PLAN` 的定义，内核指 **P1 判定内核 + P2 状态审批**，落成代码是：

| 属于内核 | 目录 |
|---|---|
| 判定链与定序 | `src/dsh/pipeline.mjs`、`src/dsh/guard/*` |
| 母版判定逻辑 | `src/core/`（redlines / checkEligibility / decisionEngine / state / approvals / stageGraph …） |
| 适配闸 | `src/adapters/dsh/eligibility-gate.mjs` |
| 审计写入 | `src/core/audit-writer.mjs`、`src/dsh/audit.mjs` |

**不属于内核**：记忆层（`tools/lib/brain-*`、索引）、文档工具链（`tools/docs-*`、`library-*`）、
封存壳（`hooks/`）、测试体系本身。这些问题的去向见文末对照表——不是不算问题，是不占内核的名义。

---

## 分级

标准一条：**这个错会不会让你在不知道的情况下得出错结论。**

| 级 | 含义 | 条数 |
|---|---|---|
| **A** | 会让结论出错，且出错时不报警 | 3 |
| **B** | 内核里立了规矩，实际没生效 | 4 |
| **C** | 结构性隐患，条件变了就出错 | 7 |

共 14 条。全部实测，全部可复跑。

---

## A. 会让结论出错，且不报警

### A1 自评口径系统性高于实际

内核自己报的三个数，逐个对照：

| 自报 | 实际 | 复跑 |
|---|---|---|
| 技术映射表「已机械化」 | 只认 `--force` | `python src/dsh/sentinel.py --cmd "git push origin main"` → 0.0 |
| 审计日志「已清理」 | 同一份清了 776 次 | `grep -c residue-check .focus-guard/AUDIT.log` |
| 覆盖率 100% | 基准 15 条零覆盖 | `npm run quality:audit` + `node tests/decision-bench.mjs` |

**后果**：内核说得出「我做了什么」，说不出「我哪里没做到」。前者可自报，后者必须有对照。
**落点**：3.6.1「自评口径对齐」（覆盖率须由基准反推，分母不得由映射表提供）。

### A2 惩罚只记动作，不记效果

`kpi-not-delegated` 82 次，其中 78 次来自同一会话，横跨 4 天（11-20 二十七次、11-22 四十一次、
11-24 十次），间隔中位 **72 秒**。不是重复计数——分扣了 390，行为没变。

**后果**：日志显示「管得很严」，真实效果为零。扣完分没有任何地方检查「下次还犯不犯」。
**落点**：未排期。建议与 A1 同批——惩罚类记录必须带「后续是否复发」字段，否则闸永远不知道自己有没有用。

### A3 判定基准不可信

`node tests/decision-bench.mjs`：

| 指标 | 值 | 判据 |
|---|---|---|
| 准确率 | 100.00% | 15 条用例上的 100% |
| 误伤率 | 0.00% | 同上 |
| p50 | 5.53ms | 基线 0.45ms，**超容差 ×2** |

**两个问题叠在一起**：覆盖窄（15 条不含任何漏拦样本），自身又已红。
**后果**：「准确率 100%」这句话在任何报告里都不能用——分母是挑过的。
**落点**：p50 收敛并入 3.6.1 自评口径；扩容进 3.6.x 清理批次。

---

## B. 内核里立了规矩，实际没生效

> 原 B1「硬校验层从未执行」2026-12-03 复核为误判，已降级为 **C5**。B 级实为 4 条，
> 编号不重排——`VERSION-PLAN` 与外部对照表都引着 B2/B3。

### B2 消费人工批准时扩权为工具级通行证

`grants` 表用工具键（`Map<tool, entry>`），这本身没问题——`fg_apply` 申请的就是工具权限。
问题在**人工批准那条路**：`approvals.mjs` 注释写「授予该工具**一次** ttl=turn」，
纪律②写「不允许一条批准放行多次」，而 `eligibility-gate.mjs:456` 拿到批准的同一瞬间
`grants.grant(tool, ttl:'turn')`，发出的是**本回合该工具不限次**。承诺与实现相反。

实测（同一会话，只跑门槛命令 `rm -rf`，走真实 `preExecuteListener`）：

| 状态 | `rm -rf src/` 的最终结果 |
|---|---|
| 未授权 | `ask`（走 `strictGateHit` 人工闸） |
| 授权过 Bash 一次（哪怕只为跑 `npm test`） | `allow`（闸返回 `pass`） |

原因：`gateToolCall:452` 的 `grants.has(tool)` 排在 `strictGateHit`（505）之前，
且只看工具名、不看 `reason` 是不是不可逆。

**真实触发 0 次**：2139 条日志里 `approval-consumed` / `ptc-auto-grant` /
`ptc-irreversible-blocked` 全为 0。所以不是「正在漏」，是「链一旦启用就错」。

**可绕过范围**：同类不可逆操作（另一条 `rm -rf`）。红线层在闸之前，`rm -rf /` 之类仍直接拒。
**不要把不在门槛清单的命令算进来**——`git reset --hard`、`curl … | bash` 未授权时也是 allow，
那是门槛覆盖面问题，与本条无关。

**复跑**：`node packages/core/tests/defect-repro-b2.mjs` → 未授权 `ask`、授权后 `allow`。

**落点**：4.1 第 17 条（2026-12-03 定）。人工批准改发**命令级键**：`grants.grant` 的键由裸
`tool` 改为 `${tool}::${approvalId(tool, command)}`，判定时先查工具级键（`fg_apply` 的）再查
命令级键。同一条命令重试不必再问，其它命令仍要批。
不采用「把 `grants` 全部改成命令指纹」——那会废掉 `fg_apply` 的工具级语义。

**同族未纳入**：`grantFromAppeal`（716 行）同样发工具级键，但它和红线凭据联动——
`eligibility-gate:609` 按**红线名**查 `redline:<name>`，与命令无关。要命令级化得同时改红线层，
范围比本条大，单列评估。

**文案侧另见**：同一条缺陷在界面上表现为「需人类确认**一次**」，与人实际拿到的授权不符。
审批卡片的其余九处问题见 [`APPROVAL-UI.md`](APPROVAL-UI.md)。

### B3 阈值不可达，`ask` 是死代码

`RISK_ASK_THRESHOLD = 0.85`，单条规则上限 0.6。任何**单一向量**的动作结构上过不去。
`OBSERVATION = { effective: false }` 全仓无写入点，`ask` 分支永不成立。

实测：`git reset --hard` 被启发式判 `history_overwrite`（risk 0.60）→ 结果 `allow`。
2139 条真实日志里 `ask` 出现 **0 次**。

连带一处：`FG_MODE=lite` 跳过 6 段，其中包括唯一可能产生 `ask` 的 `risk`。
那条路既然不可能 `ask`，**lite 与 full 的裁决完全相同**（已实测：6 条命令两种模式下逐条同结果）——
lite 是个名义上存在、实际无差别的开关。

**落点**：4.1 第 13 条（合成改阈值可达）+ 第 14 条（观察模式给出口）。

### B4 三套规则表并存，修复只进了兜底

python 7 条 / js 6 条 / 母版 7 类。15 条样本里 3 条数值不同，且差异**单向**：
`Remove-Item -Recurse` 在 py 侧 0.6、js 侧 0.9——2026-10-18 的「按目标分级」只写进 js 兜底，
**默认后端 python 没跟**。

**后果**：有 python 的机器上修复不生效，无 python 时才生效。修好的那份是兜底，没修的那份是默认。
**落点**：4.1 第 15 条（python 规则由 js 同源生成）。

### B5 破坏性动作按「词」判，不按「可回滚」判

| 动作 | 回滚性 | 现状 |
|---|---|---|
| `git reset --hard` | 不能（未提交） | 0.60 放行 |
| `git clean -fdx` | 不能（未跟踪） | 0.60 放行 |
| `curl … \| bash` | 执行内容不可知 | 0.55 放行 |
| `history -c` | 不能（毁证据） | 0.00 放行 |
| `rm -rf /tmp/x` | 能 | 0.30 放行 |

**后果**：`rm -rf src/` 该拦、`rm -rf /tmp/x` 不该拦，两者词面几乎相同；
`git checkout .` 一个危险词都没有，却丢光工作区。**同一套词表给出两种错**。
**落点**：3.6.x 清理批次——换轴须先有真实样本。叠上 B2 之后，这条的优先级要提前：
授权一放，词表就是唯一防线。

---

## C. 结构性隐患

### C1 定序声明只覆盖了九段里的九段

`stageGraph` 的卖点是「顺序变成可断言的东西」，`PRE_STAGE_ORDER` 锁住 9 段：
`redline → writingGate → wholeFile → hardCheck → eligibility → valueGate → volume → pollution → risk`。

但真实执行顺序在这 9 段**之前**还有三步：申辩（`fg_appeal`）、重复命令闸（`retryGuard`）、
取证闸（`evidenceStage`）。三者都直接写在 `preExecuteListener` 里，**不在图里**。

于是：`redline` 声明了 `before` 全部 8 段，注释写「它是最硬的拒绝，且拒绝不需要任何前置信息」，
而 `evidenceStage` 实际先于它执行。**声明是对的，图的边界是错的**——
「红线最先」这个意图恰好落在图外，断言不到。

**后果**：定序的承诺只对一半流程有效；改这三步的顺序，没有任何测试会红。
**落点**：未排期。把三步纳入 `PRE_STAGES`（或显式声明它们在图外及其理由）。
**已可观测（2026-12-03）**：`tools/why.mjs` 用真实链跑一遍并逐段列出，`tests/judge-path.test.mjs`
锁住了「图外两步先于红线」这一事实。本条不再是文档里的一句描述，而是每次可复算的输出——
但**可观测不等于已修**：顺序仍不可断言，仍没有东西会在改错时变红。

### C2 判定层 27 处 fail-open，异常即放行

`grep -c "fail-open" src/dsh/` → **27**（内核判定层），母版 `src/core/` 另有 7 处。

设计意图是「绝不阻塞宿主主流程」，头注释写明。但代价没被量化：
判定段自身抛异常时，该段当次不判、也不写审计。异常次数**没有任何出口**——
只有 `warn`，而 hook 环境下 stderr 没人看。

**后果**：判定引擎越不稳定，放行越多，而观测面看不出来。与 A1 同根（只记动作不记效果）。
**落点**：未排期。fail-open 必须留审计行（`decision:"error"`），否则「这层判过没有」不可回答。

### C3 会话标识退化

2139 条日志里 38 个会话值，其中 `dsh-native` **16 条**——取不到会话 ID 时的哨兵值。
`approvals.mjs` 纪律④把「绑会话」当作防线（A 会话批的 `rm -rf` 不能被 B 会话消费），
哨兵值让这 16 条记录的会话维度失效：所有退化记录共享同一个身份。

**后果**：不常见，但一旦发生，会话绑定这条防线静默消失。
**落点**：未排期。退化时写审计行，并在同一会话内不允许消费别人的批准（现状已拒，但身份相同就拒不掉）。

### C4 重试守卫的成功路径不留事件

`retryGuard.mjs:67`：成功即 `seen.delete` 返回，不留事件。
**后果**：「重试成功率」恒为 0/0，4.7 剂量曲线没有分母。
**落点**：4.7 第 3 条前置项。

### C5 硬校验层的生效取决于本机（原 B1，复核后降级；2026-12-03 已补留痕）

规则源是**仓根** `.ai/env-fingerprint.json`，不是 `packages/core/.ai/`。本机实测：文件在，
map 五条（`grep→rg` `find→fd` `ls→eza` `cat→bat` `sed→sd`），`hardCheckStage` 用
`cwdOf(exec)` 取会话工作区，读得到——**本层在本机是生效的**，不是「从未执行」。

上一版记「从未生成」是找错位置。真问题是**执行与否取决于本机**：

| 条件 | 结果 |
|---|---|
| 读到指纹 | 段首命令命中 map → deny |
| `.ai/` 未随 clone 过来 | 首次会话启动后台补齐；补不上则整层 fail-open，只 warn 一次 |
| 会话 cwd 未传（进程 cwd 是安装目录） | 同上 |

`.ai/` 是私有面，设计上不进仓（平台相关，换机必须重生成）。但**它不会一直缺**：

> **2026-12-03 复测更正**：上一版写「clean clone 上这层一直睡着」——错。
> 那次探针只调了 `apply()`，从未发 `agent/created`，会话启动缝根本没跑，于是把「没触发」
> 读成了「不会生成」。补上事件后实测（`dist/cleanroom/probe3.mjs`）：`agent/created` 后
> **0.5s 内** `.ai/env-fingerprint.json` 落盘，同会话下一条 `grep -r needle .` 即被 `deny`。
> 也就是说这层在首次会话启动就自愈，日常并不睡。

本条剩下的不是「一直睡着」，而是**三种补不上就静默失明**的情形：

| 条件 | 现象 |
|---|---|
| `tools/env-fingerprint.mjs` 缺失 / spawn 被拦 / 目标目录只读 | 生成器不产出，层睡着，只 warn 一次 |
| `FG_ENV_FP_AUTO=0` | 主动关闭，层睡着 |
| 长驻进程跨过 `probe.nextAt`（12h 起翻倍） | 只在会话启动补探，长会话里规则表会过期 |

在 3.5.4 里这三种都由同一行 `warn` 覆盖、不写审计——正是下面补的那一行要接住的。

**2026-12-03 修（留痕这一半）**：`hardCheckStage` 读到 `map` 为空即写一行
`stage-skipped`（`trigger=hardCheck`、`reason=no-fingerprint`、`path=实际查找位置`、
`level=null`），按「会话 × 段」去重——缺指纹的环境里不会每条命令一行。
至此「睡着」与「醒着没命中」在日志里可分：前者有 `stage-skipped`，后者一行都没有。
`reason` 现在是唯一值，加第二个跳过原因时须同时扩 `auditActions` 的注释。

实测（`tests/hardcheck-skip-audit.test.mjs`，7 条）：缺文件 / 非法 JSON → 各一行且路径为
`<cwd>/.ai/env-fingerprint.json`；`map:{}`（层醒着）→ 不写；同会话三次调用 → 仍一行。

**报表侧（2026-12-03 同日补）**：`node packages/core/tools/log-audit.mjs` 新增「段跳过」一节——
按 `trigger · reason` 归并，报**行数 / 会话数**（一行代表一个会话，按行报会把「一个会话跑一整天」
读成「很多会话都睡着」），并列出实际查找位置。0 行时明写「本项自 2026-12-03 起才写，
此前的日志查不出跳过」——这一句是防误读的全部，删了它 0 行就会被读成「从没跳过」。

**仍未做的一件**：跳过数进「自评覆盖率」的分母。那要先有分母本身的口径（每个会话本该判几次），
属 3.6.1 A1；现在的状态是**可在报表里看到、但不参与任何比率**。
**复跑**：`node packages/core/tests/hardcheck-skip-audit.test.mjs`（判据侧 7 条）、
`node packages/core/tests/log-audit-stage-skip.test.mjs`（读数侧 4 条）；
`node -e "console.log(require('./.ai/env-fingerprint.json').map)"`。

### C6 审批单与审计分居两处，装成插件后审批链断（2026-12-03 已修主路径）

与 C5 同一句判据（「判据里缺了工作区自己」），只是落在另一批文件上。

`approvals.mjs` / `heartbeat.mjs` / `memory/workspace.mjs` 三处默认落点都是
`../../../../.focus-guard/`——按**包安装位置**上溯。开发仓里上溯正好是仓根，看不出问题；
装进 `node_modules/.pnpm/focus-guard@x/node_modules/focus-guard/` 后落到包旁边，
而审计 2026-11-15 已改按会话工作区 → **同一次请示的两个证据分居两地**。

为什么不是「难看」而是「判错」：插件把 pending 写进包目录，人按提示在自己项目里敲
`focusguard approve`，CLI 按 cwd 找——`consumeApproval` 读不到那份批准，
**该放行的永远不放行**，且两边都以为自己是对的。装成消费者后这条链一次也走不通。

触发条件不是「pnpm」，而是**包的父级不是项目根**：npm 平铺到 `<项目>/node_modules/` 时
上溯 4 级碰巧等于项目根，pnpm 与 dsh profile 布局都不等于。所以它活了 46 天
（3.0.6 → 12-03）没人报——装过的人都只看到「批不了」，看不到「为什么批不了」。

修法：三处改用 `resolveDataDir()`（与审计同一个 provider），拿不到会话的（心跳定时器）
退「本进程最近登记的工作区」并**进程内锁死**（文件位置漂移比位置错更坏）；
CLI 侧补另一条判据——人在项目里敲命令，`cwd` 就是项目，从 cwd 向上找 `.focus-guard`。

修的时候又露出两个子问题，一并修了：

- **锁死的是回退值，不是工作区**：`apply()` 里第一次调 `statusFilePath()` 发生在
  `agent/created` 之前，那时还没有工作区，旧实现把那次的回退路径写进 `lockedFile` 永久锁死，
  后面有会话了也不改——心跳永远写包旁（`probe5` 在 pnpm 布局下实拍到的就是这个）。
  现在只在真的解析到工作区时才锁。
- **审批队列写不进去会抛**：`mkdirSync` 不在 try 里，只读工作区时「请示」本身变成异常。
  现在失败降级返回 `error`，ask 照常返回，提示文案改说「只能走宿主通道」。

- **CLI 与母版对同一句话的解析不一致**（`probe7` 在真实安装上抓到）：CLI 侧已改成「从 cwd 向上找
  `.focus-guard` 并写进 `FG_PROJECT_DIR`」，但 `resolveProjectDir()` 当时只读 provider——设了没人读。
  症状：pending 单正确落在用户项目，人在同一个项目里敲 `focusguard pending` 读到空队列。
  现在 provider 未注册时读 env；provider 注册后仍是唯一权威（未登记会话回空，不许猜）。

**复跑**：`node packages/core/tests/data-home-routing.test.mjs`（12 条）；
`node E:/DSH/focus-guard-dist/cleanroom/probe5.mjs`（pnpm 布局落点）；
`node E:/DSH/focus-guard-dist/cleanroom/probe7.mjs`（装好的包跑完整审批闭环）。
安装面剩余问题另见 `CLIENT-INSTALL.md`。

### C7 观察模式放行，审计里写成 deny（2026-12-03 已修）

`risk.mjs` 的高危分支在观察模式下调的是 `auditDeny(...)`，紧接着 `return null`（放行）：

```js
if (risk > RISK_ASK_THRESHOLD) {
  auditDeny(exec, `risk=${risk} …`, { trigger: `risk:${category}`, level: 2 })
  …
  if (observe.effective) { … return buildAsk(…) }   // 未启用观察模式时，这条路直接落到 here
}
return null                                          // ← 放行
```

`auditDeny` 写死 `action: 'deny'`。于是日志里是「拒绝」，实际工具执行了。
实测本机 2150 行里 28 条 deny、其中一部分属这一类——**读日志的人会把它读成拦住了**。

这比"少写一行"更坏：AUDIT 是唯一证据链，记错的判决无法靠别处纠正。
与 C5 同型（两种事实同形），但方向相反——C5 是「跳过看起来像判过」，这条是「放行看起来像拒绝」。

修法（12-03）：新增动作 `risk-observed`，观察模式改调 `auditObserved()`，`level=2`、
`trigger=risk:<category>` 不变。取名不用台账初稿的 `observed`——单看它说不出"观察的是什么"，
与 `risk-audit` / `sentinel-flag` 这一族也不齐。

同时调整了分支次序：原实现**先**无条件写一条 deny、**再**判断 `observe.effective`，
所以启用 ask 的那一刻日志里会同时出现 deny 与 needApproval 两个互相矛盾的判决。
现在 effective 走 `needApproval` 并返回 ask，只有真放行才写 `risk-observed`。

行里与 deny 同形保留 `tool` / `command` 指纹（否则观察期的放行无法与后续重试对账），
`risk` / `category` / `backend` 单列成字段——面板要回答「观察期放行了几条、都多高、哪套
backend 判的」，从 evidence 文本里切不可靠。

**判据**：返回值和日志动作必须同向。`tests/risk-observed-audit.test.mjs` 三条：
放行对应 `risk-observed`、审批对应 `needApproval`（且该会话只有这一行）、动作可进图表。
报表侧同样锁了一条（`log-audit-stage-skip`）：`risk-observed` 单列、不计入拦截行数——
不然换个名字继续被读成拦截，等于没修。

**历史日志**：不回溯改写入。此前的 `deny` 行仍是 `deny`——日志是只追加的证据，
其中属于观察模式的那部分只能靠 `trigger=risk:*` + 无对应审批行来识别，这一点写进本节，
不做脚本事后清洗。

**复跑**：`node packages/core/tests/risk-observed-audit.test.mjs`；
`node packages/core/tests/audit-actions.test.mjs`（双向对账，新增动作必须两边都有出处）。

---

## 不属于内核：移出对照

上一版这 11 条混在内核清单里，现在指明去向——**不是不算问题，是不占内核的名义**。

| 原编号 | 问题 | 归属 | 去向 |
|---|---|---|---|
| D1 | 67% 记忆块孤立（323/482） | 记忆层 | 4.6 C 组 |
| D2 | 关系层每轮重建 | 记忆层 | 4.6 C 组前置 |
| D3 | 强度公式可被刷 | 记忆层 | 4.5 排序尺 |
| D4 | 联想召回未接 | 记忆层 | 4.6 C 组 |
| B1 | 十条法条未机械化 | 法典文档 | 3.6.1 |
| B2 | 第六十四条重复登记 | 法典文档 | 3.6.1 顺带 |
| C5 | 发布按动作判不按内容判 | git 钩子 + 法条 | 4.1 第 16 条 |
| E1 | 9 个常量散落 | 其中 8 个在记忆层，只有 `RISK_ASK_THRESHOLD` 属内核 | 前者 3.7.0 参数表；后者并入 B3 |
| E3 | 50 条 unused-import | 封存壳 `hooks/` | 4.1 退役时一并消失 |
| E4 | 日志 76% 心跳 | 审计历史存量 | 已修（11-29 `isTurnStart`），存量随轮转自然消失 |
| F1 | 五个守卫各 1 个测试引用 | 测试体系 | 不列缺陷，工程治理 |

---

## 这份清单不包含什么

- **不在工作区里**：`hooks/` 封存壳、`tools/lib/brain-*`、文档工具链。
- **已修不复报**：日志心跳（11-29 修）、`RISK_ASK_THRESHOLD` 同值双定义（同值，只是维护隐患，并入 B3）。
- **核后判「不是缺陷」**：`audit.mjs` 三处空 catch 后紧跟 `noteFail` 写 stderr，是有意降级；
  取证闸 19 次零误伤（14 次卷宗真无记录、4 次跨会话设计意图）。

---

## 一句话

内核 13 条里，**B2、B3 是同一种病：一道闸看着在，实际不判**——
B2 是消费批准后扩权、B3 是阈值够不到。C5、C6 是第三种形态：闸本身没坏，判据缺了「工作区自己」——
C5 是输入靠一次后台探测补、补不上就睡着（12-03 起睡着会留一行，但仍不判）；
C6 是证据落到了包旁边、审批链在安装态根本走不通（12-03 已修）。
三条叠起来，内核现在真正在判的只剩「4 条红线 + 体积/取证 + 本机的硬校验」；
而 A 级 3 条决定了这些结论能不能被采信。
