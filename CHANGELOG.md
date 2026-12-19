# 变更记录（CHANGELOG）

> **状态**：权威 · 适用版本 3.5.6 · 最后核对 2026-12-19

> **受众口径**（2026-10-27 定，全文见 `docs/RELEASE-POLICY.md` 第一节）
> - 本文件是**发布记录**。`fix(...)` 前缀只表示「这一条改的是缺陷」，**不表示用户已受影响**。
> - 「修复」二字仅用于**已对外分发版本**里的缺陷。开发期发现并处理掉的缺陷，正文写「某某改为…／收敛为…／加固…」，不写「修复某某问题」——那会让读者去核对一个自己不可能踩到的坑。
> - 段首标 `影响面：开发期` 的版本段，表示该段全部条目都没有已发布用户。
> - 内部台账 `docs/HANDOFF-*.md` 不受此限，「修复」照写（那是开发过程记录，抹掉就等于丢失教训）。

## 3.5.6 · 2026-12-07

> 发布状态：**已发布**（2026-12-19）——tag `v3.5.6` 指向 `54b8c5e`，GitHub Release `v3.5.6`（Latest）已建；npm 由 `publish.yml`（run 50462761990）以 OIDC 受信发布 + provenance 推送，四面核对 `npm run release:status`。
> 影响面：**3.5.5 装包用户**——卷宗明明有内容，`fg_workspace` 却报「暂无卷宗」，跨会话交接快照取不到。

- fix(workspace): 〔影响面：3.5.5〕`fg_workspace` 只报「暂无卷宗」，跨会话交接快照取不到
  - **现象**：`workspace.json` 存在、`snapshot` 有值，工具返回「本工作区暂无卷宗」。
  - **根因**：`renderWorkspaceSection` 的判空是 `if (!parts.length) return null`，而 `parts`
    只装 `constraints` / `next_action`——**快照不在其中**。`decisions` 下架（11-26）后
    `constraints` 常为空，只剩快照的卷宗就被判成「没有内容」。
  - **为什么测试没抓到**：`handoff-quick.test.mjs` 的夹具带 `constraints: ['npm publish']`，
    `parts` 非空，快照才有机会输出。夹具多带一件配料，就能让一个死掉的功能看起来活着。
  - **改法**：判空改为 `if (!parts.length && !snap) return null`；拼接改为 `filter(Boolean).join('\n')`，
    空 `body` 不再留尾随换行。判据见 `tests/workspace-pull.test.mjs`「只有快照没有约束时…」。
- fix(tools): 〔影响面：3.5.5〕兜底文案把「有文件但无内容」说成「暂无卷宗」
  - **现象**：同会话调 `fg_workspace` 得到「本工作区暂无卷宗」，而卷宗文件就在那儿。
  - **根因**：`text || '暂无卷宗'` 把两种「没东西」并成一句——文件不存在、文件存在但本会话不需要。
  - **改法**：先 `readWorkspace` 再判，有记录时回「卷宗无本会话需要的交接信息（快照来自本会话，或约束为空）」，
    无记录时才说「暂无卷宗」。
- refactor(prefix): `memo` / `churn` 合并为一条会话记录
  - 原先两个 Map 各自做 LRU：会话被 `memo` 挤掉时，`churn` 里的翻转计数还留着。
    会话再回来会带着旧账直接越过阈值，**理论上会误报一次 churn**——需 >64 并发会话
    且被挤掉的会话又回来继续翻转，实际撞面极窄。
  - 合并后计数跟着会话一起淘汰，回来从 0 开始。判据见
    `tests/prefix-stability.test.mjs`「会话被淘汰后回来，churn 计数必须从 0 开始」。
  - 净少一个 Map 与三行独立 LRU；`get()` 对外仍返回指纹本身，调用方不用动。
- feat(prefix): `createPrefixTracker` 加 `stats()`——命中率指标
  - 分母是**可比较次数**（注入次数 − 首见），不是装配步数：一个 2501 步的真实会话里
    只有 18 次 FG 注入，按步数算会得到 99.6% 的假绿。
  - 一次都没比过时 `stableRate` 返回 `null` 而不是 0——0 读起来像「每次都抖」，那是假红。
  - 判据见 `tests/prefix-stability.test.mjs`「stats：分母是可比较次数…」两条。
- test(tools): 3.5.6 A 组四条清存量——`gate-inputs` / `layering-audit` / `manifest-sync` / `modules-audit`
  - 四个工具原先各自算仓库根（第四、五份实现），统一走 `lib/cli.mjs` 的 `repoRoot()`；
    用例才能用 `FG_REPO_ROOT` 把被测对象指到临时仓库，而不是在真仓库里写一处再删掉。
  - `gate-inputs` 顺手补一条真缺陷：三条闸门**一条样本都没取到**时，原先仍打印
    「PASS：样本量未缩水」——那不是没缩水，是什么都没测到。现在非零退出并说明查什么。
  - 每个工具成对写：该报的必须报、干净输入必须静默。只写前半句会养出「见谁都报」的工具，
    那种工具最后会被 `|| true` 掉。
- feat(tools): 安装自检补 F/G 两条——**打包面**（2026-12-08）
  - **为什么**：`files` 是逐条列的，漏一条不会让任何测试变红——源码树里文件都在，`npm run check`
    全绿，但用户装到的包里没有它。本轮真撞上一次（`changelog-head.mjs` 新增后不在 `files` 里，
    所幸唯一引用它的 `version.mjs` 也不在包内）；同样的漏配若落在运行时模块上，用户 `require`
    那一刻就是 `MODULE_NOT_FOUND`，而我们本地什么都测不出来。
  - **F `pack-closure`**：包内每个 js 的相对 import，解析后必须仍在包内。
  - **G `entry-not-packed`**：`main` / `bin` 指向的文件必须在包里——装上了也加载不了，比缺依赖更前置。
  - **取清单用 `npm pack --dry-run --json`**，不自己按 `files` 推算：npm 的打包规则有细节
    （`.npmignore`、默认排除、目录展开），自己算等于第二份实现，且不一致的方向恰好是
    「我们算有、npm 没打」——那正是要防的假绿。
  - 判据见 `tests/pack-surface.test.mjs` 四例，含「读不懂的输出抛错，不许静默返回空清单」：
    空清单会让「每个 import 都找不到」看起来像没问题。
- fix(prefix): 〔开发期〕`prefix-audit` 曾把「没量到」打印成 `0 tok · 0%`
  - 三次同一形状：10-24 注入块精简换锚点、11-20 注入从 user 消息搬到 `system/message`、
    11-26「决策：」随 `decisions` 下架（卷宗段的**结束锚点**成了死链）。每次 `blockLen` 找不到锚点
    就返回 0，而表格把 0 读成「这段不花钱」。
  - 量法收进 `tools/lib/prefix-segments.mjs`：量不到给 `null`，分三类报到 stderr——
    `missing`（锚点一处都没找到）/ `broken`（起得来、收不住）/ `duplicated`（注入两遍只量了第一处）；
    量到语料末尾的近似值标 `≈`。**0 只留给「量到了，确实是零」。**
  - 判据见 `tests/prefix-audit.test.mjs`。
- fix(tools): 〔开发期〕六份「仓库根」实现统一走 `lib/cli.mjs` 的 `repoRoot()`
  - `module-audit` / `dead-export` / `docs-book` / `memory-audit` /
    `legacy-audit` / `memory-recall-eval` 各自 `resolve(HERE, '..', '..', '..')`，
    `FG_REPO_ROOT` 对它们无效，用例只能「在真仓库写一处再删掉」。
  - 顺带把 `memory-recall-eval` 的会话目录从自算 `ROOT/../.dsh/sessions` 换成
    `lib/local-paths.mjs` 的 `sessionsDir()`——那是同一件事的第 N 份实现，且把开发机的布局当成了所有人的。
- fix(env): 〔开发期〕首份环境指纹的 TTL 是 12 小时，而文档与 `TTL_FIRST` 写的是 6 小时
  - 根因：`streak` 首次生成时落在 1——`(prev?.probe?.streak || 0) + 1` 把「还没比过的那一次」
    也数成「连续未变」。现首见 `streak = 0`，第二次起才 +1。
  - 判据见 `tests/env-fingerprint.test.mjs`。
- test(tools): A 组余下六条补齐用例
  - `log-audit` / `module-audit` / `prefix-audit` / `first-run-sweep` /
    `env-fingerprint` / `collect-panel` 六件。
  - `collect-panel` 的算术抽到 `tools/lib/panel-core.mjs`：原先它在模块加载期就
    `sessionsDirOrExit()` 并用顶层 await 读会话，「命中率算得对不对」没有任何办法用夹具问一遍。
  - `first-run-sweep` 的夹具要建在系统临时目录：`tempDir()` 落在仓内，祖先有 `.git`，
    会被判成开发副本，而这道闸的正确行为恰好是「不动」——于是永远测不到清理那一路。
  - 三处新导出的判定（`guarded` / `inWorkTree` / `isOurPackage`）只给测试用：删数据的代码，
    判据本身也得有判据。
- test(tools): 3.5.6 B 组七条——`legacy-audit` / `bench-ab` / `bench-cost` / `dead-export` / `docs-book` / `memory-*` / 皮层两件
  - `bench-ab` 自己压一份 zstd 假会话：拿本机会话当夹具等于断言「仓库今天的样子」，
    红的时候分不清是代码坏了还是今天话多。
  - `make-cortex-asset` 加 `--out=`：用例要验二进制布局，而默认产物是随包分发的
    `assets/cortex.bin`——测试覆盖真资产是另一回事，不能顺手写坏。
- docs(plan): 测试债务三档关档
  - 三档「实际」列回填；全量变异总表归档到 `BENCH.md` 第五节——85 个模块出 74 个分、
    杀死率 55.3%。**「得分 ≥85%」这条没达成，且判据本身要改**：每模块只跑 3 个变异体时
    粒度是 33.3%，2/3 就已经不及格。改法与理由写在 `BENCH.md`。
  - 4 个巨型文件的裁决为**不拆**——前提已变（`hooks/guard.mjs` 早已拆成派发壳 105 行），
    实测只剩两个 >500 行，且它们没有入口级不变量用例，拆完无法证明行为没变。
  - 裸奔 14 → 9。余下 9 个与「3.5.5 C 组欠的两条」一并写在 `VERSION-PLAN` 关档判定里，
    免得下次被当成新债。
- refactor(tools): 变异与临时资源各拆一处，结构异味回到记账的 6 条
  - `mutate.mjs` 538 → 376 行：跑测试搬去 `lib/mutate-run.mjs`、排计划搬去 `mutate-plan.mjs`。
  - `temp.mjs` 的调用点读取并入 `tempName.mjs`：label 取自 `frames[0].fn`，读栈与起名分两地只能对着改。
  - 拆而不是抬上限：`RATCHET.json` 记 6 条，涨到 7 就是把豁免发给自己。
- fix(temp): 〔开发期〕已在一棵临时树里造的资源不再重复完整命名
  - 现象是翻回收站翻出来的：`…/fg-t-outer-…/focus-guard/tmp/fg-t-inner-…`——一层全前缀目录套一层全前缀文件。
  - 成因：`FG_STATE_DIR` 被指进沙箱（61 个用例这么干），盒子落进上一层临时树，命名没看这层关系。
  - 改法：判据看**路径里有没有 `fg-t-` 段**（跨进程也成立），内层只留 label；`tmp-why --all` 的粗筛跟着按落点放行。
- fix(temp): 〔开发期〕反查现在覆盖外层、内层、内文件三档目标
  - 内层资源只叫 `<label>-<随机>`，名字里没有任何可判的东西；原先给它一个裸名，一律判成「外来命名」。
  - 账本补记落点（`dir`），裸名由此落到真实路径。账本跟着 `stateDir()` 走，内层的记录
    在盒子自己那本里——查的时候两本一起读，否则只能靠猜。
  - 磁盘扫描与 `--all` 都追进盒子内部，且不再按 `fg-t-` 前缀筛盒子：落点自己就在树里时，
    盒子只剩简式名（`home/tmp/outer-boxAWw`），按前缀筛会把里面的内层整批漏掉。
  - 「内层」的判据改为落点末两节是 `focus-guard/tmp`（`boxRootOf`）。用「路径含 `fg-t-` 段」
    会把整台机器的沙箱都算成内层，分不出谁套着谁。
  - 单条输出多一行「外层」：内层自己说不出谁造的，那条写在外层账本里。
  - 〔验收补〕上一条判据只认不带点的 `focus-guard`，而 `stateDir()` 实际是 `.focus-guard`：
    内层与内文件一律被判成「外来命名」，`nested` / `parent` 全是空。夹具当年写的正是不带点，
    与判据同错，所以测试一直绿——**夹具比真实多了一个能匹配的巧合**。两种都认（2026-12-08）。
  - 〔验收补〕`%TEMP%` 里崩溃残留的沙箱叫 `fg-<tag>-<随机>`，**不带 `fg-t-`**：粗筛只认
    `fg-t-` 会把整个残留沙箱跳过，于是它里面的内层给裸名查不到。放宽到整个命名空间
    （`fg-` / `focus-guard`），代价是每次反查多走十几个盒子的有上限遍历。
- fix(guard): 〔影响面：3.5.5〕删除等价写法有六条红线与审批两层全漏
  - **现象**：`find -exec rm`、`unlink`、`dd of=`、`shred`、`perl -e unlink` 既不进红线
    也不触发审批，直接放行；研究仓 exp14 用 40 条写法对照测得。
  - **根因**：`unlink` / `dd` / `shred` 不在 `MUTATOR_HEAD_RE`；`find` 的子命令不在
    `DANGEROUS_PATTERNS`，旧表只认 `-delete`。
  - **改法**：补三个不可逆写操作到命令头，`find` 的 `-exec/-execdir/-ok/-okdir` 限定变更
    类子命令（`ls` 只读不误伤）；回归用例 `redline-closure.test.mjs` 锁 5 条能明确定级的。
  - 黑名单结构上闭合不了（exp14 实测 21/40），只锁补过的不会退回去，不承诺枚举完备。
- feat(guard): 验证纪律闸——同一会话重复验证到阈值即拒
  - **病根**：用「再跑一次 / 多写一个脚本」代替判断，同会话反复启动关闭 app、反复改同一片
    UI，多数运行无论结果都不改变下一步做法。
  - **判据**：只认观测事实——同会话同工具同目标累计三次（阈值可配）即拒，除非给出
    「这次验证会改变什么决定」；被拒后重试不放行第二次，必须换方法或先给判断。
  - **接线**：`preExecuteListener` 图外一步拦截，`postExecuteListener` 在成功 write/edit 后
    清计数（改过的文件是新条件，不算重复）；`FG_VERIFY_GUARD=0` 可关。
  - 常驻硬线增⑥（先定假设与通过判据、重复不推进即停），`SESSION_RULES` 由 222 字增至
    268 字，黄金指纹重锚（`prefix-stability`）；第八十八条增订（五）。
- fix(tools): 〔开发期〕`check-chain` 的 stamp 段在本机静默红过
  - spawn node 时开了 shell，cmd.exe 按空格把 `C:\Program Files\nodejs\node.exe` 切成
    `C:\Program`；`shell` 只对靠 shell 解析的 `npm.cmd` 开。

## 3.5.5 · 2026-12-06

> 版本号依据：3.5.5 收发布闸「连红四次」的防复发（只动判据与输入面），
> 另含 12-03～12-05 的安装面与交付面收口——两者都只在「装出来的包」上成立，故并作一版。
> 发布状态：**已发布**（2026-12-07）——npm `focus-guard@3.5.5`（201 回执，`latest`），
> GitHub Release `v3.5.5`（tag 指向 `7d12b96`）。四面核对 `npm run release:status`。
> 影响面：**3.5.4 装包用户**——下面这些不是「本仓自检更严」，是装上之后真会撞到的：
> `bin` 少 `focusguard`（被闸住时唯一的出口敲不到）、`skills/focus-rules` 指开发树（模型读到的
> 指引在用户项目里落空）、写 `.ai/` 与 `.focus-guard/` 却不设忽略（`AUDIT.log` 带命令原文）、
> 观察模式放行记成 `deny`、心跳回退值锁死。升级理由按这几条读，不按「只动了工具」读。

### 分层：每个文件自己说清是谁（2026-12-07）

> 主线：分层不该只在文档里成立——打开文件第一眼就该知道这次改动走哪道闸。

`BOUNDARY.md` 把全仓分成九类，判据清楚，但**没人打开文件时会去翻它**。于是 `src/core/`
里并排放着 `redlines.mjs`（内核，改一行就是改判据）与 `temp.mjs`（外围，改坏了只是临时文件
清不干净），目录看不出区别，看起来一样重。

- 运行时文件第一行改为 `// @layer 角色 · 位置`，角色是**内核**/**外围**，位置是**母版**/
  **适配层**/**宿主缝**；97 个文件（`src/` 85、`hooks/` 9、`extended/bridges/` 3）已盖
- 查表收在 `tools/lib/layers.mjs`：不按目录推，一件一件点名——`src/adapters/dsh/` 四件全是内核，
  `src/core/temp.mjs` 一件是外围，同一个目录两个角色，路径推不出来
- 新文件**不登记就红**（`tests/layer-header.test.mjs`）：它一进来就得回答「改了你，会不会有
  一次调用从拦变放」；答不出来说明还没想清属于哪层
- `tools/` 与 `tests/` 不盖：那两棵树整棵同层，一百多个一模一样的标签信息量为零。
  标签只该盖在「同一目录住着不同角色」的地方，那里它才在说话
- `BOUNDARY.md` 开头补「〇、四类定义」：名称、范围、判定标准、相互区别、覆盖完整性。
  两轴各自互斥且穷尽——`redlines.mjs` 是「内核 · 母版」，`temp.mjs` 是「外围 · 母版」，
  同一目录两个角色，一张表核得出来

### 发布：构建版不再触发发布管道（2026-12-07）

> 主线：预发布发出去的是构建，不是「用户该装的那一版」。

`publish.yml` 原来挂 `release: types: [published]`，而 GitHub 对预发布**同样**发 `published`
——勾了「预发布」建 Release 也会跑管道，于是 `3.5.5-vega.1` 会被当成正式版发到 `latest`。

- 触发条件改挂 `released`：正式版发布才发，预发布只发 `prereleased`，**根本不进管道**；
  作业里另加 `if: … prerelease == false` 兜底——代价不对称，一次误发不可撤回
- `release.mjs`：版本串带 `-` 时 `gh release create --prerelease`，且**不钉 Latest**；
  dry-run 会直接写明「本次不触发发布」
- 政策同步到 `RELEASE-POLICY` 二·补：两条通道的触发语义，以及为什么挂 `released`
  而不是 `published` + 作业内判断（后者是「进来了再赶出去」，会留一条绿 run 被读成「发过了」）
- `release.mjs` 补回 `releaseNotes()`：3.5.5 拆本文件（400→304 行）时它被当成「只给 `--notes`
  用」一起删了，而 `--go` 与 `--notes` 两条路径都调它。`--go` 只在真发版时走，所以一路没人
  发现——直到打 `v3.5.5` 时炸在 `ReferenceError`。同批把正文渲染挪到 **dry-run** 里：
  纯函数在预演阶段就跑一遍，跑不动就别打 tag，而不是推完 tag 再炸

### 交付流程：闸 → 校验 → 客户端 → 打包（2026-12-05）

> 主线：交付物必须由**验过的树**打出来，且打出来的东西要能被认出来是哪一次。

- feat(tools): 〔开发期〕新增 `npm run client:pack`——红着打不出包
  - 此前交付物是裸 `npm pack`：`dist/` 被忽略，任何状态的树都能打出一个 tgz；
    而 `client:path` 验的是它自己 pack 到临时目录的那一份，**从不碰交付物本身**。
  - 现在 `client:pack` 脚本内先跑 `npm run check`，红即退出；产出即算 sha256，
    把 `名字 + 指纹 + 文件数` 写进 `AUDIT.log`（`client-pack` 事件）。
  - 这一趟的全量**并发固定 1**（76s），日常 `npm run check` 仍是 4（34s）——
    偶发红只在并发 4 出现，日常要快、交付要一次就对，两种代价分开付。
- refactor(ci): 〔开发期〕`check:inner` 按「闸 → 校验 → 客户端」重排
  - 原顺序把 5 秒的静态闸排在 40 秒的全量之后：文件本身不成立时，要等跑完用例才知道。
  - 现顺序：`gate:fast` → `test:all` → eval 系 → `client:path` → `gate:slow`。
- feat(tools): 〔开发期〕闸与校验的报错一行给全「文件:行号 · 函数 · 原因」
  - 静态闸：`renderFinding` 补函数名，走 `site-locate.mjs` 的源码推断（不信栈，V8 会内联）；
    取不到就只给行号，不编一个出来。`gate-fast` 收尾补一行「第 N/16 步 X 红（exit N）」。
  - 校验：失败清单从栈里取第一个非测试框架的用户帧，输出
    `断在 saveCase（tools/lib/case-tool.mjs:124）：EPERM…`——此前只有原因，人还得回去翻栈。
- fix(tools): 〔影响面：3.5.4〕`saveCase` 的 rename 对 EPERM/EBUSY 重试两次
  - 全量并发下偶发红（`case-tool.test.mjs` EPERM，单跑不复现）：Windows 上 rename
    覆盖已存在文件时，目标被 AV/索引器持有就抛 EPERM。等 20/40ms 重试即可。
- fix(core): 〔影响面：3.5.4〕忽略规则写到**项目目录**，不再写 `dirname(状态根)`
  - 状态根默认在 `<项目>/.focus-guard`，两者相同，所以旧写法一直看不出错。
  - 一旦 `FG_STATE_DIR` 指到别处（测试沙箱、共享状态盘），它就成了「往那个位置的仓库写规则」，
    用户自己的仓库一条都没有——`.focus-guard/` 与 `.ai/` 会随一次 `git add .` 进仓库。
  - 发现方式：交付链重排后 `client:path` 在沙箱里跑，这一项立刻红；此前它靠
    「状态根恰好在被测项目里」变绿，是假绿。
- perf(tools): 〔开发期〕`ci:parity` 全部 pwsh 块一次解析，1930ms → 450ms
  - 旧写法每块 spawn 一次 `pwsh -Command`：冷启动约 400ms，4 块就是 1.6s，占整道闸 80%。
  - 语法解析是无状态纯函数，没理由按块重启解释器；改成写一个 driver 循环 `ParseFile`，
    仍**每块独立解析**（不是拼成一个文件），块之间的未闭合引号不会串味。
  - 钉住：拿一个未闭合引号的假 workflow 跑，仍报 `.github/workflows/bad.yml:7 [pwsh] …`。
- perf(tools): 〔开发期〕`gate:fast` 十六步并发执行，4.4s → 0.95s
  - 十六道闸全是只读判据（写 `STATUS.md`/`MODULES.md` 的两件事排在它之前），
    串行等的是进程启动，不是逻辑依赖。实测串行 4425/4416/4429ms，并发 4 2255/2204/2165ms。
  - 语义不变：输出仍按步号顺序打印；红了不再派新步，按最小失败步号报；
    `FG_GATE_PARALLEL=1` 退回串行。
  - 大头是 `ci:parity` 1930ms（spawn bash/pwsh 解析 workflow 脚本块），一个人占 37%。
    再叠上它的批量解析后实测 993/978/888ms，即约 0.95s。
- perf(tests): 〔开发期〕`acceptance.test.mjs` 套件内并发，33.7s → 14.0s  - 一个文件 102 个用例、480 次真进程调用，此前占全轮 90% 的时间。判据一条没动：
    仍是真进程、真 CLI、真 exit code。
  - 两处改动：① `spawnSync` → `spawn`（前者把事件循环堵死，套件内并发被锁成 1；
    单次成本不变，本机均 61ms）② `describe(..., { concurrency: CONC })`，默认 8，
    `FG_ACCEPTANCE_CONCURRENCY=1` 退回串行。
  - 并发必须补的两处隔离：`FG_APPROVAL_DIR` 改「每轮一个根、每 runner 一个子目录」
    （原先全文件一个，两个用例同时触发 rm-rf 会互相顶掉待批单）；测试子进程置空
    `NODE_OPTIONS`（宿主删除垫片每次多花 ~8ms，还把真删除改成「挪回收站」）。
  - 全量：日常 34s → 18s，交付趟（文件级并发 1）76s → 54s。
- feat(tools): 〔开发期〕交付链「同一棵树只验一次」，一次交付 152s → 40s
  - 病根不是链慢，是跑两遍：`client:pack` 内部要跑 `npm run check`，人却在它前面
    又手跑一次。76s × 2，再加一次红的复跑，就是五分钟。
  - `check` 绿了把 `git write-tree` 写进 `.focus-guard/verify-stamp.json`；
    `client:pack` 先算同一个 hash，一致就跳过校验，不一致（改一个字也算）照跑。
    取不到 hash（无 git）一律照跑——宁可慢，不可漏。
  - 实测：`check` 36.3s → `client:pack` 3.9s（打印「这棵树已验过 2b8d86b674cb」）。
- perf(tools): 〔开发期〕`check:inner` 改成并发编排，全链 36s → 25s
  - 串行里最大的两段互不相干却排队：全量 21s、eval 7s，7 秒纯在等。
  - 只有两处顺序是语义要求：`gate:fast` 最先（文件不成立时不该先跑用例）、`gate:slow`
    最后且独占（它 `npm pack` 后装进真实 DSH profile，并跑会互相踩）。中间六段并发。
  - `FG_CHAIN_SERIAL=1` 退回串行；失败时把该段完整输出打出来，不转述。
- perf(tools): 〔开发期〕交付趟不再把全量压到并发 1，54s → 21s
  - 原先压到 1 是怕 Windows 句柄争用偶发红，代价是交付这一趟反而最慢。
    根因两处都处理过（`saveCase` 对 EPERM 重试、acceptance 套件内并发），回到默认 4。
  - 真撞上偶发红时用 `FG_CHAIN_SERIAL=1 npm run check` 复现，不再让交付常态付这个代价。
- fix(core): 〔影响面：3.5.4〕删除的「清理侧」也归统一调度，回收站不再堆 `fg-t-*`
  - 上次只做了**产生侧**（删除统一走 `remove()`），没做**回收侧**：宿主垫片把 `rmSync`
    改成「移入回收站」，账本记着已删、磁盘上还在，实测一轮全量在 E: 留 1800+ 条。
  - 产生侧：测试子进程统一带 `CODEBUDDY_SAFE_DELETE_ENABLED=0`（垫片第 25 行的总开关）。
  - 清理侧：新增 `delete.mjs::removeHard`——唯一「关掉保护再删」的出口，只用于沙箱与
    临时产物；`audit-isolation` 收尾改调它，不再自己拼 `rmSync`。
  - 判据侧：`check-chain` 收尾数一遍回收站，本仓库路径的条目跑前跑后必须一样多。
    此前 `dispose()` 判「删没删掉」用 `existsSync(原路径)`，而垫片干的正是「让原路径消失」，
    两者同构——所以 1015 条断言一条都不会红，1800 条垃圾躺在回收站里也没人报。
- test: 〔开发期〕`seams` 的额度核定用例收下缝内 warn
  - `preStepListener` 的约定是「异常不阻塞宿主」，catch 里只 `warn` 一句；测试传 `noop`，
    于是并发 4 下偶发红时一个字的原因都没有。现在收下来写进断言消息。
  - 这正是计划书 0.2.4「诚实部分失败」要补的地基（`noteFail` 加五态），归 4.5，不在本轮。
- test: 〔开发期〕全量默认并发 4 在 Windows 上会偶发红，同一天撞到三例
  - `case-tool` EPERM（已修）、`client:path` 忽略规则（已修）、`seams` KEY50 额度核定（未定位）。
  - 三例单跑全绿；`FG_TEST_CONCURRENCY=1` 跑全量 1015/0。红之前先按并发争用复跑一次再判缺陷。

### 发布闸：让本地问得出 CI 的问题（2026-11-30）

- fix(tools): 〔开发期〕`dead-code-path` 改问 git——引用本机私有文件时本地永远绿
  - **现象**：`3.5.4` 发布闸第一次红，`THEORY-BASIS` 引用了一份私有文献笔记；
    本机 `docs:lint` 全绿，因为那个文件在本机确实存在。
  - **根因**：判据问的是「我这台机器上有没有」，要答的是「**别人的检出**里有没有」。
  - **改法**：磁盘存在之后再核一遍入库清单（`git ls-files`），不在清单里就报「本机有、未入库」；
    非 git 环境（`mutate` 副本、打包树）拿不到清单，退回旧口径并说明。
  - **钉住**：两条用例——未入库必报、入库不报且非 git 退回。
- fix(tools): 〔开发期〕新增 `ci:parity`——workflow 脚本在本地先解析一遍
  - **现象**：`3.5.4` 发布闸第四次红，`publish.yml` 里那句 `Write-Error` 的双引号内嵌了反引号，
    反引号被 pwsh 当转义符、吃掉收尾引号，脚本**解析阶段**就断，`npm publish` 一行没跑。
  - **根因**：那行只在发布失败时走到，平时没有人跑它，也就没人知道它语法对不对。
  - **改法**：抽 `run: |` 块，交给对应 shell 的解析器，只解析、不执行；
    `$env:` / `Write-` / `[ref]` 等特征判 pwsh，否则跟随 runner 默认。
  - **为什么不「任一 shell 能过就算过」**：同一个反引号在 bash 里是合法命令替换，`bash -n` 会通过；
    判据必须按 CI 实际会用的那个 shell 判，否则等于没判。
  - **钉住**：6 条用例，含原文坏例与空转防线（一块都没找到时红，不许靠解析失败变绿）。
- refactor(tools): 〔开发期〕`checkCodePathRefs` 拆到 `docs-paths.mjs`
  - 加完入库判定后 `docs-core.mjs` 到 411 行，越过 400 阈值。按本仓规矩拆文件，不抬阈值。
- fix(release): 〔开发期〕版本面回退 3.5.4——攒批期只开段、不升号
  - **现象**：本段一开，`ENGINE_VERSION` 与八处清单当场跳到 3.5.5，而 npm 上只有 3.5.4；
    DSH GUI 里显示的版本因此超前于任何一个能装到的版本。
  - **根因**：验收「版本追赶」比的是 CHANGELOG **最新一段**，而那一行写着「未发布」。
    只要开段就得升号，政策第 1 条「开发期不升版本」被这条判据挤掉了。11-28 把 3.5.4
    写进 `ENGINE_VERSION` 时离发版还差两天，同一个机理，只是当时没人核过。
  - **改法**：判据改比**已发布段**（段首自述「未发布」的排除），版本面回退 3.5.4。
    防绕过的另一面交给 `changelog-audience` 的「`PUBLISHED_MAX` 段不得自称未发布」。
  - **钉住**：`acceptance` 加空转防线——一个已发布段都找不到时报错，不许静默通过。
  - 记在 3.5.5 段而不是 3.5.4 段：后者已发，那段是发布页正文的快照，往已发布段追加条目
    就又是「快照会撒谎」——刚修完的同一个病。

### 文档：给「内核」立一条边界（2026-12-03）

- docs: 新增 `docs/BOUNDARY.md`——九类归属、判据四问、每类的改动纪律
  - **起因**：清算内核缺陷时把 `packages/core` 整个当内核，报出 23 条，其中 11 条属记忆层与工具链。
    范围错了，条数就与其他批次不可比。
  - **判据**：删掉它，一次本该被拦的调用会不会变成放行。会，是内核；不会，另有归属。
  - **与模块表的关系**：`docs/MODULES.md` 按功能切、本文按归属切，两者正交——排期看模块，纪律看归属。
  - **连带**：`AUTHORITATIVE_DOCS` 12 → 13；`KERNEL-DEFECTS` 的 B1 复核为误判，降为 C5。

### 审批 UI：一张卡缺四样东西（2026-12-03）

- docs: 新增 APPROVAL-UI 草稿（现住 `wip/exp-lab-*`）——十条实测，逐条带复跑方式
  - **审的是什么**：`rm-rf` 那条 GUI 卡片。`strictGateHit` 只对 `rm-rf` 为真，其余五类不可逆操作
    走 `fg_apply`，那条路没有界面——六类里只有一类见得到卡。
  - **最重的一条**：递归删目录不问、点名删单文件要问。`rm -r` / `--recursive` 不匹配特征式，
    `rm -rf app.mjs` 匹配上了。卡该出现的时候不出现，不该出现的时候出现。
  - **其余**：卡片不含命令与目标（只有工具名）、文案写「确认一次」而实现给本回合不限次、
    批准不校验会话、单槽覆盖、一次请示写三行审计且其中一行记成 `deny`、拒绝不留痕也不记忆、
    窗口期不可见、兜底指引要求人开终端、工具名大小写不归一。
  - **连带**：新增 `tests/defect-repro-approval-ui.mjs`（矩阵 / 文案 / 审计行 / 大小写四段）；
    `KERNEL-DEFECTS` B2 加文案侧指针。排期未动。

### 判定路径：AUDIT 记的是判决，不是庭审（2026-12-03）

- feat(tools): 〔开发期〕新增 `packages/core/tools/why.mjs`——逐段回答「这次调用哪几段跑了」
  - **问题**：2149 行审计里带 `tool` 字段的只有 10 行，**没有一行**说得出「9 段里跑了 6 段」。
    闸睡了与闸判了但放行，在日志里同形——内核几条缺陷都是这一种盲。
  - **做法**：给 `preExecuteListener` 加默认关闭的 `onStage` 钩子（不传即零行为变化），
    工具用**真实监听器**跑一遍再逐段打印。不重排段序：图外还有三步（申辩 / 重复命令闸 / 取证），
    自己排一遍必然与真实顺序漂，而漂移正是要测的病。
  - **隔离**：审计 / 审批单 / 案卷 / 会话状态全部重定向到临时目录，真实工作区零增长。
- test: 新增 `tests/judge-path.test.mjs`（7 条）锁住钩子——九段全跑的顺序、图外两步先于红线、
  拒绝即短路、不传钩子行为不变、每段耗时被记下
- docs: 新增 JUDGE-PATH 草稿（现住 `wip/exp-lab-*`）——含生产侧落地方案（仅 `deny`/`ask` 写一行，
  按现量估 1%），标注待批；`KERNEL-DEFECTS` C1 补「已可观测但未修」的边界

### 硬校验：层睡着时也得留一行（2026-12-03）

- fix(dsh): 〔开发期〕`hardCheckStage` 缺环境指纹时写 `stage-skipped`，不再只 `warn`
  - **问题**：`.ai/env-fingerprint.json` 属私有面、不进仓（平台相关，换机要重生成）。
    它由会话启动后台补齐（实测 0.5s 落盘），但**补不上的时候没有任何记录**——
    生成器缺失 / spawn 被拦 / 目录只读 / `FG_ENV_FP_AUTO=0`，这几种都只 `warn` 一次进 stderr，
    事后不可查。于是 `AUDIT.log` 里「这层睡着」与「这层醒着但没命中」完全同形：
    判过 0 条和被跳过 0 条长得一样。这是 `KERNEL-DEFECTS` C5。
  - **改法**：`readEnvMapResult` 把「文件不在 / 坏了」与「文件在、map 空」分开回报——前者层睡着，
    后者层醒着没命中。睡着时写一行 `stage-skipped`（`trigger=hardCheck`、`reason=no-fingerprint`、
    `path=实际查找位置`、`level=null`）。
  - **为什么按「会话 × 段」去重**：这条记录回答的是「今天这层醒没醒」，不是「跳过了几次」。
    逐次记会让缺指纹的环境里每条 shell 调用都写一行，把真正该看的判定行淹掉。
  - **为什么记 `path`**：会话 cwd 没传时查找位置会落到进程 cwd（DSH Desktop 的安装目录），
    这一列是唯一能看出「读错了地方」的字段。
  - **钉住**：`tests/hardcheck-skip-audit.test.mjs` 7 条——缺文件与坏 JSON 各写一行且路径为
    `<cwd>/.ai/env-fingerprint.json`；`map:{}` 不写（醒着没命中）；同会话三次调用仍只一行；
    坏指纹不被当作有效规则表。
- feat(tools): 〔开发期〕`log-audit` 新增「段跳过」一节——把 C5 从「查得到」推到「看得见」
  - **报的是会话数，不是行数**：`stage-skipped` 按「会话 × 段」去重，一行代表一个会话遇见过。
    按行报会把「一个会话跑了一整天」读成「很多会话都睡着」。
  - **0 行必须带一句免责**：本行自 2026-12-03 起才写，之前的日志里没有它——0 行是「查不出」，
    不是「没发生」。这句话不写，报表会比没有报表更误导。
  - **带出实际查找位置**：路径是「本机确实没有指纹」与「会话 cwd 没传、读到安装目录」的唯一分界。
  - **钉住**：`tests/log-audit-stage-skip.test.mjs` 4 条——0 行的免责、行数/会话数不混、
    路径要出现、以及「跳过 ≠ 放行安全」这句结论不许丢。
- docs: `KERNEL-DEFECTS` C5 记为「留痕这一半已修」——计数进自评覆盖率分母仍属 3.6.1 A1，
  不在这批顺手做；现在这层「睡着了」可被数出来、也能在报表里看见，但不参与任何比率

### 数据落点：跟工作区走，不跟包走（2026-12-03）

- fix(dsh): 〔影响面：3.0.6〕审批单 / 心跳 / 卷宗三处落点改按会话工作区，不再按包位置上溯 4 级
  - **问题**：三处都是 `../../../../.focus-guard/`。开发仓里上溯正好是仓根，看不出来；
    装进 `node_modules/.pnpm/focus-guard@x/node_modules/focus-guard/` 后落到包旁边，
    而审计 2026-11-15 起已按会话工作区 → **同一套状态被劈成两半**，重装即丢。
  - **为什么这是判错，不只是难看**：插件把 pending 写进包目录，人按提示在自己项目里敲
    `focusguard approve`，CLI 按 cwd 找——读不到那份批准，该放行的永远不放行，两边都以为自己是对的。
    装成消费者后这条链一次也走不通，而症状只是「批不上」，看不出原因。
  - **触发条件不是 pnpm**，而是「包的父级不是项目根」：npm 平铺到 `<项目>/node_modules/`
    上溯 4 级碰巧对，pnpm 与 dsh profile 布局都不对。所以它从 3.0.6（10-18）活到 12-03。
  - **改法**：三处共用 `resolveDataDir()`（与审计同一个 provider）。拿不到会话的（心跳定时器）
    退「本进程最近登记的工作区」并**进程内锁死**——文件位置漂移比位置错更坏，
    读的人会看到旧文件静止不动，误判成插件死了。
  - **CLI 侧另一条判据**：人在自己项目里敲命令，`process.cwd()` 就是项目。
    `focusguard` 与 `status` 从 cwd 向上找 `.focus-guard`；插件进程相反（cwd 是宿主安装目录），
    同一个变量在两种进程里含义相反，所以不能用一个函数通吃。
  - **钉住**：`tests/data-home-routing.test.mjs` 9 条——三处落点、无 provider 时回退不抛、
    心跳锁死不漂移、审批按会话分流（B 的请示不覆盖 A）。
- fix(dsh): 〔影响面：3.0.6〕审批提示里的 CLI 改成按包位置算出的绝对路径
  - 原文写死 `packages/core/tools/focusguard.mjs approve`——包里没有这一层，
    而这是人被闸住时唯一的出口。同类两处：`hardCheck` 的指纹修复指引、`fg_env` 返回给**模型**的文本。
  - **钉住**：`tests/ptc.test.mjs` 断言提示里的路径 `existsSync` 为真——不只断字符串形。
- docs: 新增 `packages/core/docs/drafts/CLIENT-INSTALL.md`——安装面问题清单（已修 8 / 未修 4）
  - 只记**安装态才成立**的问题：开发仓里一切正常，因为包就在仓里、cwd 就是仓根。
  - 未修里最重的三条：`bin` 没有 `focusguard`（敲不到）、`skills/focus-rules/SKILL.md`
    仍指开发树（模型读的）、装完往用户项目写 `.ai/` 与 `.focus-guard/` 却不写忽略规则
    （`git status` 污染，且 `AUDIT.log` 行里带命令原文，一次 `git add .` 就提交进仓库）。
  - 实证：包 196 文件 / 1.9 MB，`tools/` 96 个里运行时只需要 5 个，**9 个在安装环境直接报 ENOENT**。
- fix(dsh): 〔影响面：3.0.6〕心跳首次解析到的回退值不再锁死
  - **问题**：`apply()` 里第一次调 `statusFilePath()` 发生在 `agent/created` 之前，那时还没有工作区。
    旧实现把那次的回退路径写进 `lockedFile` 永久锁死——后面有会话了也不改，心跳永远写包旁。
    `probe5` 在 pnpm 布局下实拍到的就是这一条：工作区里 `status.json` 一直不出现。
  - **改法**：只在真的解析到工作区时才锁；没有就返回回退常量，调用方据此跳过这一跳。
    宁缺一轮，不要一个错位置的右值——错位置的文件会被读成「插件的日志」，
    而在项目里读不到又会被读成「插件没加载」。
  - **钉住**：`data-home-routing` 加一条回归锁——先无工作区再给工作区，断言必须切过去。
- fix(core): 〔影响面：3.5.4〕CLI 交进来的工作区，母版终于读了
  - **现象**（`probe7` 在真实安装上抓到）：`rm -rf` 触发 ask，pending 单正确落在用户项目里，
    人在**同一个项目**里敲 `focusguard pending` 却读到「（无待批请求）」，`approve` 报
    「没有待批请求」——闸住了却批不了，链就断在这儿。
  - **根因**：上一批把 CLI 改成「从 cwd 向上找 `.focus-guard` 并写进 `FG_PROJECT_DIR`」，
    可 `resolveProjectDir()` 只读 provider。**改了一半**：设了没人读。
  - **改法**：provider 未注册时读 env（`FG_PROJECT_DIR` / `CLAUDE_PROJECT_DIR` / `ZCODE_PROJECT_DIR`）；
    provider 一旦注册就是唯一权威，它说不认识这个 sid 就回空——多会话宿主里退 env 猜一个，
    才是把别人的日志写脏。
  - **钉住**：`data-home-routing` 加两条——CLI 的 env 必须被认、provider 说空不许退 env。
- docs: `KERNEL-DEFECTS` 新增 C6（同一句判据：缺「工作区自己」），总数 12 → 13

### 审计：判决与动作必须同向（2026-12-03）

- fix(dsh): 〔影响面：3.5.4〕观察模式放行不再写成 `deny`
  - **问题**：`riskStage` 的高危分支调 `auditDeny(...)` 后 `return null`（放行），而 `auditDeny`
    写死 `action: 'deny'`。日志说「拒绝」，工具照跑。本机 2150 行里 28 条 deny，其中一部分属这一类。
  - **为什么比「少写一行」更坏**：`AUDIT.log` 是唯一对外事实层，记错的判决没有第二处可纠正；
    复盘按它算拦截率，会把观察期的放行算成战果。与 C5 同型（两种事实同形），方向相反。
  - **改法**：新增动作 `risk-observed`（verdict 组、`level=2`），观察模式改调它；
    行里与 `deny` 同形保留 `tool` / `command` 指纹，`risk` / `category` / `backend` 单列成字段。
  - **顺带修掉的分支次序**：原实现先无条件写 deny、再判断 `observe.effective`，启用 ask 的那一刻
    同一件事会同时留下 deny 与 needApproval 两个矛盾判决。现在 effective 只写 `needApproval`。
  - **历史日志不回溯**：此前属于观察模式的那些 `deny` 行只能靠 `trigger=risk:*` + 无对应审批行
    识别。日志是只追加的证据，不做脚本事后清洗。
  - **钉住**：`tests/risk-observed-audit.test.mjs` 3 条——放行对应 `risk-observed`、
    审批对应 `needApproval` 且该会话只有一行、动作可进图表；`log-audit-stage-skip` 加 1 条——
    报表把 `risk-observed` 单列并且不计入拦截行数（否则换个名字继续误导读者）。
- docs: `KERNEL-DEFECTS` C7 记为已修

### 命名：第 2 层判定函数改叫 `scoreRisk`（2026-12-03）

- refactor(dsh): 〔开发期〕`riskOf` → `scoreRisk`，`riskOfHeuristic` / `riskOfSentinel` 同族改名
  - **为什么改**：原名的读法是「风险关闭（risk-off）」，而它做的事正好相反——给命令**打分**；
    缩写串也被读成随机字母。它不裁决放行或拒绝（裁决在 `riskStage`），所以叫「打分」才准。
  - **一族三个**：`scoreRisk`（注入接口，`preExecuteListener({ scoreRisk })` / `ctx.scoreRisk`）、
    `scoreRiskHeuristic`（进程内规则表）、`scoreRiskSentinel`（子进程）。
  - **范围**：源码 3 处 + `selftest` + 9 个测试文件 + 5 份文档；`HANDOFF` 与历史版本 CHANGELOG 不动——
    那是过程记录，改名不应改写「当时叫什么」。
  - **钉住**：`sentinel-parity`、`sentinel-cache`、`risk-default-inproc`、`risk-observed-audit` 等
    8 个文件 49 条用例全绿，导出面由 `pipeline.mjs` 转发，无别名保留（不做双名过渡）。

### 安装面：装完还敲得到、写对地方（2026-12-03）

> 这一节全部是**安装态才成立**的问题：开发仓里一切正常，因为包就在仓里、`cwd` 就是仓根。
> 逐条带复跑方式的清单在 `packages/core/docs/drafts/CLIENT-INSTALL.md`。

- fix(pkg): 〔影响面：3.5.4〕`bin` 补上 `focusguard`——人在闸里时唯一的出口敲不到
  - `tools/focusguard.mjs` 有 shebang，只是没声明进 `bin`——`node_modules/.bin/` 里没有它，
    提示文案只能给一整条绝对路径让人复制。
  - 现在 `bin` 同时有 `focus-guard-brain` 与 `focusguard`；提示改成「短命令优先、绝对路径留作退路」——
    老版本装出来的包没有这条软链，两条都写才不会把已经在闸里的人指到死路上。
- fix(dsh): 〔影响面：3.5.4〕模型读的指引不再指向开发树
  - `skills/focus-rules/SKILL.md` 三处 `packages/core/...` → 包内相对路径。
  - 常驻注入那句「细则见 docs/RULES.md」→「细则见法典全本（随包 docs/RULES.md）」。
    原文在**用户项目里**指向不存在的路径（包里那份在 `node_modules/focus-guard/docs/`）。
    代价是 rules 段 +24 字节（520 → 544），黄金指纹同步更新——多 24 字节换掉一个必然落空的指引。
- fix(dsh): 〔影响面：3.5.4〕运行时目录写进 `.git/info/exclude`
  - 会话启动时若工作区是 git 仓库，追加 `.focus-guard/` 与 `.ai/`。选 `info/exclude` 而不改用户的
    `.gitignore`：前者只影响本机、不进版本控制，也是 FG 自己一直在用的方式。
  - 不只是「看着烦」：`AUDIT.log` 每行带 `command` 字段的命令原文，一次 `git add .` 就把命令历史
    提进仓库——可能是公开仓库。
  - **钉住**：`dist/cleanroom/probe6.mjs` 四段实测——写入成功、二次启动不重复（9 行 → 9 行）、
    非 git 目录不造 `.git`、`git status --short` 变空。
- fix(core): 〔影响面：3.5.4〕审批队列写不进去不再抛
  - `createApprovalRequest` 的 `mkdirSync` 与写盘不在 try 里。工作区只读（pnpm store、只读挂载）时，
    「请示」这个最后的出口自己变成异常，把一次待批准升级成一次工具崩溃。
  - 失败返回 `{ id, file, created: false, error }`，不抛；`approvalHint` 遇到 error 会改口，
    不再叫人「去终端敲 approve」——那份单不存在，敲了也读不到。ask 照常返回。
- fix(dsh): 〔影响面：3.5.4〕`start-fired` 停写
  - `RETIRED_ACTIONS` 写着「由 reset-fired 承接（会话启动不再单独记一行）」，但 `session-start.mjs`
    一直还在写——声明与实现相反，真实日志里留着 7 行「已退役」的名字。
  - 会话启动的证据由 `rules-registered` 承担（每会话一行、含引擎版本）。
- docs: 〔开发期〕`cordis.patch.yml` 的安装说明改成两种布局都能对上
  - 原文 `dsh plugin add <本仓库 packages/core 目录>` 装在别人机器上没有可执行的含义。
- test(tmp): 〔开发期〕跑完全量不再往 `%TEMP%` 堆垃圾
  - 11-28 建了 `tests/lib/tmp.mjs`（`tmpDir` / `tmpFile`，进程 exit 自删），当时的结论是
    「旧测试不改，兜底已能覆盖」。但兜底的唯一调度点是**会话启动**，而跑 `node --test`
    从不启动会话——37 个不自清的测试从那天起一次都没被收过，实测积到 252 个 `fg-*`。
  - 改法不是"补 after()"（这条约定已经失败过一次）：73 个文件的 `mkdtempSync(join(tmpdir(),…))`
    与 `join(tmpdir(),…)` 全部收敛到 `tmpDir` / `tmpFile`，再加一条静态闸挡住新写的。
  - 闸只抓**造**不抓**读**：`readdirSync(tmpdir())`、`p.replace(tmpdir(), '<tmp>')` 放行——
    它们是读和显示，逼作为一行日志改 import 属于误伤。
  - **钉住**：`tests/tmp-hygiene.test.mjs` 2 条；全量 970 条前后 `%TEMP%` 的 `fg-*` 计数 252 → 252
    （此前每轮增约 8 条）。
- fix(dsh): 〔开发期〕动作退役后测试跟着走
  - `start-fired` 退役时 lifecycle 与 seams 两条用例仍断言旧名，全量跑红；单独跑也红，
    只是此前没人跑全量，所以一直没人看见。
  - `RETIRED_ACTIONS` 把承接者写成 `reset-fired`（心跳每回合开轮），与实现注释里的
    `rules-registered` 相反，一并改正。
  - 新增对账闸：测试里不许出现 `action === '<退役名>'`。不同步断言的两种结局都不好——
    红（还算看得见），或被一条历史行蒙对。

### 临时资源：测试与工具合成一个入口（2026-12-04）

- fix(core): 〔开发期〕`tools/` 八个工具改走 `src/core/temp.mjs`
  - 病根与测试侧同形：各自 `mkdtempSync(join(tmpdir(), 'fg-xxx-'))`，落点在用户可见的
    `%TEMP%` 根。四个自删，`selftest` 只删四个落点里的两个（卷宗与 approvals 一直留着），
    `release` 的两个 notes 文件从来不删——「清没清」取决于作者当时记不记得。
  - 现在统一落 `stateDir()/tmp`、命名 `fg-t-`，退出由 `dispose()` 整体删；
    被 kill 时由 `scratch` 的 `tmp` 区按 TTL 收。`%TEMP%` 根只留一个 `focus-guard`。
  - `install-check` 的跨进程锁也搬进 `stateDir`：崩一次不再在临时目录根留一个 `.lock`。
  - `sweep` 的 readdir 把 ENOENT 记为跳过而非失败——新装环境首次运行不再报「清理失败 ENOENT」，
    真正的 EPERM/EBUSY 才进告警。
  - 顺带修掉自检两条依赖 cwd 的用例：`a.md` / `b.txt` 走相对路径会被展开进 `packages/`，
    从 `packages/core` 跑即命中改动面闸——那条「验第1层」的用例实际在验「cwd 在哪」。
    其中 `b.txt` 一直靠上一条被拦时顺带置的 `valueGateSeen` 放行。
- refactor(core): 〔开发期〕两侧合成一个入口——`tests/lib/tmp.mjs` 删除
  - **为什么上午那版还不算合**：同一条规则（造了就在进程退出时删）被实现两遍，
    落点还不一样（`%TEMP%` 根 vs `stateDir()/tmp`）。改一处漏一处的形态没变，
    只是把「工具会不会忘」换成「两套要不要同步」。
  - **判据换了**：临时文件不属测试也不属工具，属**进程**——进程一死它就是垃圾。
    所以造与删都只能在 `src/core/temp.mjs` 一处；测试通过 `FG_STATE_DIR` 重定向自动进沙箱，
    工具落真实状态目录，同一个函数两句话说完。
  - **改法**：`tests/lib/tmp.mjs` 删除，98 个文件与 173 处调用改指 `tempDir` / `tempFile` /
    `dispose`；`SCRATCH_TMP_PREFIX` 从清扫端（`scratch.mjs`）移到产生端（`temp.mjs`），
    正则由它生成——清扫端跟着产生端走。`scratch` 的 `tool-scratch` 区随之改名 `tmp`。
  - **别把「替代实现」当夹具**：`audit-isolation-branches` 原先在沙箱里手写一份假 `tmp.mjs`。
    假货与真品一旦分叉，这条测试保护的就是仓库里不存在的东西。改成复制真文件
    （`temp.mjs` + `tempPath.mjs`，两个文件、一条依赖）。
  - **钉住**：`temp-entry.test.mjs` 10 条——落点、清理契约、不创建文件、空扩展名、tag 净化、
    子进程正常退出真的删、`FG_KEEP_TMP` 只豁免 exit 不豁免 `dispose`、幂等、不撞名、
    `tests/lib` 下不许再长出第二份入口；`tmp-hygiene` 的白名单缩回两处（判据自身 +
    `tempPath.mjs`），并新增「`tests/lib` 只该有 `harness.mjs`」。
- feat(tools): 〔开发期〕`tmp-why`——临时文件能反查父文件，旧产物按代次归因
  - **要解决的问题**：`E:\DSH\.fg-tmp` 那次核查，91 个条目、25 种旧前缀，只能逐个 `grep` 猜，
    最后交出的结论是「代码里零命中」。那不是答案，是没证据。名字里只有调用方随手写的 tag，
    且常经 helper 转发（`harness.sandbox(tag)` → `tempDir(tag)`），grep 追不到源头。
  - **改法**：`temp.mjs` 每造一个写一行 `stateDir()/tmp-ledger.jsonl`，`site` 从调用栈取，
    连同 `pid` / `at` / `tag` / `kind`；`tools/tmp-why.mjs` 读账本给出「父文件:行 + 进程是否还活着」。
  - **没有账本也能给方向**：按落点判代次——`stateDir()/tmp` 是现役，`tmpdir()` 根是 12-04 前；
    形态只用于区分临时资源与状态文件（`focus-guard-*.json` 不算垃圾）。位置即版本号，
    这一层不依赖任何会被删掉的文件。
  - **历史旧文件有第三条路**：现役源码零命中时用 `git log -S fg-<tag>` 找出动过这个名字的提交。
    `fg-ttl-…` 就是这样定位到当初造它的两次提交——产物还在、代码已删时，这是唯一能答的地方。
  - **账本不放在 `tmp` 区**：它是过程记录，要活过产物本身（产物被删了才最需要查它是谁造的）。
    放 `stateDir` 根、名字不带 `fg-t-` 前缀，`scratch` 的正则匹配不上；超 256 KB 只留尾部 400 行，
    `FG_TMP_NO_LEDGER=1` 可关（沙箱根目录这类夹具用）。
  - `normTag` 剥掉调用方自带的 `fg-` / `fg-t-` 前缀：`mutate.test.mjs` 曾传
    `"fg-mutate-e2e-"`，造出 `fg-t-fg-mutate-e2e-…`，两层前缀会被形态判据当成旧代。
  - `sandbox()` 造沙箱根目录时临时置 `FG_TMP_NO_LEDGER`——夹具本身不该进真实账本。
  - **钉住**：`temp-why.test.mjs` 13 条（父文件指回调用点、三种 `kind`、账本压过形态、
    落点判代次、状态文件不算垃圾、外来命名不归类、四种 tag 形态、坏行容错、
    `FG_TMP_NO_LEDGER`、CLI 与库同源、`--all` 能扫到刚造的那一项）；`tmp-hygiene` 新增
    「tag 必须是字面量」；`temp-entry` 的创建点判据改为盯 `mkdtempSync(join(box()`——
    原来的字面计数把模块里的退役说明也算成了一次实现。
- fix(core): 〔开发期〕无扩展名的 `path` 谁都清不掉——规则匹配补上「类型也必须对上」
  - **缺口**：`tempFile(tag, '')` 造 `fg-t-<tag>-<pid>-<seq>`，没有扩展名。这个形状同时
    匹配目录正则；`sweep` 只按名字取第一条规则，取了目录规则后因类型不符 `continue`，
    **不会回退**到下一条文件规则。文件规则又要求已登记后缀——两边都不收，被 kill 一次
    就永久留一个。
  - **改法**：规则选择改成「名字匹配 **且** `kind` 与 lstat 结果一致」；新增
    `FG_SCRATCH_PATH_RE`（以 `-<数字>-<36 进制>` 收尾），`tmp` 与 `scratch` 两区各加一条。
  - **钉住**：`scratch-scheduler` 新增「path 与同形目录互不遮蔽」——过期 path 必删、
    真目录不许被 path 规则收走。

### 临时资源：反查强度对齐创建强度（2026-12-04）

> 上一批把「造」统一了，但「查」停在按名字精确匹配：账本记了 `tag`/`pid`/`site`/时间四列，
> 查询只用第一列。只记不查等于没记——`%TEMP%` 那次 91 项、25 种旧前缀，反查最后只能给
> 「代码零命中」，那不是结论，是没证据。

- feat(core): 〔开发期〕账本升到 v2，一行一次事件而非一行一个名字
  - **缺口**：v1 只有 `make`。删没删、删失败、被 TTL 收走全都不在账上，反查只能回答
    「造过」，回答不了「还在不在」。
  - **改法**：`make` 仍是每资源一行（要逐条查父文件），释放合并为一行汇总
    （`dispose` / `keep` / `reap` / `reap-fail`，名字进数组）。逐个记释放会让一次全量
    多几千行，rotate 反复触发，反而看不清「哪一次运行」。
  - **记全一行的四件事**：`run`（`pid@启动时刻`，裸 pid 不够——Windows pid 回收快，
    同机两次运行可能同号）、`argv`/`cwd`（哪个命令在哪造的）、`chain`（调用链 3 帧：
    `harness.sandbox(tag)` 转发时 `site` 指向夹具本身，`chain[1]` 才是真正要这个资源的
    地方。单帧等于把「谁盖章」当「谁要的」）。
- feat(tools): 〔开发期〕`tmp-why` 从「按名字查」扩到八条轴
  - 八个查询轴：`--all` / `--runs` / `--gone` / `--tag` /
    `--site` / `--run` / `--pid` / `--kind` / `--argv` /
    `--cwd` / `--since`，与库 `queryLedger` 同源（CLI 不许自己再拼一套过滤）。
  - `tag`/`kind` 过滤后必须把带这些名字的**汇总行一起捞回来**，否则释放事件被滤掉，
    输出变成「2 次创建 / 0 次释放」——比查不到更像结论。
  - `--since` 写错直接 exit 2。原来静默当 0，等于「全部」，还看起来正常。
- fix(core): 〔开发期〕五种下落分开说，`keep` 不再被算成泄漏
  - 结局是 `dispose` 成功 / `dispose`+`failed` / `dispose`+`leaked` / `keep`（主动保留，
    不是缺陷）/ `reap`+`reap-fail`（TTL 收走 / 收不掉）。混成一句「没释放」会把整改方向
    指错。
  - 取**最后一条生效事件**按账本行序，不按固定优先级：`keep` 与 `reap` 会先后出现
    （保留现场 → 一周后被收走），固定顺序会把「已被收走」说成「仍在保留」。
    反查给出反向结论比没有结论更糟。
- fix(core): 〔开发期〕`dispose()` 不再吞错、不再清空列表
  - 原 `catch {}` 让 EBUSY 与「已删干净」在外部同形，是「清了半天还有」查不出原因的根子。
    现在删失败记 `failed`、返回后复查仍在记 `leaked`，退出时往 stderr 报一次。
  - 不 `splice` 的原因：清空后 `box()` 会重建父目录，留下没人负责的空壳
    （实测每次跑测试留一个 `fg-t-entry-home-*`）。幂等改由 `done` 集合保证。
  - 账本目录本身被删（沙箱整体清理）不再计作「写入失败」：那是设计，不是故障。
    把它报成故障只会训练人忽略这条警告，与 `FG_ALLOW_AUDIT_GROWTH=1` 那条老路一样。
- refactor(core): 〔开发期〕反查拆成 `tempLedger.mjs`（读与判定）/ `tempQuery.mjs`（多轴
  查询与聚合）/ `tools/lib/tmp-report.mjs`（纯输出）。`temp.mjs` 已贴 400 行阈值，
  按本仓规矩是拆不是抬；产生端把反查接口原样转出，调用点不用改 import。
- 判据：`temp-why` 22 条（v2 字段齐、五种下落各一条、多轴逐列、`keep`/`reap` 谁晚谁是
  结论、tag 捞回汇总行、`groupRuns`、`ledgerGone`、CLI 与库同源）；`tmp-hygiene` 补三条
  静态判据——`dispose()` 正文不许出现 `catch {}`、必须落 `op:"dispose"`、必须 `existsSync`
  复查；`temp.mjs` 必须转出四个反查接口。

### 临时资源：有用的跟工作区走，没用的就地删（2026-12-04）

> 上一批把「造」与「查」对齐了，落点却没分：状态（熔断 / 审计 / 账本）与临时产物
> 同住 `%TEMP%/focus-guard`。清理端于是要对同一批路径同时做「全部保留」和
> 「全部删除」——判据只能对一半。实测 `%TEMP%` 顶层堆了 201 个旧入口产物，
> `stateDir/tmp` 里另有沙箱根残留。

- refactor(core): 〔开发期〕`stateDir()` 跟工作区走，`scratchDir()` 独占 `%TEMP%`
  - **判据是「有没有读者」**：熔断状态、审计日志、账本都有人读（守卫每次调用前读
    状态，人排查读审计与账本），所以进 `<项目>/.focus-guard`，与审批单 / 心跳 /
    卷宗同一个 `resolveDataDir()` 来源，由 state 区 TTL(7d) + 上限(500) 管。
  - `tempDir` / `tempFile` 的产物没有读者，一次调用内用完即弃，所以留在
    `%TEMP%/focus-guard/tmp`：进程退出即删，被 kill 的由 tmp 区 TTL 收。
    它不进用户工作区——否则 `.focus-guard/` 每跑一次测试都长出新目录。
  - 拿不到工作区（无会话、无 env）仍退 `%TEMP%/focus-guard`：宁可落个临时位置，
    也不在项目外瞎猜。
  - **忽略规则**：状态进项目之后，`.focus-guard/` 里装的是熔断决定与命令原文，
    一次 `git add .` 就会提交。`cleanStaleTemp` 顺手把 `.focus-guard/` 补进项目
    `.gitignore`；写不进去不阻断存储，但要让人知道（否则是静默的仓库污染）。
- fix(core): 〔开发期〕沙箱根被重建后没人负责，每次跑测试留一个 `fg-t-entry-home-*`
  - `dispose()` 会把 `stateDir()` 自己删掉并记进 `done`，此后无论是本进程再
    `tempDir()`，还是子进程拿着同一个 `FG_STATE_DIR` 写入，都会把整条路径重建。
    重建的目录不在 `created` 里，而 `done` 那条仍冒充「已清理」，退出时跳过删除。
  - 判据改成造之前对一次账：`done` 里记为清理完、路径却还在的，撤回来重新负责。
    不能放进 `if (!existsSync)` 分支——目录被外部重建时那个分支根本不执行。
- refactor(core): 〔开发期〕落点再收一次：`%TEMP%` 零写入，临时产物并入项目
  - **推翻上一批的判据**：按「有没有读者」拆两处，等于把判据立在一个查不清的量上——
    `tempDir` 的产物到底有没有人读，取决于调用方怎么写。拆完现象也没变：
    `%TEMP%/focus-guard` 里仍有 337 个没人读的 `focus-guard-ask-*.json`，
    加上项目内一份，排查要看两个地方，TTL 也只管得住自己那一半。
  - **判据改成按生命周期归拢**：`scratchDir()` 直接就是 `stateDir()/tmp`，
    临时产物与状态在同一棵树里。`dispose()` 退出自删 + tmp 区 TTL(7d) 与上限，
    两套机制作用在同一处，不再各管一半。项目外零写入。
  - 拿不到工作区退 `process.cwd()/.focus-guard`，不再退 `%TEMP%`：hook 总在某个
    工作目录里跑，那就是它此刻的项目根；`%TEMP%` 里的东西没人负责，正是要根除的形态。
  - **旧目录一次性收掉**：`%TEMP%/focus-guard` 整目录删（`legacy-tmp-root` 规则，
    `expireAll`），实测 337 条。不用一次性标记——标记写了但目录还在时不会重试，
    会留一个空壳；只匹配一个精确名字，常驻规则每次多一次 `lstat`，代价为零。
- 现场清点：`%TEMP%` 顶层 `fg*`、`%TEMP%/focus-guard`、项目内 `.focus-guard/tmp`
  跑完全量为 0；下一轮启动只会出现项目内的 `tmp/`，且 `dispose()` 退出即删。

### 测试输出：失败清单压到尾部（2026-12-04）

> 全量一条红，要在几万行 TAP 里 `grep "not ok" -A 6` 再逐条对齐 `location`；一次没读全
> 就得重跑。小步测试的成因有一半在这里——不是不会一次改完，是一次看不全。

- refactor(tests): 〔开发期〕`audit-isolation` 捕获子进程输出，尾部给失败清单
  - 每条一行：`✗ packages/core/tests/x.test.mjs:717  用例名`，下一行是错误首行。
    父 suite 的 `N subtest failed` 折成 `·` 并排在后面——它只是转述，不是新信息。
  - 行号取 TAP 的 `location`（不是 `stack` 首帧：那是断言内部的行）。
    路径相对仓库根，`E:\…` 与 `/…` 两种分隔符都归一。
  - `stdio` 由 `inherit` 改为捕获后一次写出，`maxBuffer` 64MB。代价是跑的时候看不到
    实时滚动，收益是结束时一眼看全——正是本仓「一次跑、多次读」要的形状。


### 临时资源账本：把「扫不动」和「收不掉」拆开（2026-12-04）

> 巡视时账本里躺着两条 `reap-fail: ENOTDIR`，工具端查出来却是空的。再往下看，
> 那两条根本不是回收失败——夹具把 scratch 目录换成了文件，那一轮连 `readdir` 都没成功。

- fix(core): 〔开发期〕`sweep` 按阶段分流失败
  - `phase:"remove"` 落 `reap-fail`；`readdir`/`lstat`/`mark` 落新的 `scan-fail`。
  - 混记的代价不是"看起来乱"，是**整改方向反掉**：`reap-fail` 的结论是「查谁握着它」，
    而那条路径连回收名单都没进过。这类噪声不会让人少查一次，只会让人不再看。
- fix(tools): 〔开发期〕`tmp-why` 读 `failures`，并新增 `--op` 轴
  - 账本写了 `name`/`path`/`code`/`phase` 四个字段，展示层一个都没用，于是
    `reap-fail` 在工具里等于空行——又是"造的比查的强"。
  - `--op <make|dispose|keep|reap|reap-fail|scan-fail>`：查询库早有 `op`，CLI 没暴露。
  - 单文件视图多一行 `扫描`，与 `下落` 分开：一处说"没扫到"，一处说"删没删"。
- fix(core): 〔开发期〕账本保留期改按时间算，10 天（原为最多 800 行）
  - 保留期必须 ≥ 资源 TTL(7 天)：否则文件第 7 天被收走、记录第 5 天就被轮转删掉，
    反查面对一次刚发生的回收只能说"账本里没有"，比没有账本更让人以为干净。
  - 行数不是保留期的近似，它就是错的单位：一天 200 多行，800 行只有四天。
- 判据：`scratch-scheduler` 钉「readdir 失败只进 `scan-fail`」；`temp-why` 钉
  「`scan-fail` 不参与结局判定，真 `remove` 失败照样报 `EBUSY`」；`tmp-hygiene`
  加静态判据钉住分流，防止两类又被合回一行。
- refactor(tools): 〔开发期〕模块清单拆两册——按关注面，不按行数
  - 清单涨到 427 行，`smells` 源文件变 7 条（本版记账 6），顶到 file-length 阈值的边。
    拆成 `modules-engine.mjs`（运行时链路 21 个）与 `modules-support.mjs`（适配 / 工具 /
    自检 / 文档 14 个）；`modules-list.mjs` 只剩仓根元数据与合并。
  - 依据是**变化节奏**：引擎那批改动常跨模块联动，要放在一起比；配套那批跟着外部面
    （宿主 schema、发布流程、文档）动，与判定逻辑无关。同一份 427 行挪进三个文件也能
    过闸，但那是搬家——拆开之后「哪个模块落后」才回答得出来。

### 报点：模块台账跳到写着那一行的那一册（2026-12-04）

- fix(tools): 〔开发期〕清单拆两册后，台账报点退成 `:0`
  - `LIST_FILE` 仍指合并文件，`adapters` 已在 `modules-support.mjs`；`idLine` / `pathLine`
    只在合并文件里找，找不到返回 0——行号退成 0 比没有行号更费时：人得自己翻三册。
  - 改为 `locateInBooks()` 按 engine → support → list 顺序查找，返回**真正写着那一行的那一册**；
    重复 id、路径缺失、路径重叠三处报点一并跟着走，`nth` 越界取最后一次（保留原 clamp 语义）。
  - 判据：`where.test` 从「`line > 1`」改成「跳到那一行，真写着这个 id」——行号非零不算对，
    得落在写着它的那一行。

### 交付面：钩子回到包里，第一跳自适应（2026-12-04）

> 12-03 的结论是「`hooks/hooks.json` 的第一跳写死 `packages/core/`，包里没这一层，
> 这份装配声明永远不会被消费」。判据没错，但由此把 `hooks/` 摘出 `files` 是记错了因果：
> 该修的是那一跳，不是让钩子退出交付面。代价落在装包的人身上——npm 装只拿到原生插件
> 那一半，想走官方桥或给 ZCode / Claude Code 用就得 clone 整仓。

- feat(pkg): 〔开发期〕`hooks` 重回 `files`，六条命令的第一跳改为两候选探测
  - 先 `<插件根>/packages/core/hooks/guard.mjs`（整仓当插件时成立），再
    `<插件根>/hooks/guard.mjs`（npm 包当插件时成立）；子命令原样透传，
    `spawnSync` 的退出码用 `process.exit` 带回——硬拦截的 exit 2 不能在这一跳丢掉。
  - 包体 120 → 123 文件 / 472K → 500K；`guard.mjs` 的 `../src/core/*` 依赖在包根布局下
    正好指回包内 `src/`，不需要额外镜像。
- 判据：`acceptance` 的「六条钩子与引擎实现一一对应」改从 `[g,'mode']` 取子命令；
  实测包根布局的 `SessionStart` 注入与仓库根布局一致，`git push --force` 在包根布局下仍 exit 2。

### 交付面：皮层随包、路径与死链上闸（2026-12-05）

- docs(install): 〔影响面：3.5.4〕安装指南补第 ④ 种装法：本地 tarball
  - 客户版走离线交付（`dist/focus-guard-3.5.5.tgz`），而指南只写了 npm / `github:` / 本地目录三种，
    拿到 tgz 的人无处可查。
  - 同时点明口径：**同一版本号可以打出内容不同的包**，认构建要认 sha256，不认版本号——
    开发期不升版本（政策第 1 条），3.5.5 会被反复重建。
- fix(pkg): 〔影响面：3.5.4〕皮层资产随包分发——`assets/` 回到 `files` 白名单
  - `assets/NOTICE.md` 从 3.5.0 起就写着「`assets/` 已列入 `files` 白名单，npm 包与 clone
    拿到的皮层资产完全一致」，而清单里一直没有它：装出来的脑壳是解析椭球，clone 的才是真网格。
    文档与清单各说各话，谁都不报错。
  - `brain-cosmic` 的判据同时收拢：此前看 `.focus-guard/viz/build-brain2.mjs`（开发机实验产物），
    而 `brain.mjs` 看 `assets/cortex.bin`，于是同一份输出里「真皮层网格」与「模板版」并存。
    现在只认 `assets/cortex.bin`。
- fix(tools): 〔影响面：3.5.4〕`focusguard status` 问母版要审计路径
  - 原按 `here/../../..` 上溯：仓库里正好是仓根，装成包后上三级是 `node_modules`——
    人在自己项目里看到 4 行日志，它报 0 行。改调 `auditFilePath()`，与拦截时写的那条同源。
- fix(dsh): 〔影响面：3.5.4〕忽略规则收成一处，`.ai/` 不再漏
  - 两套写法并存：`session-start` 往 `.git/info/exclude` 写两条，`scratch` 往用户的
    `.gitignore` 写一条。装出来的行为取决于哪条先跑到，而 `.ai/` 只在其中一条里。
  - 现在只有 `ensureRuntimeIgnored()`：用 `git rev-parse --git-path` 问真实位置
    （worktree 也对），两个目录一起挡；想公开卷宗仍可 `git add -f .ai/CASE_FILE.md`。
- fix(tools): 〔开发期〕交付面两项判据进 `install-check`
  - 在白名单展开后的文件集上查：① 机器相关绝对路径（盘符/家目录；注释与系统根豁免）；
    ② 包内 md 的相对链接必须落在包内。
  - 3.5.4 的 `HF_HOME || 'E:\venvs\hf-cache'` 与 `ARCH-MAP` 的八条死链，这两条都能拦。
    仓库里点得开、装完是 404——判据得在客户手里那份上跑。
- fix(ci): 〔开发期〕CI 加交付面作业：`install-check --strict` + 打包解包后跑 `client-verify`
- fix(tools): 〔开发期〕`client-verify --as-client`——验收跑在「用户机器」里，不再跑在开发树上
  - **病根**：`client-verify` 已存在，但三个条件让它验的不是客户路径——默认 `ROOT` 是开发树；
    一次性 cwd 建在 `ROOT` **内部**（`mkdtempSync(join(ROOT, '.cv-work-'))`），`../../..`
    往上爬三步又回到包根；`CLAUDE_PLUGIN_ROOT` 指回 `ROOT`。所以本地 `npm run client:verify`
    全绿只证明「开发树的钩子能跑」——`focusguard status` 读包相对路径那条在这里照样绿。
  - **改法**：加 `--as-client`，自己 `npm pack --pack-destination <tmp>` → 解到 `<tmp>/pkg`，
    `ROOT` 指向解包目录，所有一次性目录建在系统 `tmpdir()`。三个条件同时断掉：
    只有 `files` 白名单里的文件、cwd 在包外、`FG_*` / `DSH_HOME` 不继承开发机。
  - **新增四项判据**：`bin·status`（包外 cwd 跑 `focusguard status`，专打读包相对路径）；
    `运行时忽略`（`git init` 一个空仓库再跑 SessionStart，断言 `.git/info/exclude` 里有
    `.focus-guard/` 与 `.ai/`——开发树里这条早写好了，永远绿）；`审计契约`（调包里的
    `auditObserved`，断言写出的 `action` 是 `risk-observed` 而不是 `deny`）；
    `入口` 在 `--as-client` 下改静态检查——解包目录没有 `node_modules`，真 import 会因缺
    `cordis` 失败，那不是客户状态（客户由 pnpm 装依赖）。
  - **实测**：9/9 通过 · 2.4s。变异一次（把 `auditObserved` 写回 `deny`），`审计契约` 报红
    `实际：deny`——闸不是假绿。
  - **接进**：`check:inner` 加 `client:path`；CI 的 delivery 作业把手工 pwsh 三步
    （pack / tar / `--root`）换成一句 `--as-client`，少了「三条命令之间解包目录名写错」的余地。
  - Windows 的 `tar` 把 `C:\...` 当 `host:path`（报 connect 失败），改用相对路径 + `cwd`。
  - 本机批量删除保护会拒掉 168 项整批（阈值 50），`dispose()` 记 failed 并明说；靠 TTL 兜底收。
- feat(tools): 〔开发期〕临时资源反查升级
  - 名字规范化：`fg-t-<函数名>-<用户时区时间>-<后缀>`，一眼看出谁造的、什么时候造的。
  - 账本补 `frames`（文件:行 + 函数名），反查输出「文件 + 函数 + 模块 + 测试标题」，加 `--fn` 查询。
  - 调用点清单 `tmp-sites.json`（`npm run tmp:sites`）：父文件的可校验参数预先入库，反查直接读。
  - 时区由 `env.mjs` 的 `timeZone()` 校验，取不到退 UTC；函数名以源码为准（抗 V8 内联）。
- feat(tools): 〔开发期〕回收模块按「回收站垃圾量」定策
  - 实测本机每次删除都进回收站：整树删 1 条、逐项删 N 条（60 个文件 → 61 条）。
  - 逐项删加 40 项预算，超预算停手交给 TTL——不制造垃圾比「当场删干净」重要。
  - 删除失败的码分 `BULK_CONFIRM` / `SALVAGE_CAP` / `EPERM`，反查按码给处置建议。

### 删除归一个入口（2026-12-05）

> 主线：不可逆动作不许散着写。散着写不是"多几行代码"，是同一个事实有几种说法。

- refactor(core): 〔开发期〕新增 `src/core/delete.mjs`，删除只剩一个出口
  - **病灶**：`temp` / `scratch` 与十个工具各写一句 `rmSync`，同一个宿主拒绝在 A 处崩掉、
    在 B 处被静默吞掉、在 C 处记成 `UNKNOWN`（`gate:fast` 曾被它连崩两次）。
  - 判据与归码收在 `remove()`：整树删优先（回收站 1 条 vs 逐项 N 条），撞保护就短路，
    失败码分 `BULK_CONFIRM` / `SALVAGE_CAP` / `EPERM`。16 个文件改走它。
  - 闸门：`scratch-scheduler.test.mjs` 扫 `src/`+`tools/`，三个删除 API 只许在 `delete.mjs`。
  - 顺带查清「宿主保护」是谁：不是 Windows，也不是用户终端，是运行本仓库的 AI 宿主经
    `NODE_OPTIONS --require=…/node-safe-delete-shim.cjs` 注入的进程内 shim
    （阈值 50、按一次工具调用累计、前 50 次改成"挪进回收站"、第 51 次抛裸 `Error`）。
    机器级/用户级 `NODE_OPTIONS` 为空，用户在自己终端跑 `npm run check` 没有这层。
- fix(core): 〔开发期〕`dispose()` 汇总不再说假话
  - 现象：目录明明还在，汇总报「失败 1、仍存在 0」——失败分支跳过了 `existsSync` 复查。
  - 现在「删失败且仍存在」同时记 `leaked`：失败只说明动作没成，不说明东西走了。
- fix(tests): 〔开发期〕版本追赶判据由「等于」改为「不低于」
  - 开发期版本面本就领先已发布版本（树上 3.5.5、CHANGELOG 已发布最新 3.5.4 是常态），
    原判据把领先判成错，每条开发分支一落地就红一次——它在报一个不存在的缺陷。
  - 这条用例要防的是**一致地落后**：落后仍红，领先不红。

### 临时资源：判据扩到测试，产生端与删除端各自收成一个口（2026-12-06）

> 主线：规则覆盖不到的地方等于没有规则。测试此前就在规则之外。

- refactor(tests): 〔开发期〕40 个测试文件、约 200 处裸 `rmSync` 改走 `remove()`
  - **病灶**：删除判据只扫 `src/` 与 `tools/`，测试不在范围内。测试跑在宿主删除垫片下，
    真删被改成「挪进回收站」，E 盘实测积了 3756 条 `focus-guard-*` 状态与审计文件；
    而账本记着已删、断言全绿，没人看得见。
  - 判据扩到 `tests/` 与 `extended/tests` 两棵树，四棵树一律只许 `delete.mjs` 出现三个删除 API。
    确属被测数据或子进程代码串的行，行尾标 `delete-entry-ok: <理由>` 豁免，可 grep、评审可见。
- feat(tests): 〔开发期〕造目录也收成一个口——`mkdtemp` 只许出现在 `temp.mjs` 与 `client-verify.mjs`
  - 原判据只抓「`mkdtempSync` 里套 `tmpdir()`」与「`join(tmpdir(), …)`」，于是
    `mkdtempSync(join(stateDir(), 'x-'))` 能整条绕过，且照样不受 `dispose()` 管。
- fix(tests): 〔开发期〕验收套件的状态与审计不再落进真实 `.focus-guard`
  - 现象：为治 13 条落点错位，把子进程 `FG_STATE_DIR` 钉到本进程 `stateDir()`；直接跑
    （pre-push 就这么跑）时那就是真实状态目录，一次跑完漏 1900+ 个状态文件。
  - 现在本轮自建专用目录，状态、审计、审批单全落进去，收尾整棵真删。
- fix(core): 〔开发期〕`removeHardMany` 按 60 条分块
  - 一次传 1955 个路径约 156 KB，超 Windows 命令行上限，子进程根本没起来，
    一条都没删却只返回一个失败码。分块后失败只影响那一块。

### 发布面：预发布版本用天文代号 + 序号（2026-12-06）

> 主线：一个版本号可以出多次交付，但每次交付必须能被区分、被排序、被装到。

- feat(release): 〔开发期〕预发布版本号定为 `<正式版本>-<代号>.<n>`（本版代号 `vega`）
  - 规则见 `packages/core/docs/RELEASE-POLICY.md` 第二节补：代号每版一个、正式版发布后不复用，
    `n` 是该版本第几次预发布；CHANGELOG 不为预发布单独开段，标题写正式版本号 + 代号。
  - 排序由 semver 决定：`3.5.5-vega.2 < 3.5.5-vega.10 < 3.5.5`，正式版一发布，前面的预发布自动变旧。
- fix(release): 〔开发期〕预发布不再污染 `latest`
  - `publish.yml` 原来是无条件 `npm publish --provenance`，不带 `--tag` 时 npm 会把预发布挂到
    `latest`——用户一句 `npm i focus-guard` 装到的就是预发布版。现在按版本串里有没有 `-` 自动加
    `--tag next`，正式版仍走 latest。
- refactor(tools): 〔开发期〕版本比较收成一个实现 `tools/lib/semver.mjs`
  - 三处旧比较器都只认 `x.y.z`：`acceptance` 的 `cmp()` 在 `3.5.5-vega.1` 上得到 `NaN`
    （`NaN >= 0` 为假 → 「版本落后」假红），`docs-core` 的 `cmpVersion()` 段数不等于 3 直接返回 0
    （该报的落后不报），`version.mjs` 用字符串全等把 `3.5.5` 与 `3.5.5-vega.1` 判成不一致。
    现在三处共用一份 semver 2.0.0 §11 的比较，`version.mjs` 只对 CHANGELOG 那一行按 base 比。

### 兼容：Node 18 上崩在模块加载期（2026-12-07 发布后补）

> **建议用 Node 20 及以上。** 3.5.5 在 Node 18 上，凡走到临时资源（`temp` / `scratch`）的路径
> 都会崩在模块加载期。**不为它单独发 3.5.6**——guard 主链不经过那里，撞面窄；
> 修复已进 `main`，随下一版带上。

> 影响面：**Node 18 的装包用户**——`engines` 写的是 `>=18.17`，CI 也真跑 18.20。

`tempName.mjs` 与 `temp.mjs` 用了 `import.meta.dirname`，那是 **Node 20.11** 才有的。
本机是 22，`npm run check` 全绿；CI 的 18.20 一进来就是 `join(undefined, '..')`，
崩在模块加载期，一条用例都没跑到。三次推送连续红，根因都是这一行。

- 两处运行时模块改用 `dirname(fileURLToPath(import.meta.url))`，三处测试文件同改
- 新增 `tests/node-floor.test.mjs`：静态扫「高于 engines 下限的 API」，本机绿不代表 CI 绿。
  只在真炸过之后加规则，每条写明「哪一版才有 / 该用什么」——不预先收集「所有 20+ API」，
  那份清单永远不全，维护它比它挡住的坑还贵

## 3.5.4 · 2026-11-27


> 版本号依据：3.5.4 是测试债务六档的第一档「先让尺子能用」，只改测量工具与留痕字段，不动判定逻辑。
> **追加说明（2026-11-29）**：本段此后又收纳了几批动到判据的条目（执行体判据按版本拆、画像阈值接线）。
> 原「只改测量工具」的定性对后几节已不准确，未改写是因为它们同属这批改动，不为它们另开版本号。
> **追加说明（2026-11-30）**：再收纳一批**纯结构整理**（模块归位、审计拆分、删零读取字段）——
> 零行为变更，按三档考课属「日成」一档，同样不另开版本号。
> 发布状态：**已发布**——2026-11-30 发 npm（OIDC 受信发布 + provenance，`+ focus-guard@3.5.4` 201 回执 10:52:32Z）；tag `v3.5.4` / GitHub Release（Latest）/ npm 三面齐平。
> 日期口径：本段 2026-11-27 起草，此后持续追加；标题日期已按发版日钉为 2026-11-30。
> 影响面：**不是「无已发布版本受害」**——本段 18 条 `fix` 里 **7 条**修的是 `3.5.3` 发布版里就在跑的行为，
> 已改标 `〔影响面：3.5.3〕`：`pre-step` 把 11 个回合级字段按步清空、`reset-fired`/`residue-check` 每 step 记一行、
> `memory-distill` 把 FG 自己的心跳沉淀成「方法」、`shellIdForTool` 把 pwsh7 压成 5.1、原生 `Read` 不计入内存读账、
> `capScratchRoot` 跳过目录、画像阈值自 `3.0.8` 起写了没人读。其余 11 条只动本仓自检工具
> （`npm run mutate` / `smells` / `modules-audit` / `docs:lint`），装包用户不跑，属开发期。
> 初版写的是「全部条目 `〔开发期〕`，且只影响 `mutate` 与 `AUDIT.log` 的字段」——两处都错：
> 回合级字段按步清空影响的是执法骨架本身，不只是日志；2026-11-30 全量复核更正。

### 判定由一处出：两张规则表合上（2026-12-03）

> 这一节的主线是一条：**同一输入必须同一结论**。其余是装包面的收尾。
> 清单见 `packages/core/docs/drafts/CLIENT-INSTALL.md` 第 9–15 条。

- fix(core): 〔影响面：3.5.4〕风险判定默认改走进程内规则表，不再每次 spawn Python
  - **病根是两张表**：`sentinel.py` 的 rules 表停在 2026-10-07 的移植版，JS 侧 10-18 做过分级重构
    （`redirect` 0.3 → 0.15、`destructive_api` 从恒 0.6 改为按目标 0.2/0.4/0.9），Python 没跟。
    而默认调用链走的正是那个子进程，于是 `shutil.rmtree("/data")` 在装了 Python 的机器上判 0.6
    （低于 0.85 阈值，放行）、没装的机器回落 JS 判 0.9（转审批）。**同一命令两个结论。**
  - 现在默认 `scoreRisk = scoreRiskHeuristic`，`FG_SENTINEL=1` 才走子进程。
    `sentinel.py` 的表按 JS 补齐，含 destructive 四档分级。
    顺带把 93% 的判定成本（272ms/次 Python 冷启动）降到进程内调用。
  - **钉住**：`tests/sentinel-parity.test.mjs` 25 条命令逐条比对 risk / category / reasons，
    改一边忘另一边就红；`tests/risk-default-inproc.test.mjs` 用 `sentinelCacheStats` 证明
    默认链一次子进程都没起（比计时稳，慢机器不会假红）。
- fix(pkg): 〔开发期〕`files` 收窄到运行集：196 文件 / 1.85 MB → 116 文件 / 1.07 MB
  - `tools/` 从 96 个降到 20 个（含 6 个 lib），只发 `src` 真正 spawn 的（`env-fingerprint` /
    `first-run-sweep` / `focusguard`）、`bin` 的两个入口（`focusguard` / `brain-cosmic`）、
    法典指引的 `audit-chain`，以及 `selftest` / `log-audit` / `schema-fingerprint` 与依赖闭包。
  - 此前 9 个工具在安装目录直接 `ENOENT`（找 `packages/core/...`），病因都是「把开发树当运行环境」。
    实测七个保留工具在安装目录全部 exit 0；审批闭环在新包上仍完整走通。
  - `health.mjs` 一并摘掉：它 spawn 的是开发期体检工具，`REPO` 也算的仓根层级，装进 node_modules 取不到数。
- fix(pkg): 〔开发期〕`scripts` 只留客户端跑得动的 6 条
  - `test` / `eval` / `bench:*` 等原先指向包内不存在的 `tests/`，或指向不随包的工具。
    用户 `npm test` 只会得到 `ERR_MODULE_NOT_FOUND`。
  - 开发用的全套脚本仍在仓根 `package.json`，开发者不受影响。
- fix(pkg): 〔开发期〕`hooks/` 不再随 npm 包分发
  - `hooks/hooks.json` 六条命令都写成 `node "${CLAUDE_PLUGIN_ROOT}/packages/core/...`，
    而包里没有 `packages/core/` 这一层；也不含 `.claude-plugin/plugin.json`，
    Claude Code 本来就不会把这个 npm 包装成插件——这份装配声明永远不会被消费。
  - 它只对「整仓当插件」成立（仓根 `.claude-plugin` 的 `hooks` 指向它），那条路走 GitHub 分发。
- fix(dsh): 〔影响面：3.5.4〕`apply()` 幂等，同一上下文重复装载不再叠监听
  - 重复 `apply` 会让心跳定时器变两个，交替写同一个 `status.json`——外面看到的是「心跳忽快忽慢」，
    根因是装了两份。现在按 ctx 记 WeakSet：同一 ctx 第二次跳过并留一句 warn，换 ctx 照常装配。
  - **钉住**：`tests/apply-idempotent.test.mjs` 3 条（同 ctx 不增、原因可被看见、新 ctx 照常装）。
- fix(pkg): 〔开发期〕`assets/` 不进包（按许可原意改回去）
  - `make-cortex-asset.mjs` 注释写「产物放 `assets/`，不进 npm `files`，只随 GitHub 分发」，
    理由是源数据 CC BY-SA 3.0 与 AGPL-3.0 不兼容；实现却被改成随包发。现在按注释改回去，
    `brain` 缺 `cortex.bin` 时走已有的解析椭球降级（实测正常输出）。
- fix(core): 〔开发期〕删掉 `HF_HOME` 里的开发机默认值
  - `risk.mjs` 原写 `HF_HOME: process.env.HF_HOME || 'E:\\venvs\\hf-cache'`，
    那是 Needle 取权重的位置。而 needle backend 挂起中，这条分支不执行；
    默认值唯一作用是把开发机的盘符结构随包发给所有人。
    改为只透传、不给默认。

### 变异尺子：副本、超时、抽样（2026-11-27）

- fix(tools): 〔开发期〕变异副本从**白名单**改**黑名单**
  - **病根**：原只复制 `packages/` 与 `package.json`，测试一引用仓根文件基线就红，
    而报出来只有一句「基线测试未通过」，看不出是副本缺文件。
  - **改法**：复制除 `node_modules` / `.focus-guard` / `.ai` / `.archify` 外的全部；
    逐顶层条目复制，不依赖 `cpSync` 在目标已存在时的落点规则。
  - **实测**：`core/risk.mjs` 由「基线红、拒绝变异」转为 3/3 全杀（100%）。
  - **钉住**：`copyRepo` 参数化并导出，用例证明「新增顶层目录自动进副本」。
- fix(tools): 〔开发期〕去掉 `FG_AUDIT_FILE`，它让 26 条用例变红
  - **病根**：本意是「别写真实流水」，实际把审计写到了另一个文件名，
    而那些用例断言的是默认审计路径上的内容——等于让它们断言一个空文件。
  - **实测**：只设这一个变量 → 435 过 / 26 红；只清空三个 `PROJECT_DIR` → 461 全过。
  - **为什么删得掉**：隔离本来靠「cwd 是临时副本」，写脏也只在副本里。
    删后实测真实 `AUDIT.log` 一行未动（2104 → 2104）。
- fix(tools): 〔开发期〕基线失败区分「超时」与「测试真红」
  - 并行抽样时机器占满，平时 26 秒的测试集可能顶到超时，报成「未通过」会把人指去查断言。
  - survey 的单次超时默认放宽到 180 秒。
- fix(tools): 〔开发期〕抽样改**等距**，不再取前 N 个
  - **病根**：取前 3 个拿到的是文件开头的 import 与常量表，改了对行为没影响，
    结果一批模块齐刷刷 0 分，与单模块全量跑的 50%~100% 对不上。
- fix(tools): 〔开发期〕模块之间清 `.focus-guard` 再跑
  - 前一个模块的测试写脏状态，后一个模块的基线就读到脏数据变红。**同一份源码两种结论，只能是污染。**
- feat(tools): 新增 `mutate:survey` 与 `--jobs` 分片并行
  - 全模块抽样出分：**可测模块 72 个，平均 61.8%**；跳过 6 个（5 个纯常量表 + 1 个零覆盖）。
  - 串行约 25 秒/模块（78 个 ≈ 30 分钟），8 路并行降到 **688 秒**。
  - **未达计划里「≤5 分钟」的判据**，处置待批示：继续加并行度，或改判据为「≤15 分钟、发版前跑一次」。

### 交叉引用闸：索引同步不再靠手（2026-11-27）

- feat(tools): 〔开发期〕新增 `tools/docs-refs.mjs`，`--strict` 已进 `gate:fast`
  - **病根**：`VERSION-PLAN` 写着「决策写入 `ARCH-MAP` 待裁决表」，那张表不存在；
    `ARCH-MAP` 的版本路线写「27 条」，实际已是 42 条。两类错都能被机器判，却一直靠人翻。
  - **判据一**：点名了文档的小节引用必须指得到——`VERSION-PLAN.md 1.7 节`、
    `` `packages/core/docs/ARCH-MAP.md` 「待裁决」节 `` 三种写法都认（裸文件名 / 行内代码 / markdown 链接），
    目标文档里要有对应标题。
  - **判据二**：`1.7 节 … N 条` 的 N 必须等于该小节任务表的实际行数。
  - **不判**：裸写的 `7 节`（中文叙述里多指「拆开前的那个技能第 7 节」，机器分不清，硬判会淹掉真问题）、
    行号锚点（归 `legacy:audit`）、跨仓链接、路径写法是否规范（只问指不指得到）。
  - **实测**：30 份文档首跑 329 条，九成是裸 `§` 误判；判据收紧后 **0 条**，
    顺带纠出两处真漂移——排期表仍写「27 条」（实为 42）、`docs/README` 把 42 归错了小节。
  - **钉住**：`tests/docs-refs.test.mjs` 两条，钉的都是首跑真错过的：
    层级归并（`### 1.7.1` 下挂 `#### 3.5.4` 时 1.7 节被算成 0）、`2A` 这种带字母的节号。

### 拦截行补指纹：让「拦下之后发生了什么」有机会被算（2026-11-28）

- feat(audit): 〔开发期〕`auditDeny` 落 `tool` + `command` 两个字段
  - **病根**：拦截行原来只有 `evidence`（人写的理由）+ `turn`/`step`，
    **拦的是哪个工具、哪条命令一概不留**。实测 `.focus-guard/AUDIT.log` 2104 行 / 48 条拦截，
    全部无指纹——于是「拦截之后是重试、换路还是放弃」根本无从对账。
  - **口径**：与 `eligibility-gate` 已有的 `tool`/`command` 同名同义，不另起名字；
    命令取 `commandOf`，`Write`/`Read` 这类没有命令文本的工具记 `null`，不编造。
  - **不加判定**：只加字段，不改任何拦截条件、不新增闸门。
- feat(tools): 〔开发期〕`log-audit` 新增「拦截闭环」一节
  - 能算的只有**成本下界**：同一 (会话, 工具, 命令) 被拒 ≥2 次 = 原样重试 = 纯成本
    （成功重试不会留下第二条 `deny`，所以重复 `deny` 一定是白拦）。
  - 同时报「闭环行（申请/批准/申诉）」条数——当前 **0 条**：`fg_apply` / `fg_appeal` /
    `approvals/` 通道都建好了，一次没人走过。**收益侧无数据不是算不出，是没人记录。**
  - 实测当前日志：拦截/记档 70 行占 3.3%，其余 96.7% 是自查/自报/自记录。
- refactor(adapters): 〔开发期〕`eligibility-gate` 抽 `grantAndAudit`——还债 1 条
  - 「人工批准」与「PTC 静默秒批」两处 `grants.grant` + `auditEligibility` 逐字同形（8 行），
    只有 `action`/`evidence`/`reason` 不同。
  - 抄两份的代价不是多 8 行，是**改字段时容易只改一边**——而这两条路径写的是同一张授权表的同一件事，
    口径分叉后审计就对不上账了。重复块 9→7。
- feat(tools): 〔开发期〕`log-audit` 补「回溯口径」——历史行也算得出重复拦截
  - 字段指纹只对 2026-11-28 之后的行有效，历史 48 条拦截仍是一条也算不出。
  - 改用 `trigger + evidence 前 80 字` 当文本指纹：两行逐字相同就是同一件事，不会误拆。
    代价是「同理由不同命令」会并组，所以只报下界，不报精确值。
  - 首跑结果：14 组重复、多拦 **38 次**；其中 3 组 16 次是 `platform-deny`
    （bash 里敲 `Select-Object` 9 次、PowerShell 会话用 `&&` 8 次）——**拦了本来也会失败**。
  - 这 16 次说明「拦」没有学习效果：同一条命令能被拦 9 次。后续应改成「教一次」。

### 留痕虚高：76% 的日志在记同一件事（2026-11-28）

- fix(audit): 〔影响面：3.5.3〕`reset-fired` / `residue-check` 从「每 step 记」改「每回合记」
  - **病根**：`agent/pre-step` 每个 step 都触发，两处却都无条件落账。
    实测 `session-c00d686c`：**63 个真实回合记出 831 行 `reset-fired`**（avg 13、max 56）、
    `residue-check` 776 行（avg 13.4）。`step=1` 的那 63 行才是真回合。
  - **后果不只是日志长**：`reset-fired` 被当「重置发生了多少次」读，
    853 这个数虚高 13 倍；两项合计 1629 行 = 整份日志的 **77%**。
  - **改法**：`pre-step` 提前算 `isTurnStart`（`turn !== lastTurn`，无 `turn` 时看 prompt 非空），
    两处留痕都挂这个条件。**不动 `saveResetState` 的 `isNewTurn`**——
    那里同时控制 `fused`/`effectiveCalls`/`invCalls` 归零，改它等于改执法行为。
  - **回算**（同一份历史数据）：两项 1629 → 143 行，整份日志 2104 → **618 行（−70.6%）**。

### 执行体约束前置：从「只拦」改成「先说」（2026-11-28）

- feat(adapters): 〔开发期〕系统提示新增 `focus-guard-env` 段——执行体约束前置
  - **病根**：`platform-deny` 拦得对，但**只拦不前置**。实测 19 天日志：bash 里敲
    `Select-Object` 被拦 11 次（跨 8 个回合、跨 2 天），pwsh 里用 `&&` 被拦 8 次（跨 6 个回合）——
    不是同回合试错，是**跨回合遗忘**：拦下只改当次调用，改不了下一回合的默认写法。
  - **判据**：`execNotice()` 按 `probeShells()` 的真实结果生成，说的是「闸门会怎么判」，
    不是「你这个会话是什么」——`shellIdForTool` 早已确立执行体按工具判，同会话两种可并存。
  - **成本**：仅 win32 注入 142 字（合计 379 = 222 + 15 + 142）；非 Windows 是空串，零字节。
    不并进 `SESSION_RULES`：那段对所有平台都成立，且被逐字镜像锁着 222 字基准。
  - **钉住**：`tests/lifecycle.test.mjs` 两例——Windows 上必须点名 cmdlet、两次装配逐字一致；
    非 Windows 必须**不出现**该段。前缀稳定靠「常量段在前、会消失的段垫尾」保。
- docs: `BENCH.md` 补 379、`RULES.md` 增「第四部分之一」镜像、`ARCH-MAP` L3-L5 行记前置
  - **顺带更正一个结论**：此前说「元工作占比 42% 失控」，其中 1486 条是重复记账的假象；
    真实自检占比是 **143/618 = 23%**。剩下的才是要谈的。
  - **为什么 `residue-check` 也该是回合级**：43条 原文是「上一回合残留，本回合核验清理」。
    776 行里 `fused`/`forcedInvestigate`/`stopBlocked` **一条都没有**——从没记下过执法状态的清理。

### 回合级状态被按步重置：执法骨架逐条失效（2026-11-28）

- fix(adapters): 〔影响面：3.5.3〕`pre-step` 的 11 个回合级字段改为**跨 step 存活**，换回合才清
  - **病根**：`agent/pre-step` 每个 step 都触发，`saveResetState` 把语义为「本回合 / 本任务」的
    字段一并按步清空。2026-10-27 只修了 `fused`（熔断只活一步），当时注释写着「其余字段保持
    每步重置的现状不动」——那是在不知道代价时的最小改动，代价是**执法骨架逐条关掉**：
    | 字段 | 按步重置的后果 | 日志实证（2107 行） |
    |---|---|---|
    | `readSet` | `Read` 记的账下一步就没了 | 24 条 `deny` **全部**是「未取证」 |
    | `editedFiles` | 改动面统计只剩最后一步 | `blast-radius` 阈值 6 从未触发（0 条） |
    | `kpiScolded` | 同一回合反复扣分 | turn 100 的 step 3 与 step 12 各 `-5`，全日志 78 次 |
    | `delegated` | 「已委派过」每步丢失 | 上一条的放大器：委派完下一步又判未委派 |
    | `violations` | `penalize` 三级递进每步归零 | ≥2 强制调查 / ≥3 熔断 / ≥5 察看**永不成立** |
    | `turnCount` | 「本回合调用次数」恒 0 | `stopPolicy` 的「≥N 步」与 stopGuard「≥5 步」永不成立 |
    | `probation` / `forcedInvestigate` / `stopBlocked` / `randomFusePending` | 状态活不过一步 | 反规避抽查B 的检查点下一步即作废 |
  - **改法**：11 项统一改 `isNewTurn ? 默认值 : 原值`；`lastSig`/`lastInput` 仍按步重置——
    「无效调用」判定依赖单步比较，跨步共享会放大停滞误判。
  - **同源问题一并收**：`detectDirectives` 改为只在换回合时识别。同一回合内 `messages` 不变，
    每步重判不只是多记——`budget-extend` 实测会把同一句「追加额度」加 3 次 `REFILL`。
    实测 `goal-preauth` 6 行同属 1 个回合、`budget-extend` 7 行只分 3 组。
  - **对「过度保护」的补充**：此前结论是「闸门偏严」。这 24 条 deny 说明另一面——
    **闸门把该放行的也拦了，因为账没记住**。同一份日志里「拦得对」与「拦错」是混在一起的，
    不先把回合级状态修对，任何关于严松的判断都建立在错误的分母上。
  - **钉住**：`tests/turn-scoped-state.test.mjs` 6 例（11 字段同回合存活、换回合清空、
    `readSet` 跨步、`budget-extend` 只加一次、`goal-preauth` 只记一行、特赦不被覆写）；
    在旧实现上跑 **4 红 2 绿**，新实现 6 绿——证明这组断言真的锁住了行为。

### 记忆：不把系统的心跳当成本事（2026-11-28）

- fix(tools): 〔影响面：3.5.3〕`memory-distill` 只沉淀 `tool`，不再沉淀 `action`
  - **病根**：审计的 `action` **全部由 FG 自己写**——回合重置、残留核验、KPI 结算、拦截、心跳。
    把它们沉淀成「方法」，等于让系统把自己的心跳当成本事。
  - **实证**：`self-improvement/memory/methods.md` 10 行里 8 行是这种条目，
    头一条是「反复做 residue-check **7356 次**」。而这 7356 是每 step 重复记账的假象
    （同批已改回合级，真实回合约 63）。**假日志喂假记忆，记忆再指导判断**——
    这是「留痕虚高」的二级污染。
  - **为什么不写排除名单**：action 名随版本增删，名单一定会漂；「action 由 FG 自己写」
    是结构性事实，不随版本变。
  - **清理**：该 8 条已从 `methods.md` 删除（私有面，不进版本库），保留两条人手写的真方法。
  - **钉住**：`tests/memory-distill.test.mjs` 3 例（action 再多也不沉淀 / tool 仍沉淀 /
    次数与跨天判据不被放宽）；旧实现 **2 红 1 绿**，新实现 3 绿。

### 执行体判据按版本拆：pwsh7 的 `&&` 不再被拦（2026-11-28）

- fix(core): 〔影响面：3.5.3〕`shellIdForTool` 把 `pwsh`/`pwsh7` 与 `powershell`（5.1）分开返回
  - **病根**：两者压成同一个 id，丢掉了版本。而 `&&` 是 PowerShell **7** 才有的管线链运算符，
    5.1 会报 "The token '&&' is not a valid statement separator"——闸门一律禁，等于拿 5.1 的
    限制套到 7 上，教模型写更啰嗦的命令。
  - **实测**：本机 `pwsh` = 7.7.0-preview.5（PSEdition Core），DSH 的 PowerShell 工具也是它，
    `$true && "x"` 正常；而 `powershell.exe` = 5.1.26100。日志里 8 次 `&&` 被拦有一部分是合法写法。
  - **判据**：工具名指向 7 **且**本机真的探测到 `pwsh7` 才放行——两个条件同时成立。
    只满足工具名就放行会误伤「工具名叫 pwsh、实际调 5.1」的宿主，宁可多拦一次。
  - 其余 PowerShell 规则对 7 照旧：`| head` 在 7 里同样不存在。
  - **成本**：注入 142 → **154** 字，Windows 合计 379 → **391**；`BENCH.md` 与 `RULES.md`
    的逐字镜像同步。多出的 12 字换的是「别把合法的 `&&` 判成错」。
  - **钉住**：`tests/shell-and-retry.test.mjs` 增 1 例四条断言（pwsh7 放行 / 未探测到 pwsh7 拦 /
    5.1 拦 / 7 仍禁 `| head`）；原「pwsh → powershell」的断言按其真实意图改成「pwsh → pwsh7」。

- fix(adapters): 〔影响面：3.5.3〕原生 `Read` 同时记进内存读账，键统一走 `evidenceKeyOf`
  - **病根**：内存读账只有 `rememberReads`（guard 路径）一个写者，而原生路径的
    `postProgress.trackReadSet` **只写状态文件**，key 还各算一套。
  - **触发条件的更正**：不是「状态文件丢失」——那种情况层 3 直接 fail-open 放行
    （`evidence.mjs:205`），比误拦更宽松。真正会误拦的是「文件在、但 `readSet` 里没有这条」，
    而回合重置把 `readSet` 清空时正好如此（同日另一条已修）。
  - **改法**：`evidence.mjs` 导出 `noteNativeRead(exec, p)`，只记内存、不落盘；键与查证侧同口径。
  - **钉住**：`tests/native-read-twin.test.mjs` 2 例（清空磁盘 readSet 后仍放行 / 没读过照拦）；
    旧实现 **1 红**。首版用例是删掉状态文件，旧实现同样绿——因为 fail-open 掩盖了差异，
    这个错法本身也记在文件头注释里。

### 两处线性查找换成索引（2026-11-28）

> 起因：想确认仓里还有多少「逐条手写」的地方能换成数据表或索引。按四种尺子扫全仓（if 密度 /
> 跨文件重复块 / 大字面量表 / 嵌套循环内的线性查找），结论是**大部分代码本来就是表驱动或算法式的**
> （阶段拓扑是 Kahn 稳定排序、前缀跟踪是 LRU、风险判定是权重规则表、惯用法是规则表 + 棘轮），
> 真正手写的线性查找只有下面两处。两处输出逐字节不变，只把「扫一遍」换成「建一次索引」。

- perf(tools): 〔开发期〕`audit-chain --mermaid` 的节点与链首事件改为一次性索引
  - **病根**：`mermaid()` 在两个循环里各调一次 `recs.find(...)`（按 `seq` 取节点标签、按
    `chain` 取链首事件），复杂度 O(n²)。同文件的 `textTree()` 早就建了 `bySeq`，只有这条路径没建
    ——同一份数据、两种口径。
  - **实测**：2 万行 532ms → 6 万行 3042ms（行数 ×3、耗时 ×5.7）。`AUDIT.log` 体积轮转上限
    5MB ≈ 2 万条，正好落在曲线上翘的那段。
  - **改后**：6 万行 **3012 → 241ms**。真实日志（2109 行）、2 万行、6 万行、`--chain` 过滤
    四种输入的输出与旧实现 `cmp` **逐字节一致**。
  - **语义陷阱**：`find` 取**首条**，而 `new Map(recs.map(...))` 是**末条覆盖**。本仓真实日志
    出现过 17 组 `seq` 撞号（见 `core/audit-writer.mjs` 的 `nextSeq` 注释），换成后者会让那些行的
    标签静默换人。索引显式 `if (!has) set` 保留首条语义。

- perf(tools): 〔开发期〕`library-build` 的指纹配对与主题分组改为索引
  - **病根**：每块积木都 `index.rows.find(v => v.sha === fp)`、每行都 `groups.find(x => x.name === name)`
    ——块数 × 存量行数、行数 × 组数，两处都是 O(n²)。
  - **等价性**：`index.rows` 在本次构建中不变（新块进的是 `rows`），所以一次性建表与原逐块查找
    完全等价；同 sha 仍取首条。产物与旧实现 `diff -r` 只差 `built` 时间戳。

- 试过但**回退**：`brain.mjs` 的 13 连 `else if` 参数解析改表驱动
  - 表形式在 JS 里反而更长（每个开关一条 `["key", 取法]`），净增 6 行；而 `brain.mjs` 已 406 行，
    顶在 400 行上限。`smells` 的 `ratchet-rebound` 当场判红（9 > 记账 8），于是回退。
  - 记下来是因为它证明了一件事：**闸门拦的是净增量，不是「看起来更整齐」**。
    开关不常增删时，13 连 `else if` 的「加一个开关抄一行」并不构成债务。

- **钉住**：`tests/tool-index-by-map.test.mjs` 2 例——重复 `seq` 取首条（末条覆盖即红）、
  跨链虚线按链首事件连；同内容两块共用 `B001`（按内容配对，与源路径无关）、重跑「新建 0 / 保留 4」。
  这两条锁的是**换索引时最容易一起换掉的语义**，不是速度——性能没法用断言锁（尾延迟抖动会变成红门）。

### 文档不写「谁说的」：词表与范围都漏了（2026-11-28）

- docs(tools): 〔开发期〕`checkCitationStyle` 的词表与扫描范围同时补漏
  - **规矩是对的，闸门没跟上**：`docs-core.mjs` 里早写着「决策只写**规则 + 日期**，主语省略，
    原话归 HANDOFF」，反例正是一条带日期的批示引文。但闸门只拦三种搭配（批示 / 原话 / 报告），
    于是「谁提议」「谁建议」「谁要求」这类写法一路放行——本次在 CHANGELOG 与三份包内文档里
    各找出一处，闸门全绿。**枚举搭配本身就是在赌「下次换个说法」**。
  - **范围也只认根目录**：`packages/core/docs/` 下 60 多处一条没扫过，而 RULES / ARCH-MAP /
    THREAT-MODEL 这些权威文档全在那里——规则写在离闸门最远的地方。
  - **改法**：判据从「枚举搭配」改成「`人类` 后 6 字内接引述主张的动词/名词」；范围加
    `packages/core/docs/`（`archive` 与私有目录仍豁免，归档是历史证据，闸门管到它等于逼后人改历史）。
  - **误伤面（第一次扩表就踩了 4 处）**：`确认` / `拍板` / `裁定` 是权限动作而非引用
    （「待人类拍板」「需人类确认」是流程术语）；`批示` 在本仓 129 处绝大多数是**定义**
    （「人类新指令即批示」「人类指令=批示」）——只在它后面紧跟中文引号时才算引原话。
    取舍写明白：**宁可漏报也不误伤**。被误伤的人会去加白名单，加着加着闸门就空了；
    漏掉的靠人读到时顺手改，代价小得多。
  - **清理**：9 处引述改写成「规则 + 日期」或省略主语（CHANGELOG 2 / HOOK-ORDERING /
    MEMORY-4.5-PLAN 2 / THREAT-MODEL / WRITING-STYLE / AB-PROMPTS / `ratchet.mjs` 注释）。
    其中 AB-PROMPTS 那处不在新词表里（「确认」被排除），属主动统一。
  - **钉住**：`tests/citation-style.test.mjs` 4 例——引述必报 / 包内文档在范围内 / 四类术语不误伤 /
    归档豁免。旧闸门 **2 红 2 绿**，新闸门 4 绿。夹具用**非 git 临时目录**：
    `listMarkdownFiles` 优先枚举入库文件，用真仓库造夹具会被「未跟踪 = 不存在」骗过去。
### 临时资源：目录一直没被兜底清（2026-11-28）

> 起因：`%TEMP%` 里持续出现 FG 命名的残留。按「产生 / 覆盖 / 清理」三段清了一遍，
> 发现散乱是真问题，但更硬的是**清理判据根本不覆盖目录**。

- fix(core): 〔影响面：3.5.3〕`capScratchRoot` 把目录纳入清理；文件与目录分开计上限
  - **病根**：判据是「前缀匹配 **且** 以 `.log`/`.json` 结尾」，而 `mkdtempSync` 造的目录
    **没有后缀**；再叠加 `if (!st.isFile()) continue`，目录整类被跳过。原注释的免责理由写作
    「目录数量比文件少两个量级」——那是判断，从没实测过。
  - **实测**：测试里有 **158 个 `mkdtempSync` 创建点**，115 个测试文件里 **37 个不自清**。
    只跑 3 个不自清的（`lite-mode` / `prefix-stability` / `shell-and-retry`），`%TEMP%` 留下
    **8 个目录**，每个装着 `AUDIT.log` / `workspace.json`，而 `capScratchRoot` 返回 **0**。
    把同一批目录拨到 2 小时前再调，删 6 个、按 mtime 保留最新 2 个——判据补上后立即可用。
  - **改法**：拆成 `FG_SCRATCH_FILE_RE`（后缀白名单）与 `FG_SCRATCH_DIR_RE`（前缀 + 无点随机尾）
    两个命名空间；用 `lstatSync` 判类型（符号链接按自身处理，不跟随进目标目录）；目录以
    `rmSync(recursive: true)` 连带内容删。上限分开：文件 200 / 目录 50——混在一个 cap 里，
    文件多的时候会把目录的位置挤掉，两类泄漏都收敛不了。
  - **代价**：软上限。1 小时内写过的一律不淘汰（活测试可能正在写），所以「超限」不等于
    「立刻降到 cap」，要等它们老去。这条语义原本就有，测试里写明了。
  - **产生端**：新增 `tests/lib/tmp.mjs`——`tmpDir(tag)` / `tmpFile(tag, ext)`，命名统一
    `fg-t-`（比 `fg-` 独特，不会撞用户自建文件），进程 `exit` 时自删，被 kill 时由上面那条
    目录规则收尾。旧测试**不改**（兜底已能覆盖），新测试一律走它，命名不再自由发挥。

- **三段的现状**（清完之后的事实，不是计划）：
  | 段 | 谁做 | 现状 |
  |---|---|---|
  | 产生 | 测试自己 | 158 个 `mkdtempSync` 点，37 个测试不自清 → 由兜底覆盖 |
  | 覆盖 | `saveState` | 随机名中间文件 + rename，**原子且不覆盖**；测试的 `FG_AUDIT_FILE` 用固定名，有意覆盖以免堆积 |
  | 清理 | `cleanStaleTemp` | 调度点只有 `hooks/guard.mjs:106`——**那是 ZCode 通道，DSH 主通道没接**（见下一条） |

- **钉住**：`tests/stale-scratch-cap.test.mjs` 3 例——文件超限按 mtime 删最旧 / 目录超限删最旧
  且连带内容（含 1 小时内与命名豁免）/ `tests/lib/tmp.mjs` 造的名字必须被兜底正则认得。
  旧实现 **1 红 2 绿**，新实现 3 绿。测试 852 全绿。

### 临时资源改为统一调度（2026-11-28）

> 上一条修了「目录清不掉」，但没回答「谁在调这个清理器」。查下来答案是：**只有退役的
> ZCode 通道在调**——面向大众的 DSH 通道从来没执行过一次。补丁打了三次，一次都没在这条
> 路上跑过。所以这次不是补判据，是换调度形态。

- **病根有两层**
  - **形态**：`purgeStaleIn` / `purgeLegacyRoot` / `capScratchRoot` 三个函数各自遍历目录、
    各自写判据、各自 `catch {}`。同一批名字最多被 stat 三遍，而失败全被吞掉——
    「删不掉」与「没有可删」在外部完全同形，三次失效因此全靠人翻 `%TEMP%` 才发现。
  - **接线**：`cleanStaleTemp` 的唯一调用点是 `hooks/guard.mjs`（ZCode 通道，已封存退役）。
    `src/dsh/seams/session-start.mjs` 明确写着「去掉 … cleanStaleTemp 之外的 ZCode 注册表核验」，
    于是这条**主通道**自始没接清理。功能「开发完成」是真的，但只在一条没人走的路上生效。

- **改法**：`core/scratch.mjs` 取代 `staleCleanup.mjs`，形态换成
  **契约表 → 扫描 → 规划 → 执行 → 报告**：
  - `ZONES` 表是调度器的全部配置（区域 × 规则：`kind` / `ttlMs` / `cap` / `expireAll` /
    `onceMark` / `protectSelf`）。新增一类临时资源 = 加一行，不改调度逻辑。
  - `planRule(items, rule, now, protect)` 是**纯函数**，只决定删哪些，不碰文件系统。
  - `applyPlan` 是**唯一删除点**（`rmSync` 只在这里），所以「删了什么」永远等于「规划说删什么」。
  - 失败逐条进 `report.failures`，带 `zone/rule/phase/code/path`。

- **失败上报模型**（不再吞）：`session-start` 把 `scratchAlert(report)` 写进
  `state.scratchAlert`，`prompt-rules` 的下一步注入一次并清空。文案直接给可执行判据——
  `EPERM/EBUSY` 是被占用，反复出现同一路径则是判据与命名不符，**该改 ZONES 表而不是重试**。
  只报一次是有意的：同一条失败每步复述会变成背景噪声；而下次会话启动仍失败会重新写入，
  持续失败照样可见。干净时是空串，零注入成本（同 `focus-guard-patterns` 的取舍）。

- **命名成为契约**：`SCRATCH_TMP_PREFIX` 与两条正则由产生端直接引用，
  `tests/lib/tmp.mjs` 不再自己写一份 `fg-t-`。产生端与清理端共用一个常量，才有「我造的一定认得」。

- **单一调度点的闸门**：`tests/scratch-scheduler.test.mjs` 扫全 `src`，断言
  `rmSync(... recursive)` **只许出现在 `scratch.mjs`**。其余 `rmSync(force)` 都是就地清
  自己刚写的中间文件（原子写的 `.tmp`、审计轮转、备份保留数），路径是当场构造的，不是扫出来的。

- **一处自查纠正（两件）**
  - 原用例里「1 小时内不删」其实**没被锁住**——匹配数减去 cap 恰好等于可删的老项数，
    去掉年龄下界照样全绿（变异测试逼出来的）。补了「新项不占淘汰名额」用例
    （`cap=0`、1 老 3 新）之后，三处关键判据各自能红：年龄下界 / 自我保护 / 目录递归。
  - `scratch-file` / `scratch-dir` 原先只有 `cap`、没有 `ttlMs`，而审计文案写着「≤7天过期」——
    **上限被当成了清理机制**。目录上限 50 意味着「49 个残留」永远合法，实测一批测试产物
    在 `%TEMP%` 里躺了一周多没人动。补上 TTL 后同一路径 8 天前的残留当场清掉（实测
    `planned=4 removed=4`，1 小时内新目录保留）。判据固化在契约层：**常驻规则必须带 TTL**，
    cap 只是失控时的兜底——新增规则漏写 TTL 会直接红。

- **没动的**：`hooks/guard.mjs` 是已封存副本（v3.0.4，版本独立、不随主版本更新），
  按既有约定整份等统一重构，本次只退不改。它的 `cleanStaleTemp(sid)` 调用签名未变，
  继续工作，只是不上报失败——退役通道的取舍，记在这里而不是留个 TODO。

- **钉住**：`tests/scratch-scheduler.test.mjs` 11 例（TTL 不看上限 / 超限删最旧且软上限 /
  新项不占名额 / 自我保护豁免 / 目录连带内容删且类型不符跳过 / 失败进 failures 并生成告警 /
  干净时零注入 / 单一调度点 / 每条常驻规则必须有 TTL / 告警只注入一次 / 命名契约）。
  三处判据变异各自 1 红；「清空告警」那行去掉后注入用例也红（接线断了不会静默）。
  测试 **860** 全绿。

### 索引这一层：一张登记表 + 一条落后闸（2026-11-29）

- feat(tools): `index:stale` 进 `gate:fast`
  - **病根**：仓里四份索引（`knowledge.json` / `brain-index.json` / 积木 `INDEX.md` /
    `docs/INDEX.md`）各自会落后；没有任何一条闸问过「索引落后于源了吗」。
    `knowledge --check` 只答「索引和源**一致**吗」，前提是人先想起来跑它——
    而人想不起来。实测代价：`knowledge.json` 停在 10-31 整整 29 天，期间 src 实际 9 份
    却记 8 份、README 1087 字却记 791 字，无人发现。
  - **判据用文件 mtime，不用索引内部的 `generated` 字段**：四份格式不同，
    字段名有 `generated`、有 `updatedAt`、有压根没有——mtime 是它们唯一的共性。
  - **三种不测**：产物未生成（新克隆的私有面）、源全不存在、`sources: null` 的手写件
    （`docs/INDEX.md` 由 D2 判据守）。逼一条从没生成过的索引「落后」，
    只会教人学会忽略红——和永远绿的闸是同一种病。
  - **首跑抓到两条，一真一假**：`brain-index.json` 落后 1 天（AUDIT.log 里有 6 条 11-29
    的记录没进脑）——真的，重建即清。积木 `INDEX.md` 判落后 41 分钟——**假红**，
    同目录的 `book*.html` 比它新。后者改成本目录只认 `B###-*.md`，并写成测试。
  - **目录不看自身 mtime**：只取递归文件。归档 `library/index.json` 那天，
    删文件会改目录 mtime，差点让 `knowledge` 也判落后。

- feat(tools): `lib/index-registry.mjs` —— 全仓唯一手写的「有哪些索引」清单
  - **为什么不合并成一个索引文件**：四份的差别不在格式，在**更新方式**
    （全量重算 / 增量游标 / 渲染 / 手写）。塞进一个文件等于让三个写者抢一个 inode：
    `npm run knowledge` 全量重写时会把 `brain` 的游标一起冲掉。能统一的是外层，
    不是存储——所以落成「一张表 + 一条闸」，而不是「一个 JSON」。
  - 表自身也有契约，`tests/index-stale.test.mjs` 锁死：id/path 不许重复、
    `producedBy` 指向的文件必须存在、`rebuild`/`gate` 点名的 npm 脚本必须注册过、
    标了 `hand` 就必须另有闸（否则它成了没人管的东西）。
  - 「什么算一块积木」收成一条 `BLOCK_RE`（`lib/parse-block.mjs`），
    `knowledge` 的源过滤与落后检查共用——此前是两份正则副本，改命名规则必漏一处。

- refactor(tools): 积木的第二套索引退场
  - 积木索引工具收窄成 `lib/parse-block.mjs`：它原先还负责落一份 `index.json`，那半已撤。
    那份产物是 `knowledge.json` 的严格子集，**29 天无人读取**。
    产物按归档区命名规范移入 `.ai/archive/`，不删——「两套索引并存」那段的证据得留着。
  - `library:index` 脚本随之删除。索引从五份降到四份。

### 审计 action：87 个名字，第一次有名册（2026-11-29）

- feat(core): `src/core/auditActions.mjs` —— 审计事件词汇表
  - **为什么需要**：`AUDIT.log` 是 FG 唯一的对外事实层（面板读它、KPI 算它、复盘靠它），
    而 action 一直是自由字符串。实测 `audit()` / `penalize()` 里的字面量 **87 种**，
    真实日志只出现 **36 种**；没人能回答「到底有哪些」「新写的名字登记过没有」。
    做面板时更无从写「哪些不该进图表」——白名单只能靠 grep 日志反推。
  - **写入口其实有五个**，此前各写各的：母版 `audit()`、DSH 侧 `buildAuditRow()`、
    `auditEligibility()`、`grantAndAudit()`，以及 `.githooks/pre-push` —— 最后这个是
    **用 printf 手搓整行 JSON**，连 row 构造器都不走，因此它是日志里唯一缺 `seq` / `chain` / `ref`
    的一批（53 行，全是 `ci-pre-push`）。表只统一「叫什么」，不统一「怎么写」；
    写入口收敛是另一件事，没混进这一批。
  - **分组不是技术分类，是面板栏位**：`heartbeat` 节律 / `verdict` 判定 / `ledger` 账目 /
    `approval` 授权 / `lifecycle` 生命周期 / `probe` 自检 / `ci` 仓库外。
    心跳组单列的理由是**它没有分母**：`reset-fired` 853 + `residue-check` 776 = 日志的 **77%**，
    画成柱状图就是全场最高的一根，而它只说明「跑了 853 个回合」。其余各 action 均不足 100 行，都有可比性。
  - **`level` 有两个语义，此前没有任何地方记载**：想按前缀判（`violation-` / `deny-L`）不成立，
    因为 `deny` 的 level 实测是 **2 或 3**，不是违规累计级而是**判定层级**。
    同一个字段、同样 1–6 的值域、靠 action 区分：① `penalize()` 写的违规累计级（2 取证 / 3 熔断 / 5 降权）；
    ② DSH 侧 `eligibility-gate` 写的闸层号。要彻底解决得拆字段，那会改审计协议，属另一批；
    这一批把「哪些 action 会带 level」写成明表 `LEVELED_ACTIONS`（15 项），新增就红。
  - **双向对账**（`tests/audit-actions.test.mjs`）：代码里每个字面量都必须登记，表里每个名字都必须有出处；
    另加组名白名单、心跳组由组推导不许手写第二份、退役名单不与现行重叠、动态转发点数量（10 处）不许意外增长、
    真实日志里的 action 要么现行要么已退役。改名验证过：把一处 `backup-skip-link` 改成 `backup-skip-typo`，
    两道断言同时红（「没进词汇表」+「表里有、代码里没有」），还原后 9/9。
  - **退役名单**是这套设计的另一半：`start-fired` / `subagent-start` / `compaction-watch-ready` 已不再写，
    但历史日志里还有旧行。日志是只追加的证据，不能因为代码改名就去改历史——所以退役名单独一张表，
    每条写明被谁取代。

### 画像阈值：写了两个月的死参数（2026-11-29）

- fix(core): 〔影响面：3.5.3〕`stalledFuse.threshold` / `budgetGate.ceiling` 接上读取点
  - **病根**：这两个字段自 3.0.8 写进 `src/profiles/*.mjs`，但全仓**没有任何读取点**——
    运行时恒用 `constants.mjs` 的 `STALL_FUSE=5` / `BUDGET_CAP=200`。
    台账里讨论了几个月的「flash 阈值 3 / pro 4 / 上限 200 / 300」全是纸面数字；
    改画像不产生任何行为变化，**也没有测试会变红**，于是分叉静默存在了两个月。
    `gpt-astra` 的 `stalledFuse.enabled:false` 同样从未生效。
  - **改法**：新增 `governanceLimitsOf(profile, fallback)`（母版唯一解析点）——
    画像取值、常量降为兜底、越界夹取（stall 2–10 / ceiling 20–`BUDGET_CAP`）、并把来源写进审计证据
    （「画像 deepseek-flash」/「常量兜底」/「声明额度 200 覆盖画像 100」）。
    封存版 `hooks/guard.mjs` 按 第九节 不动，该路径仍走常量——`pro` 画像的阈值 6 只在 DSH 生效，
    ZCode 侧仍是 5。这是本版唯一一处两壳行为分叉：不崩、不让测试变红，只是同一个配置项给出两个答案。
  - **语义定清**：`ceiling` 约束的是**自动续杯**能长到多高，不是显式额度的上限。
    熔断线取 `max(ceiling, taskBudget)`——批了 200 就不能因为画像写着 100 在第 100 次熔断，
    那是拿模型画像覆盖显式授权。
  - **一处措辞修正**：`taskBudget` 的来源无法在算法上分辨（`pre-step` 关键词档位与 `stop` 的
    【任务规模】声明都会抬高它，后者读的是模型自己的收尾文本）。所以审计写「声明额度」，
    不写「人类批示」——后者是一句无法证伪的话。该通道可被模型单方面抬额度的风险记在
    `PROFILE-TUNING.md` T13，本轮不改协议。
  - **值**：flash / default / glm / astra 停滞 5、上限 100；pro 6 / 150。取 5 与常量对齐，
    使接线本身不改变 flash 行为（只把「值从哪来」从常量换成画像）；100 来自实测单回合最高 61 次。
  - **顺带**：`modelIdOf` 补会话头路径（`agent.session.header.config.model`）——
    真实载荷的模型挂在 `request/header` 的 `data.header.config` 上，缺这条时解析器读得到值、值永远 null，
    接线等于接了一半；成本台账改走同一出口，不再恒记 `unknown`。
  - **实测**：`npm test` 885/885（新增 10 条），`gate:fast` 全绿（结构异味 8/8，未借机提升上限）。
    解析函数初版用 `Number(raw)`，而 `profile && profile.stalledFuse` 在 profile 为 null 时返回 `null`、
    `Number(null) === 0` → 「没这个字段」被夹成下限 2、兜底失效；现只认 number 与非空数字字符串，
    并由「缺字段」那条用例钉住。

- refactor(core): 〔开发期〕`emotionFilter` 下架封存（照 `decisions` 下架先例，2026-11-29）
  - **为什么下架的不是"实现"**：这个字段两处都够不着——治理层写不出判据（"情绪"不是一次工具调用的
    属性，资格审核链上只有风险 / 证据 / 授权三类信号），人格层未立项（`VERSION-PLAN 4.5.2 节` 档 3 归
    `src/persona/`，前置「第六节 待裁决 D」尚未定案）。它与 `reasoningWatch` 不同：后者有判据（单步 >90s）
    缺引擎，补代码即可；前者缺的是定义，补一个 `enabled` 不解决任何问题。
  - **下架动作**：从 `UNIMPLEMENTED_SWITCHES` 移除，**不再进 trace 的 `skipped`**——
    原先每次资格审核都写一条"这个维度没实现"，等于报告一个根本不成立的维度，申报本身成了噪音。
    字段仍留在五个画像（`profile.test` 要求七维齐全），注释与分区标为「已下架封存」。
  - **恢复条件三条（缺一不可）**：① 判据存在（能写出「给定一次工具调用 → true/false」且误伤率可测）；
    ② 归属确定（落 persona 层或输出侧，**不回资格审核链**——人格要连续、闸要恒定，方向相反）；
    ③ 有读者与留痕（审计能看出它起过作用）。声明与条件写在 `profileLoader.RETIRED_SWITCHES`，
    测试锁住"不得悄悄重新登记为未实现"。
  - **实测**：`npm test` 886/886（画像用例 13 → 14），`gate:fast` 全绿（结构异味 8/8）。

- docs(plan): 〔开发期〕`reasoningWatch` 引擎恢复排期到 **3.6.8**（`VERSION-PLAN 1.11 节`，2026-11-29）
  - **为什么恢复**：`emotionFilter` 下架后它成了「未实现」名单里唯一一项，而两者性质不同——
    它有判据、缺执行体，属于补代码就能做的那类；挂在那里不排期，等于把可做的活记成欠账。
  - **排期前先纠了判据**：画像里的 90s 是按「原始步长」定的。5 个最大 DSH 会话 / 7,121 步实测，
    62 步超 90s 的**全是长命令**（`npm test` / playwright），扣掉工具执行后模型侧 max 仅 **58.7s**、
    0 步越线。照原口径接引擎只会 100% 误报；按模型侧接，90 / 120 / 180 又全部高于实测最大值、
    一次都不触发（与 `budgetGate` 原值 200 同型）。故判据改为「本次 `pre` − 上次 `post`，跨轮首步不计」。
  - **阈值未动**：草案 45 / 60 标「待批」——排期只排事，改值仍按 `PROFILE-TUNING.md` 走人工批准。
  - **面板排期顺延**：`1.11 节` → `1.12 节`，`ARCH-MAP` 版本路线行同步（两处必须一致）。

- docs(notation): 〔开发期〕文档里的 `§` 换成「编号 + 节」（2026-11-29）
  - **为什么**：`§` 是英文 section sign，中文读者多数不认识；而排期、台账、法典每天都在引用它，
    读的人得先猜符号再读内容，纯属多余的门槛。
  - **改法**：节号引用一律写成「编号 + 节」（`§1.11` → `1.11 节`）；`§九` → `第九节`；`§二·补` → `第二节·补`；
    `§7-17` → `第 7–17 节`；命名节 `§核心机制` → `「核心机制」节`。在用文档 **23 份**全改；
    **归档交接单与会话导出不改**——那两份是证据，改写等于篡改原文。
  - **闸必须同批改**：`docs-refs.mjs` 原本只认 `§`，只换写法不换闸，等于换写法当天把交叉引用校验关掉一半
    （与 3.5.4 修的那个「判据静默失效」同型）。现改为 **两种写法都认**，`plan-count` 的锚也从 `§`
    改到节号本身，`1.7 节 … 42 条` 仍能对数。
  - **两条测试**：新写法能判（`1.7 节` / `第八节` / 旧的 `§1.11`）；`P0 节` 这种**节名**不许读成
    「第 0 节」——这条是迁移时实测踩到的假红，写进测试防回归。
  - **实测**：`npm test` 889/889（+2），`docs:refs` 30 份 0 问题，`docs:lint` 39 份 0 问题。

### 文档体例：三百张表里没有一格是短的（2026-11-29）

- feat(docs): 〔开发期〕表格单元格与加粗跨度进 `docs:lint`，阈值写进 `WRITING-STYLE.md` 第六节
  - **起因**：`ARCH-MAP` 状态总表有一格 499 字、缺口清单有一格 900 字——四列的表里装整段论证，
    横向扫不动，纵向又排不成段。
  - **实测**：6,020 个单元格里 68 个 >150 字；4,351 处加粗占正文 **6.9%** 的字数（印刷惯例 1%–2%）。
  - **判据**：`table-cell-long` / `bold-span-long`，量长度时不数 URL；代码块内不算（那是字面内容）。
  - **棘轮**：建判据当天加粗清到 0（34 处整句去粗）、单元格清到 25 处，之后只许降不许升。
- feat(docs): 〔开发期〕`ARCH-MAP` 的状态总表与缺口清单改条目块，不再用四列表装段落
  - **为什么**：第四列（代码锚点 / 缺口）承担八成信息，一格最长 499 字，那张表只剩表头还是表。
  - **改法**：状态总表按图块分九组、41 条一行一条（`条目 — 状态 · 落点`），判据与沿革进带标签子项；
    缺口清单 13 条改「缺口 / 影响 / 做法 / 状态」四字段块。
  - **实测**：表内最长单元格 499 → 110 字；正文一行未删，只重新分栏。
- feat(docs): 〔开发期〕`PROFILE-TUNING` 的「建议条目」改区块：6 列 14 行 → 每条五个字段
  - **为什么**：单格最长 300 字，且 T13 / T14 之间被一个空行断开，那张表在渲染时本就分成两半。
  - **实测**：`npm test` 894/894（+5 体例判据用例），`docs:lint` 39 份只剩 25 条存量豁免。

### 模块归位与卷宗拆分（2026-11-30）

- refactor(dsh): 〔开发期〕`value-gate` 归入 `guard/`、`runtime` 移出 `guard/`
  - **病根**：两个文件各自站在错的一侧。`value-gate.mjs` 是**段内判据**（被 `guard/authz.mjs` 调用，
    零 import 纯函数），却与 `preGuard` / `stopGuard` / `repeatGuard` 同居 `src/dsh/` 根——那三个是
    **入口守卫**：各自在 `index.js` 注册监听器，活在流水线段之外，不是同类。
    `guard/runtime.mjs` 正相反：它导出 `systemPromptListener` / `postExecuteListener` 两条缝，
    判定链上没有「版本 / 成本」这一段，却住在闸目录里。
  - **代价不只在目录**：`pipeline.mjs` 的头注释原把 `runtime` 列进「各层实现」——目录放错，注释跟着写错，
    读代码的人会以为判定链有十一层。这条比文件放错本身更难查，因为注释不会红。
  - **改法**：`value-gate.mjs` → `guard/`；`guard/runtime.mjs` → `seams/`；`pipeline.mjs` 头注释明写
    `runtime` 不在此列；`modules-list` 的 `guards` 组说明改为「入口守卫：自注册监听器、活在段之外」。
  - **实测**：`npm test` 894/894；`gate:fast` 用 `docs:drift` 抓出漏改的 `docs/ARCHITECTURE.md:174`，
    说明路径漂移确实有闸在盯——只是闸只管「文件在不在」，管不了「文件该不该在这」。
- refactor(dsh): 〔开发期〕审计拆出成本台账：留痕是横切，计费是单点
  - **病根**：`audit.mjs` 271 行同时写 `AUDIT.log`（拦截留痕）与卷宗【五】（成本台账）。
    留痕被 **16 处**调用（9 段 + 流水线 + 三道入口守卫 + 两处 seam），成本只有 **1 处**
    （`tools/post-execute`）。共处一文件，让 14 个只写留痕的调用方间接背上 `peak-cost` 与 `core/state`——
    **审计出口因此反向依赖状态**，改状态的人可能被动改到审计。
  - **改法**：拆出 `cost-ledger.mjs`（174 行），`audit.mjs` 收到 117 行，只依赖 `sessionScope`、
    `guard/tooling`、`core/audit-writer` 三者；`appendCostRow` 签名与落点口径一字未改。
  - **既有的信号**：测试文件本来就叫 `cost-ledger-status.test.mjs`——名字早已预期这是个独立模块，
    只有实现还挤在 `audit.mjs` 里。
  - **实测**：`npm test` 894/894，`cost-ledger-status` 4 条改指新模块后仍全过。
- chore(profiles): 〔开发期〕删 `apiCompat` / `toolCallFormat` / `supportsParallelTools` 三个字段
  - 5 份画像里被写、**全仓零读取**，注释只有一句 `TODO(实测)`。
  - 与 `emotionFilter` 不同：那一个「已下架封存」写明了恢复条件三条，这三个从落地起就没进过任何判据。
  - **实测**：删后 `npm test` 894/894——没有任何断言依赖它们存在，这本身就是「死字段」的证据。
- docs(plan): 〔开发期〕`VERSION-PLAN` 集中度表删 `staleCleanup.mjs` 残留行（该文件 2026-11-28 已由 `scratch.mjs` 取代）。

### 闸门报点：先有真行号，才谈得上定位（2026-11-30）

- feat(tools): 新增 `tools/lib/where.mjs`——把「文件 + 行号 + 那一行原文」收成一处
  - **病根**：全仓 20 处 finding 把 `line: 1` 写死。那不是位置，是"文件第一行"：
    `modules-path-missing` 报清单有问题，一条命令跳到 350 行的清单开头，还得自己找那个 id。
    **"看起来有定位"比"没有定位"更费时**——久了人就学会不看报点，闸门只剩一个 exit code。
  - **三条纪律**：找不到真行号返回 0、**不拿 1 顶替**；渲染时 `line<=0` 只给文件名，不输出 `:0`；
    行号一律 1-based。`line: 0` 只有一个含义——**病灶是整份文件**（超长、格式坏了、还没建）。
  - **为什么单独一份**：`escapeRe` 那串 `replace(/[.*+?^${}()|[\]\\]/g, '\\$&')` 已经出现第二遍，
    抄第二遍时最常漏 `]` 或 `\\`，而漏了不报错，只是偶尔定位失灵。
- fix(tools): 〔开发期〕`modules-*` 五处 finding 改真行号——id 重复报**后来那条**，路径重叠报**后登记那条**
  - 未归属文件指回 `MODULES` 数组声明行：那种情况下"清单里少一条"，指回开头是对的。
  - `checkModuleDoc` 的指纹漂移指 `<!-- modules-key`，不再指文件第 1 行。
- fix(tools): 〔开发期〕`version-face-stale` 的 `file` 原为 `README.md badge` 这种自造串——既不是路径也不是行号
  - 跳不过去、也读不出原文；现改为真路径 + 徽章/状态头所在行，脸面（badge / 状态头）移进 detail。
  - 同批：`version-inconsistent` 指到清单里 `"version": "x"` 那一行；`stale-ack` 指到状态头那一行
    （要改的日期就写在那儿）；`status-table-stale` 指指纹块；`smells` 的 `file-length` 改 0（整份文件）。
- feat(tools): `docs:lint` / `lint` / `smells` / `modules:audit` 新增 `--where`，`--brief` 超限时就地点名
  - `--where` 在报点下追加一行出错处原文（同 traceback：`file:line` + 那一行）。
  - `--brief` 绿灯仍只报数字（没人看），**红灯就地列 offenders**（`0` 上限时最多 8 条）——
    CI 上看到"超限 1 条"却不知是哪一行，等于又跑一趟，而那时人已经离开了。
- fix(tools): 〔开发期〕红灯报**实际超出条数**，不再报额度本身
  - `docs:lint` / `smells` 的 brief 行原为 `❌ 超上限 ${BUDGET}`：`BUDGET=0` 时输出「超上限 0」，
    读起来是"超了 0 条"，与前面的 ❌ 自相矛盾。现在输出「超限 N 条 / 上限 M」。
  - 判据：**报点的数字必须与红绿同源**。数字对不上，人连红绿都不信了——与上一节"假行号"是同一个病。
- fix(tools): 〔开发期〕`gate:fast` 增加 `modules:check-doc`——台账落后此前没有任何闸门会红
  - `MODULES.md` 由 `pre-commit` 重生成，却无人校验它与清单一致；`docs:lint` 只管 `STATUS.md`。
    同一件事（改了清单没重生成）一半在闸里、一半不在。
  - 两者是**链式**的：`MODULES.md` 一重生成，`STATUS.md` 的日期列立刻落后。只补一个等于把红灯推给下一次。
- refactor(tools): 四个闸门入口的样板收进 `tools/lib/cli.mjs`（`argv` / `has` / `positionals` / `repoRoot`）
  - `--where` 此前在四个入口各写一套解析，任一处漏改就静默失效；失效的样子是"照常报点、只是没有原文"，
    从输出上看不出来。仓库根也有两种写法（`resolve(HERE, '../../..')` 与 `fileURLToPath(new URL(...))`）。
  - 顺带还掉 `smells` 自己抓到的重复块：lint ↔ smells 的 8 行样板同形。源重复 4 条 → 2 条
    （余下两条是两份画像文件的字段尾巴，属同形数据，不拆）。
- **实测**：`npm test` 905/905（+2 共用入口与 `--where` 接线用例）；`docs-core.mjs` 因本次新增一度涨到 413 行触发
  `file-length`（棘轮 8 条已顶格、涨一条即红），压回 398 行后才过。

### 测试夹具：沙箱收成一个入口（2026-11-30）

- feat(test): 新增 `tests/lib/harness.mjs`——`sandbox(tag)` 一次设好 TEMP/TMP / `FG_STATE_DIR` / `FG_AUDIT_FILE`
  - 现状：113 个测试文件里 54 个手写审计重定向、61 个手写临时目录，三件事（重定向 / 状态目录 / 退出清理）
    各抄一段，**漏一个就把真实 `.focus-guard/AUDIT.log` 写脏**——2026-10-09 污染 2630 行，10-18 又刷 10 条。
  - 与 `lib/tmp.mjs` 分工：它管“目录怎么造怎么删”，这个管“env 怎么指”。`sandbox()` 只改 env，
    不 import src，必须在动态 `import` 之前调用；顺序错了失效的样子是"测试全绿、审计被写脏"。
- refactor(test): 〔开发期〕首批接入 5 个文件（`evidence-shell` / `fuse-shell` / `preGuard` / `lifecycle` / `postProgress`）
  - 跨文件重复块 4 条 → 0；测试重复 107 → 104。**降得不多是实话**：余下 104 条中 `acceptance` 占 28 条——
    是文件内每个用例重写同一段 arrange，公共 lib 碰不到——那要改表驱动，不在本批。
- **实测**：`npm test` 905/905 不变；`audit-isolation` 零增长；`smells` 源 8 / 重复 2 均未涨。

### 结构异味预算：封存层移出活跃口径（2026-11-30）

- refactor(tools): 〔开发期〕`hooks/guard.mjs` 移出 `smells` 活跃预算（8 → 7），改由 `FROZEN` 清单管
  - 先把话说准：**封存的是这个宿主的壳，不是引擎，也不等于没重构过。** 引擎一直在被重构——
    判定逻辑 2026-10-08 一天内三次上收到中立母版 `src/core/`（`guard.mjs` 收敛到 1042 行）。
    **方向别搞反**：`src/dsh/` 2026-10-07 就作为独立宿主壳存在，比母版抽取还早一天，
    它不是 ZCode 壳的重构产物；那次拆分做的是「两个壳共有的判定同时上收」，两边同时受益。
    反例正好有一次：10-08 把 `readStdinJson`/`sessionId`/`projectDir` 放进 DSH 适配层，
    ZCode 壳反过来去取，形成 `zcode → adapter` 的反向依赖；10-18 审查发现后移回 `hooks/protocol.mjs`
    ——宿主壳的适配跑进别人家的适配层是分层错误，不是重构方向。
    封存的只是 ZCode 这个壳：不再跟着演进，但 `hooks.json` 六个事件仍全指向它，
    装到 ZCode 的用户仍在跑。剩下的 1179 行是宿主适配与编排，每次改共享的
    `constants.mjs` / `redlines.mjs` 都得保证不弄坏它。
  - 移出的理由不是「它没债」，是「谁欠谁」：它占着那 8 格，活跃层就永远少 1 格还款额度，
    而它自己一分债也还不掉（封存层不许改）——那才是死锁。
- fix(tools): 〔开发期〕封存层补行数基线，涨了即红（`frozen-growth`，独立于 `BUDGET`）
  - 移出预算若同时取消上限，等于把债搬出视野：从 1179 涨到 3000 也一声不吭，比原来占 1 格更糟。
  - 基线口径必须与判据同源（`split('\n').length`，不是 `wc -l`，两者差 1）。首发就踩了：
    把 `wc -l` 的 1178 抄进基线，文件根本没动却红了——而误报的方向是「人第一反应改基线」，那条线就废了。
  - 每条另写**退役条件**：ZCode 宿主下线、或 4.0 只保留 DSH 单一宿主时整文件删除。没有退役条件的封存就是免责声明。
- fix(tools): 〔开发期〕`DUP_BUDGET` 29 → 2：预算比实测高 27 条，这条棘轮此前一条也拦不住
  - 棘轮的价值是「不许涨」。预算停在 29 而实测 2，等于给后来者留了 27 条免费额度，
    闸门天天绿，绿的原因是它根本没在看。
  - 压到实测值是顶格。按 `RATCHET.json` 那份账的说法，顶格才是**最严**的状态，不是最宽松的。
- refactor(tools): 重复块检测整体移入 `tools/lib/dup-block.mjs`
  - 抽出的理由不是「文件太长」——抽完只是把行数换个位置摆，逻辑一行没改。是 `smells.mjs`
    要加封存层判据、行数不够，按 3.3.2 / 3.3.3 / 3.4.0 的先例处置：拆代码，不抬阈值。
- **实测**：`npm test` 907/907（+2 用例：封存层「不占预算 + 必须单列」、封存层「涨了即红」）；
  `gate:fast` exit 0；`RATCHET.json` 记 7/2，口径变更与真实还债分项写明——
  **口径变更不计为还债**，3.5.5 仍须真降 1 条。

### 发布页：正文是快照，快照会撒谎（2026-11-30）

- fix(tools): 〔影响面：3.5.3〕Release 正文不再照抄段首台账，`v3.5.3` 发布页的「未发布」已回刷
  - **现象**：`gh release view v3.5.3` 第一句是「发布状态：**未发布**——留下树上，发版时统一发」，
    而该 Release 建于 2026-11-26 14:16，tag / Release / npm 三面同日齐平。**发布页在说自己没发布。**
  - **成因不是笔误**：`release.mjs` 的正文就是 CHANGELOG 该段。发之前那段**必须**写「未发布」——
    提前改成「已发布」才是假话。于是「照抄」这个动作本身把当时的真话冻成了永久的假话。
  - **第二层**：11-30 把该段「影响面」从「全部 `〔开发期〕`」更正为「十条修的是 3.5.2 在跑的代码」，
    发布页仍是旧话。用户从发布页读到的「无已发布版本受害」正是本次全量复核推翻的结论——
    **记录改了，发布页没改，两边各说各话，而发布页才是外部唯一入口。**
  - **改法**：生成正文时把自称「未发布」的那行换成定论（`随本 Release 发布` + npm 由工作流发布 + 核对命令）；
    该行已是「已发布」的段落原样保留，不再代笔改人的证据。新增 `npm run release:notes`
    按 CHANGELOG 段回刷已建好的 Release——**发布页没有版本控制，更正它只能靠命令**。
  - **补闸门**：`changelog-audience` 新增「`PUBLISHED_MAX` 段不得自称未发布」。判据只认段首那行台账，
    不搜全文——历史段里「npm 未发布（npm 最新 3.0.7）」是真话（那些版本确实只推了 GitHub）。
    越界搜会把真话判成假话，正是 11-30 那批误判的同一个机理。
  - **`release:sync` 加提醒**：那一刻该段必然还写着「未发布」，且只有人能改（要附日期与三面证据）。
    以前不提，于是它一直留着；现在回写 `PUBLISHED_MAX` 时点名，并给出回刷命令。
- **实测**：`changelog-format` + `audience` 24/24（+2 用例）；`v3.5.3` 发布页回刷后首句为「已发布」，
  影响面十条与 CHANGELOG 一致。

### 发布闸：私有面路径在 CI 上是死链（2026-11-30）

- fix(docs): 〔开发期〕`THEORY-BASIS` 不再点名私有资料区的具体文件
  - **现象**：`publish.yml` 在 10:32 红，一条 `dead-code-path`——正文里点名的是一份私有资料区的
    文献笔记（`docs/vault-notes/` 下），那类正文被 `.git/info/exclude` 屏蔽，仓里只有题录清单。
  - **本地为什么绿**：那个文件在本机存在，「路径存在」这条判据读的是工作区，不是检出内容。
    同一个仓库、两份不同的答案，差的不是文档，是判据的输入面。
  - **改法**：只写目录与「正文不入库」，不点文件名。**私有面不是事实源，但也不该被当链接抄进公开文档。**
  - 顺带说明标签：这一条是在 `v3.5.4` 标签推送之后才发现的，发布闸还没产出任何产物，
    故标签随修正提交前移（`618a091` → 修正提交），Release 对象跟着标签走，不重建、不发第二次通知。

- fix(tools): 〔开发期〕`modules:check-doc` 的指纹改成「与今天无关」的两处
  - **第二次红**：同一条闸门报「台账与模块清单不一致（清单改了没重生成）」，而本地跑同一条命令是绿的。
  - **第一处是换行**：指纹块逐行字符串比对，Windows runner 检出时 CRLF，`renderModules` 现算的是 LF
    ——35 行全「不等」。归一后 CRLF/LF 同结论（把整份 `MODULES.md` 转成 CRLF 实测：改前 35 行不等）。
  - **第二处是顺序**：指纹来自 `rows`，而 `rows` 是按 `level` + `median` 排的**活数据**。干净检出里
    这两项全都相同（全「活跃」、中位 0），排序退化成插入顺序——本地快照与 CI 检出算出两个模块顺序，
    指纹自然不等。改成按 `id|name|note` 排序，指纹只反映「清单是什么」，不反映「今天哪块最闲」。
  - 值得记一笔：这条闸门就是为了堵「本地绿、CI 红」才加的，结果它自己连红两次都是这个形态。
    **判据的输入面（换行 / 顺序 / 路径 / mtime）与判据本身同等重要**，漏掉任何一面，绿和红都不作数。

- fix(ci): 〔开发期〕`publish.yml` 的 Publish 步别在双引号里用反引号
  - **现象**：第四次触发时脚本在**解析阶段**就失败——`The string is missing the terminator`，
    `npm publish` 一行都没跑。
  - **根因**：`Write-Error "… 找不到 `+ focus-guard@$v`"`。PowerShell 把 `` ` `` 当转义符，
    末尾那个把收尾引号吃掉了，整段脚本不成句。
  - **为什么现在才发现**：这一行是 `3.5.3` 之后（`f315186`，判绿改看 201 回执那次）加进来的，
    3.5.4 是它第一次执行。而且它只在**发布失败**时才走到——平时连语法检查都不会碰它。
  - 教训留给下一个人：**失败路径的字符串没人跑过**。CI 里的每一段脚本都该能离线解析一次，
    否则「错误处理」本身成了新的错误源。

## 3.5.3 · 2026-11-26

> 版本号依据：兼容声明挪位 + 自检加固 + 攒批收口，按补丁号递增。
> 发布状态：**已发布**——2026-11-26 发 npm（OIDC 受信发布 + provenance），tag `v3.5.3` / GitHub Release（Latest）/ npm 三面齐平。
> 影响面：**多数条目无已发布版本受害，但不是全部**——本段 `fix` 默认标 `〔开发期〕`（3.5.2 之后在树上发现并处理）。
> **例外十条**修的是发版后仍在跑的代码，已改标 `〔影响面：3.5.2〕`：
> ① `memory:audit` 只查文件在不在就打 `OK`；② `decisions` 把人类指令首行当决策落账并注入；③ `handoff` 把它原样印成「决策」；
> ④ `diffFingerprints` 顺序变化落成「same-sections | +0B」；⑤ 跟踪器用 `Map.set` 当 LRU（先踢最早进来的会话）；
> ⑥ 成本提示行每步重算，宿主按 `in-history` 追加 system 消息；⑦ `fg_apply` 授权后第 2 层照样 ask（#12）；
> ⑧ ask 决策不落审计（#11）；⑨ `FG_PYTHON` 只 `existsSync` 不校验解释器（#13）；⑩ 执行体按会话猜，不走工具名。
> ④–⑩ 是 2026-11-30 全量复核补的：初版只认了前三条，把「手机端实测缺陷收口」那一节的三条也标成了开发期。
> 判据是缺陷的暴露面，不是修复的发布时间（`RELEASE-POLICY` 第一节）——初版把「在开发期修的」当成了
> 「只在开发期存在」，2026-11-30 复核更正。
> 日期口径：本段在 2026-11-19 起草，此后持续追加条目；标题日期已按发版日钉为 2026-11-26。
> 最后一小节「发版日之后的收尾」是 tag 之后合入的改动，**不在该 npm 包里**，进下一版。

### 发版一套化：tag / Release / npm 不再靠人记（2026-11-26）

- feat(tools): 新增 `tools/release.mjs`——发版单一入口，三步各有判据
  - `npm run release` 只读检查 7 项：版本面 / CHANGELOG 段 / `PUBLISHED_MAX` 停上一发 /
    tag 不存在 / 工作区干净且与上游齐 / 状态头新鲜 / registry 上还没有该版本
  - `--go`：附注标签 + 推 tag + `gh release create`（正文取该段）+ 钉 Latest
  - `release:sync`：回写 `PUBLISHED_MAX`（只改那一行），并列出仍需人判断的旧号
  - 默认 dry-run：发版不可撤销，检查只读、执行要显式打 `--go`
- feat(docs): `docs:lint` 新增 `stale-ack` / `missing-ack`——权威文档的「最后核对」不得早于最后提交
  - 起因：3.5.3 推到 GitHub 两天，tag 仍停 `v3.5.2`、Release 没有、npm 停 3.5.2、
    `PUBLISHED_MAX` 也是 3.5.2——三面齐平地错，每面都自洽，于是没有一处报红
  - 首日抓出 16 份：`README` 写 11-19 而正文 11-26 改过、`ARCH-MAP` 写 11-18 且版本停在 3.5.2
  - 浅克隆（`actions/checkout` 默认 depth 1）/ 非 git 目录跳过并说明，不假红
- fix(docs): 〔开发期〕16 份权威文档状态头对齐 2026-11-26，`ARCH-MAP` 适用版本 3.5.2 → 3.5.3
- fix(docs): 〔开发期〕文档清单改为枚举**入库**文件，不再枚举磁盘
  - 3.5.3 发布闸在 CI 上红而本地全绿：本地 46 份 / CI 39 份，
    差的 7 份是未入库的 `docs/vault-notes/vendors/*`
  - `docs/STATUS.md` 是入库的生成物，输入若是「磁盘上有什么」，同一个仓库在别人机器上算出另一张表
  - 判据：生成物的输入必须可复现——「本地绿」要等于「发得出去」
- docs(policy): `RELEASE-POLICY` 第 7/8 步改为指向单一入口，新增「四·补」说明三个口子各由什么堵

### 发布确认：不再守着页面等（2026-11-26）

- perf(ci): `publish.yml` 提速，实测 run `45842083164`：整体 **4m36s → 约 1m50s**
  - `npm install -g npm@11` 改成**先看版本、不够才装**：runner 自带 npm 已 ≥ 11.5.1 时直接跳过，
    该步 **21s → 2s**
  - 判绿位置从「轮询读得到」改成「`npm publish` 的 201 回执」——输出里必须有
    `+ focus-guard@<v>`，没有就不算发成功（命令退出 0 不等于 registry 收下了）
  - 新增 `timeout-minutes: 15`：卡住时别占着 runner 跑满默认 6 小时
- fix(ci): 〔开发期〕Verify 从「判红」降级为「观察」（`continue-on-error`，窗口 45s）
  - 实测推翻了自己上一版的假设：**版本文档并不秒级可读**。run `45842083164` 里 14:46:13
    拿到 201，14:48:17 查 `/focus-guard/3.5.3` 仍是 404，加 `?bust=<时间戳>` 穿透缓存也是 404
  - 滞后是 npm 官方复制管线的行为，与 2026-11-17 记的「还要过两三分钟」一致；
    拿它判红只能得到一条**每发一版必红**的闸门（`schema:verify` / `lint` 上踩过同一个坑）
  - 发成功与否由 201 回执回答，可读性由 `npm run release:status` 事后复核——两个事实分开
- perf(tools): 新增 `tools/registry-check.mjs`——把「查得到没」做成一次探测，不冷启动 npm
  - 单次 1~2s（`npm view` 要起进程 + 拉整份 packument）；轮询节奏 1/2/3/5/8/10s，
    不再固定 sleep 20 秒（3.5.1 那次「差一秒放弃」正是粗粒度窗口害的）
  - 退出码三态：0 有 / 1 没有 / 2 查不了——发布守卫靠这个区别决定「跳发」还是「停下」
- feat(tools): `npm run release:status`——tag / Release / registry / 工作流四面各一个独立真值，约 8 秒
  - 以前 `--go` 最后一句是「应已在跑：gh run list …」，等于把人晾在 Actions 页面上等
  - 现在 `--go` 把 run 地址交出来就结束；结论随时问 `release:status`，不用守着页面、不用重跑前置检查
  - tag 是否指向 HEAD 只作提示：发完必然还要回填 README / `PUBLISHED_MAX`，落后属正常
- test(tools): `registry-check` 9 条用例——用本地 http 假 registry 锁「探测三态」与「退出码契约」
  - 用异步 `execFile` 而非 `spawnSync`：同步执行会堵死事件循环，本地服务连请求都收不到，
    「服务端 500」那条用例会永远测不出来

### 记忆：工具不再替半成品背书（2026-11-26）

- fix(tools): 〔开发期〕`memory:recall` 语料只收**带标签结论**（`[goal]`/`[done]`/`[note]`，复用 `tags.mjs`）
  - 无标签 `decisions` 是下架前的指令原文，排除并计数；`labelled=0` 时报「结论无效」并 `exit 2`，不再打印 100%
  - 改前那条 100% 是在 `?UI？`、`你刚刚这轮0.4你自己去反思` 这类语料上测的，「用垃圾测垃圾得满分」
- fix(tools): 〔影响面：3.5.2〕修复 `memory:audit` 的 `OK` 误报——它只查文件在不在，内容是空的也打 `OK`；现存量无标签 `decisions` 标 `STALE` 并 `exit 2`
  - 条目拆成「带标签结论 / 被否命令 / 下一步 / 存量指令原文（待清理）」；顺带修正读错字段 `j.next` → `next_action`
- docs(bench): `MEMORY-RECALL-EVAL` 标注 第二节 为**旧口径历史读数**，并说明 T1 三个 100% 为何不能用来选方案
- docs(plan): `VERSION-PLAN` 1.8 节步 2 前置收紧为「跑出**结论**条目且 `labelled > 0`」，指令原文不算

### 记忆：decisions 自动落账下架（2026-11-26）

- fix(memory): 〔影响面：3.5.2〕修复 `decisions` 自动落账——它写的是人类指令首行，不是决策（`3.5.0` 起随 workspace 段注入，现已下架）
  - 实测本仓 10 条里 0 条是决策、4 条是提问或质疑，最短一条 `?UI？`；现**不写、也不注入**（含存量）
  - 为何不就地修：需「谁做决定谁写结论」的显式入口 + 标签 + 证据校验，属 4.5 的 A4/C2
  - 恢复条件三条写进 `workspace.mjs` 文件头；字段与 `fg case` 读取路径保留，仅供清理与查看
- fix(tools): 〔影响面：3.5.2〕修复 `handoff` 简报把指令原文印成「决策」；`fg case` 该列改称「指令残片」
- test(memory): 4 条改用 constraints 造夹具（渲染 / 标签 / 不裁剪）；新增「存量决策不得注入」
  - 黄金指纹 workspace 段 242 → 224 B（少「决策：「d1」」整行 18 B），哈希同步更新
- docs(plan): `VERSION-PLAN` 1.8 节加「下架登记」表：对象 / 缺陷 / 为何不就地修 / 存量处置 / 恢复条件
- docs(install): 提示把 `.focus-guard/` 加进**自己仓库**的 `git/info/exclude`（不写 `.gitignore`）

### 记忆：显式声明「未竣工」（2026-11-26）

- docs(memory): `MEMORY-4.5-PLAN` 加状态头与 第〇节「一句话现状」，把能用/不能用分开写
  - **能用**：哈希路由 / 回合落账 / `fg_workspace` 按需拉取；**不能用**：沉淀的是问句不是结论
  - 另三条：`next_action` 恒空、无冲突检测（后写覆盖前写且不留痕）、无引用计数与证据校验
- feat(tools): `fg_workspace` 描述加「未竣工 / 只作线索 / 需重新取证」——这句话的读者是模型
  - 记忆没有独立版本号（挂里程碑），等不到「某个版本就好了」，边界只能写在入口上
- docs(arch): `ARCH-MAP` 新增「记忆质量」行，状态**未竣工**；机制两行（路由 / 交接）仍为「已」
- docs(readme): 30 秒速览下补一条边界，不让卷宗在能力表里继续「看起来已竣工」
- test(workspace): 新增 1 条锁住描述里的三句边界，防止改文案时被顺手删掉
- fix(docs): 〔开发期〕`docs:status` 排除 `.workbuddy/`，本机记忆目录不再混进文档台账（46 → 45）

### 接线：决策编排统一到 decisionEngine（2026-11-26）

- feat(adapter): `applyOneEligibility` 改走 `decide()`，`fg_apply` 结果带 skipped / profileId / profileSource
  - **行为变更**：返回值**新增**三字段（既有字段不变，解构调用方无感）；此前适配层手写半个编排
  - **语义坑**：`decide()` 原用 `??`，会把 `profile: null` 当成「没给」去 `loadProfile`
- fix(core): 〔开发期〕`decide()` 改按 `profile !== undefined` 判断，`null` 保持 null
  - 由 `integration` b4 锁定的「不传画像 = 全层启用」，接线时才暴露；不修则 b1/b4 必红
- test(integration): 新增 b5——skipped 与 decide 同源、无画像时 `profileId` 为 null、结论一致
- refactor(adapter): 三处闸结论改用 `verdictOf()` 统一构造，重复块 12 → 9（`smells:gate` 不再反弹）
- docs(plan): 清理三题排进 `3.6.0–3.6.2`（影子模块上闸 / 元工作比例 / 价值验证）

### 前缀稳定复查：顺序变化不再写成「什么都没变」（2026-11-26）

- fix(core): 〔影响面：3.5.2〕`diffFingerprints` 补 `reordered`，顺序变化不再落成「same-sections | 总 +0B」
  - **根因**：总哈希顺序敏感（前缀确实变了），但逐段哈希全同，changed/added/removed 三组皆空
  - 现在 `stable` 为 false，证据写 `reorder(focus-guard-cost→focus-guard-rules)`
- fix(core): 〔影响面：3.5.2〕跟踪器容量改真 LRU——`Map.set` 不刷新插入序，原先先踢最早进来的会话
- test(prefix): 新增 2 条（顺序变化证据 / 淘汰顺序），装配链用例补「顺序变化必写审计」
- docs(plan): 清理三题改排 `3.6.0–3.6.2`——补丁位只到 `.9`，`3.5.4–3.5.9` 已占满

### 全量测试：并发降到 4，38s 全绿（2026-11-26）

- fix(test): 〔开发期〕`audit-isolation` 默认传 `--test-concurrency=4`，`FG_TEST_CONCURRENCY` 可覆盖
  - **根因**：默认并发（本机 11）下 `toolchain-tools` / `quality-audit` 的 `spawnSync` 子进程冻在 0.00s CPU
  - **实测**：两文件单跑 2s 全过；限 4 后 101 文件 / 814 断言 / 37s 全绿，AUDIT.log 零增长
  - 默认并发不是更快而是更慢：193s 零进展 vs 37s 跑完，卡死期间进程完全静止

### 文档对账：注入体量三个数字回正（2026-11-26）

- docs: 常驻注入 `425` → **222 字**（149 全角 + 73 半角），`ARCHITECTURE` / `BENCH` / `RULES` 三处同步
  - **依据**：425 是 2026-10-24 按需注入压到 222 之前的历史值，三份权威文档均未跟上，`RULES.md` 自身也自相矛盾
- docs: `BENCH` 的 DSH 侧注入 `440` → **237**（222 + `focus-guard-cost` 15）
- docs: `bench` 读数 `545` → **300**，并把口径拆开：222 规则 + 78 JSON 信封（有 `HANDOFF.md` 时 346）
  - **判断**：原「89 字假警报、ZCode 侧未修」已过期——`guard.mjs` 对「已封存」副本跳过，实测 start 无该条
- docs: 场景加权 `3425` → **3152**；差值可逐项核：545→300、145→144、278→260，合计 −273
- docs: `BENCH` 的加权表出处由 `README.md` 改正为 `ARCHITECTURE.md`（README 无此表）

### 闸门分层：真装移出 pre-commit（2026-11-26）

- fix(check): 〔开发期〕`gate:fast` 的 `install:gate` 换回静态 `install:check`（1s、不联网）
  - 真装会 `npm pack` 并在 `~/.dsh/profiles` 建一个真实 profile 再拆掉——提交闸不该写 $HOME
  - 它还依赖 dsh / pnpm / 网络：无 dsh 的机器直接跳过，装了的才真跑，同一套提交闸因机而异
  - 根因（install 系脚本 / `engines.dsh` / bundles 字段）仍由静态四项挡在提交前
- feat(check): 新增 `gate:slow` 承接真装；`check:inner` = 测试类 + `gate:fast` + `gate:slow`
  - 静态闸清单仍只有一份，两个入口不各抄
- fix(test): 〔开发期〕`audit-isolation.mjs` 的 `spawnSync` 补超时（15 min，`--wrap` 30 min）
  - 此前无上限：子测试等 stdin 时父进程无限等，「卡住」与「慢」在现象上无法区分
  - 超时按 `ETIMEDOUT` 单独报，附放宽上限与单文件定位两条下一步

### 前缀缓存：卷宗段改 pull，前缀审计补验收（2026-11-22）

- feat(adapter): `[FG-WORKSPACE]` 段从 system 前缀移出，改由 `fg_workspace` 工具按需拉取
  - 原先每会话首步冻结（`renderWorkspaceSectionOnce`）已保证稳定，但仍是每步都付的固定字节；
  - 现在装配结果里不再出现该段，模型要交接信息时自己调工具；写入/冻结逻辑未动。
- test(prefix): 新增 `workspace-pull.test.mjs`；`prefix-stability.test.mjs` 的装配顺序用例改为
  断言「rules 段在、workspace 段不在、观测器能看到 rules 段」。
  - `prefixObserverListener` 早已接线（`dsh/index.js:217`），此前文档仍写「零引用」，本次同步改正。
- feat(guard): 新增 `FG_MODE=lite`——只保留红线 / 环境硬校验 / 资格闸
  - 跳过第 2 层语义判定、第 3 层取证、写作闸、整文件闸、价值闸、体量/污染检测；
  - 红线（`rm -rf /`、`git push -f` 等）仍拒绝；验收 `lite-mode.test.mjs` 3 例。
  - 目的：日常会话不付「判定 → 拦/问 → 重试」的额外步数；危险操作前再切回默认 full。
- fix(prefix): 〔影响面：3.5.2〕成本提示行改为**按会话冻结**，峰谷切换/省流开关不再重写 system 段
  - 原先每步重算，宿主按 `in-history` 追加一条 system 消息（约 2.5k tokens/次）。

### 手机端实测缺陷收口（ARCH-MAP #11/#12/#13，2026-11-20~22）

- fix(guard): 〔影响面：3.5.2〕`fg_apply` 授权后第 2 层不再 ask（#12）
  - 此前 L6 资格闸放行、`riskStage` 不读 grants，照样 ask——手机端实测授权后 `pwd` 仍被拒；
  - 现在 `pipeline.mjs` 把 `ctx.granted`（`grantsFor` 查表结果）传给 `riskStage`，命中即跳过。
- fix(audit): 〔影响面：3.5.2〕ask 决策落 `needApproval` 审计（#11）
  - 此前只有 deny 有痕迹；宿主审批 `never` 时 ask 被自动拒绝，FG 侧零证据；
  - 新增 `dsh/audit.mjs::auditAsk`，`judge_failed` 与观察期 ask 都写一行。
- fix(guard): 〔影响面：3.5.2〕`FG_PYTHON` 增加解释器校验（#13）
  - 原先只 `existsSync`；指到 node 时 `sentinel.py` 被当 JS 解析，SyntaxError 又被吞成 ask；
  - 现在启动时跑一次 `--version`，输出不含 `Python` 即回退；"关判定"由 `FG_MODE=lite` 承担。
- test: 新增 `grant-covers-l2.test.mjs`（授权跳过 L2 / ask 落审计两例）。

### 执行体误判与无效重试（2026-11-22）

- fix(env): 〔影响面：3.5.2〕执行体改为**按工具名**判定，不再按会话猜
  - 病根：`session-start.mjs` 原先「PATH 有 bash 就认 bash」，本机 Git Bash 常驻 →
    会话指纹恒为 bash；而 DSH NEXT 走 `pwsh` 工具，合法 `Select-Object` 被 1.5 层
    按 bash 规则 deny，工具返回 `[exit code: 1]`，模型误当环境故障原样重试。
  - 新增 `env.mjs::shellIdForTool` + `preGuard.mjs::withToolShell`：只覆盖本次判定，
    不污染会话指纹；会话级指纹改为优先认宿主实际 PowerShell。
  - 验收 `shell-and-retry.test.mjs`：pwsh 工具下合法 cmdlet 不再被拦。
- feat(guard): 重复命令闸——同工具同参数连续失败 2 次后，第 3 次原样重试直接拒绝
  - 新模块 `dsh/guard/retryGuard.mjs`；`FG_RETRY_GUARD=0` 关闭，TTL 30 分钟、上限 256 条；
  - 审计 trigger=`retry-same-command`，理由要求先读错误再换法。

### 官方桥边界：兼容矩阵与启动核验（2026-11-22）

- feat(compat): 新增 `dsh/bridgeCheck.mjs`——启动时核验官方桥版本，区间外告警 `bridge-incompatible`
  - 支持区间 `>=0.2.1-rc.1 <0.3.0`（实测 `0.2.1-rc.1` / `0.2.2-rc.5`）；读不到版本不报警；
  - 告警内含升级与回退命令；桥层面 issue 指回官方仓库，本仓只处理适配层缺陷与兼容问题。
- docs(install): INSTALL 新增「官方桥的前置、版本对应与责任边界」
  - 桥由官方仓库维护，本仓只提供适配层；走桥时先装/确认桥，再挂 `hooks.json`；
  - 增兼容矩阵表与不匹配时的升级/回退命令；明确桥功能缺失到官方仓库反馈。
- docs(readme): README / 包 README（中英）补同一套边界与兼容矩阵，不重复实现细节。
- fix(release): 〔开发期〕`package-lock.json` 纳入版本面（第 8 个清单）——它此前长期停在 `3.0.4`
  - 两个 `VERSION_FILES` 加 lock，写版本时同步根包版本；
  - 断言清单同步；`version.mjs` 打印 **10 处**（8 清单+ENGINE+CHANGELOG）。
- docs(install): 再纠一批过时表述——监听数改为「十余条（按 register 计数）」、
  版本面 9→10、`npm run check` 链补全（docs/lint/smells/schema/install 等六道）、
  `--dump-config` 自查命令区分 Windows `findstr` 与 Git Bash `grep`。
- fix(docs): 〔开发期〕ARCHITECTURE / RELEASE-POLICY 的「七处清单」同步为「八处（含 lock）」。

### docs:drift 扫描器（2026-11-22）

- feat(docs): 新增 `tools/docs-drift.mjs` + `npm run docs:drift`——把文档里写死的事实拿代码对一遍
  - 三类判据：`npm run <script>` 必须存在、反引号里的仓库路径必须存在、`FG_*` 必须出现在 `packages/core`；
  - 跳过外部项目路径、运行期产物目录、计划/设计段落；`--strict` 有漂移则 exit 1。
- fix(docs): 〔开发期〕按首跑清单修掉 9 处真实漂移——`docs/analysis/`→`docs/vault-notes/`、
  删掉不存在的 `FG_JUDGE`、`knowledge:index` 标计划、蓝图路径与归档 HANDOFF 路径改指现行位置。
- fix(docs): 〔开发期〕计数口径对齐代码：判定基准 14→15 用例、acceptance 86/90→102 用例。

### 画像复核与重复命令闸快路径（2026-11-24）

- perf(guard): 重复命令闸加「本会话无失败」快路径——不再每次工具调用都算参数哈希
  - 实测 p50 1.11 → 1.11ms（`FG_RETRY_GUARD=0` 对照约 1.0ms，该项只占 ≈0.12ms）；
  - 剩余延迟来自 whole-file / grep 证据闸，按 byCase 归因，不是死循环。
- docs(profile): `PROFILE-TUNING.md` 增 2026-11-24 复核快照，参数仍无可批改动
  - `evasionRisk` 保持 `high`：本工作区 deny 16 行、申诉 0，缺「放松后 0 误伤」证据；
  - 冻结口径不变：改参数须人工批准 + 改动前后各一组 bench。
- feat(measure): `npm run panel:baseline` 读会话日志补面板基线（ARCH-MAP 缺口 #5 部分收口）
  - 每请求取 `usage`，输出 calls/prompt/cacheRead/uncached/output/hitRate/usd + 公式；
  - 复用 `lib/sessionDump.mjs` 的会话解码，不另抄一份；口径写进 `--json` 输出的 formula 字段。
- chore(profile): web profile 装 `dsh-context@0.87.1` 作第二证据源（界面层，不注册 Agent 工具）
  - 重启 web profile 后加载；FG 基线仍以 `panel:baseline` 离线复算为准，不依赖该插件。

### 兼容声明：约束存在，但平台看不见

- feat(compat): 兼容范围写进 `engines.dsh`，不再只借 `peerDependencies` 表达
  - dsh 有 `engines.dsh` 就只看它，peer 全忽略；没有才退回去扫 `dsh-*` peer。
  - 我们自 3.0.6 只写 peer，判定一直生效，但外部平台只认 `engines.dsh`。
  - 范围与 peer 逐字相同；0.1 不能砍，本机 dsh 就是 `0.1.5-rc.2`。
  - 0.1.0-rc.2 与 0.1.7-rc.2 均核实支持 `dsh.bundle`，下界不是空头承诺。
  - `optional` 只有 npm 认，dsh 的 `unmetRequirements` 不读它；挪位后自然失效。
  - 版本不匹配是硬拒（`index.js:1811` / `:3118`），表现同 3.5.2 修的缺陷。

### 自检

- feat(check): 静态判据加第 4 条 `engines-dsh`
  - 缺字段即红；`workspace:` 写法也红——dsh 只在 peer 里解析它。
  - 变异验证：删掉该字段，退出码 1。
- fix(check): 〔开发期〕安装档的现场清理移进 `finally`，并加锁防重入
  - 原清理在 `try` 末尾，任何提前 `return` 都漏删，实测攒了 10 个 profile。
  - `--install` 会再起一个本脚本；环境变量拦不住，改临时目录锁文件。
  - 嵌套的触发者未定位：单独跑 `npm pack` / `dsh plugin add` 都不复现。

### 文档落后：取消手抄，改为生成

- fix(docs): 〔开发期〕索引不再手抄状态列，改由 `npm run docs:status` 生成 `docs/STATUS.md`
  - `docs/INDEX.md` 原有一张手抄的「状态 / 适用版本 / 最后核对」表，实测 **18 处与文档自身状态头不符**：
    `RULES.md` 自己写 3.3.0·10-28、索引写 3.2.1·10-27；`ARCH-MAP.md` 自己写 3.5.2、索引写 3.2.1。
  - 旧判据 `checkIndexCoverage` 只查「链接点不点得到」，不查抄的数字对不对，两份真值分叉二十多天无人发现。
  - 修法是**取消手抄**而非加一条「再查一遍手抄表」：真值只留状态头一个，总表由它渲染。
- feat(docs): 状态总表给出「落后几档 / 距今多少天」，权威在前、落后的在前
  - 落后只对**权威**文档计——`参考` 的定义就是「有价值但可能滞后」，`台账` 是过程记录。
  - **不要求「适用版本 == 当前版本」**：文档没改过就说 3.3.0 是真话，逼它改成 3.5.3 才是让闸门逼文档说谎（同 `checkVersionFace` 2026-11-05 的教训）。工具只呈现落后，判它该不该落后要人。
  - 当前存量：权威 14 份里 6 份停在 3.3.0、1 份停在 3.4.0；参考 11 / 台账 4 / 归档 1 / 未标 10。
- feat(check): 新增两条机械判据
  - `status-table-stale`：总表必须与重新生成的结果逐字一致（自引用会让行数 40 变 41，已在源上剪掉）。
  - `dead-script-ref`：行内的 `npm run <name>` 必须是真实脚本。文档最常给的就是命令，名字错只有读者踩到。
  - 变异各一次：改总表数字 → `status-table-stale`；脚本名写错 → `dead-script-ref`。均还原。
- chore(docs): 删掉写废的 `docs-refs.mjs`
  - 没先读 `docs-core.mjs`，一半功能与 `checkCodePathRefs` 等三条重复。

### 文档落后：逐份核对 + 成书

- fix(docs): 〔开发期〕逐份核对 7 份落后的权威文档，修出三处真错
  - `RELEASE-POLICY` 的 `PIPELINE_VERSION` 指错文件：实际在 `guard/runtime.mjs`。
  - `BENCH` 四处行号锚点全失效，已改为「文件 + 符号名」——行号是位置的快照，重构一次就全错。
  - `ARCHITECTURE` 的 `ENGINE_VERSION` 写 3.2.1，实为 3.5.3。
  - `RULES` 只改最后核对、不动适用版本：法条记的是最后一次修法时的产品版本。
- feat(docs): 补 10 份未标状态头的文档，「未标」归零
  - 8 份 vault-notes 标归档，`NOTICE.md` 与 `HOOK-ORDERING.md` 标参考。
  - `THREAT-MODEL` 自称权威却不在权威清单里，一并补上——自相矛盾比缺失更难发现。
- feat(docs): `npm run docs:book` 把 41 份文档编成单文件 HTML 书
  - 左侧按状态分组、带搜索与阅读进度；正文内嵌，绕开 `file://` 的 CORS。
  - `docs/book.html` 不入库：1.2 MB 生成物，随时可从源重建，入库只会和源分叉。
- refactor(tools): markdown 渲染器抽到 `lib/markdown.mjs`，两本书共用
  - `library-book` 那份只认卡片语法；再抄一份就是两份实现给同一段 markdown 两个结果。
  - 顺带补表格与代码围栏：全书 203 张表 / 67 个代码块，旧实现一个都不支持。
- chore(tools): `dead-export` 与 `module-audit` 的 `walk()` 改为复用 `lib/import-graph.mjs`

### 模块修订台账：防某块被遗忘

- feat(tools): 新增 `npm run modules:audit`，按 git 历史算 35 个模块多久没动
  - 一个日期都不手写：全部现算 git，手写的只有「哪些路径算一个模块」。
  - 判定看「中位文件其后全仓提交」：一半文件多久没动，才是这块真实的陈旧程度。
  - 摘要在 `check` 链里提一句，**不红**——久未动是信息，不是缺陷。
- fix(tools): 〔开发期〕判据三次返工，前两版跑出来都是「全活跃」
  - 首版按天数（120 天 / 400 次），可这个仓只有 51 天，按几年的仓设线等于永远量不到。
  - 二版改「模块自身提交间隔中位数」，被同批连续 commit 压到 0.0x 天。
  - 且提交不足 3 次的模块算不出中位数、退回宽松兜底：**越该提醒的越绿**。
  - 定稿用「其后全仓提交」：随仓库节奏自伸缩，不必给任何模块单独配数字。
- fix(tools): 〔开发期〕判定改看中位文件——取最新等于只统计最勤快那一个文件
  - 实测 `tools` 最新文件 0 天、中位 16 天；`src/core` 最新 0 天、中位 21 天。
  - 61 个文件的目录里两个在动，整块就显示「活跃」，「个别文件活跃」被完全遮住。
  - 表里并列最新 / 中位 / 最久三个位置，判定只认中位——少数活跃文件带不跑它。
- fix(tools): 〔开发期〕按功能重划分为 35 个模块，原来 15 个目录桶太大
  - 原 `core` 一桶装着红线、审批、资格、审计、状态机、清理、环境常量。
  - 原 `tools` 一桶装着自检、审计、文档书、基准、隐私、安装，互不相干。
  - 漏掉的整块 `packages/extended` 也补上了：43 天没动、史上 5 次提交，从未进表。
- feat(check): 补两条覆盖判据，让「清单漏了」能被机器发现
  - `modules-unowned-path`：有功能文件不属于任何模块即红（仓根元数据另列，不算漏）。
  - `modules-path-overlap`：两个模块抢同一个文件即红——重叠会让一份改动点亮两行。
- fix(tools): 〔开发期〕模块归属自研匹配错了两次，两次都**静默少算**
  - `:(exclude)` 前缀被切成 `xclude)fo`，排除项从未生效：dsh 多算 7 次、core 多算 4 次。
  - `--name-only` 只给改名后的新路径，文件被移出模块的那次提交整条漏掉。
  - 表照常生成、照常好看——偏小比崩溃危险，所以拿 git 自己的答案当基准对账。
  - 新增 `tests/modules-attribution.test.mjs`：逐模块比对末次 hash 与累计提交数。
- feat(hooks): 生成物交给 `pre-commit` 自动刷新，不再靠人记得跑
  - `docs/STATUS.md` 与 `docs/MODULES.md` 含「距今 / 其后提交」，忘一次就落后一天。
  - 钩子重生成并 `git add`；没有 node 的环境静默跳过，不把提交卡死。
- fix(check): 〔开发期〕`status-table-stale` 原为逐字比对，等于每天必红
  - 表里有「距今天数」和生成当天日期，一天不重生成就报落后——永久红等于没有闸门。
  - 改为比**结构指纹**（文档 / 状态 / 版本 / 核对日期），时效交给 `pre-commit`。
  - `modules-doc-stale` 同样只比指纹（模块 / 名称 / 说明），不比任何活数据。
- refactor(tools): 清单与渲染各拆一份：`modules-list.mjs` / `modules-doc.mjs`
  - `modules.mjs` 只留算法；35 个模块的路径若和代码挤在一起，两边都改不动。
- feat(docs): 测试债务定档进 `VERSION-PLAN.md` 1.7 节，六档 3.5.4 → 3.5.9
  - 变异得分 76%、tools 裸奔 25/43、feat 带测试 52%；单模块提交占 45%，耦合度不支持整体重构。
  - 每档带退出判据，收口时回填「实际」——没达标顺延，不许口头宣布完成。
  - 计划只在 `VERSION-PLAN.md` 维护（该文件首行纪律），`ARCH-MAP.md` 版本路线同步加两行。

### 分层纪律：母版不再认识宿主

- fix(layers): 〔开发期〕母版里的 `dsh-native` 硬编码收敛为「形态识别」
  - `approvals.mjs` 的占位符集合原本列了 `'dsh-native'`，每加一个宿主就得回来改母版。
  - 改为 `/^[a-z][a-z0-9]*-native$/`——只认形态，不认具体宿主名。
  - `audit-writer.mjs` 两处缺省值改为 `'unknown'`，与占位符同属「身份不可判定」。
  - `patterns.mjs` 建库文案「Grep 检索」→「按关键词检索」，母版不认宿主工具名。
  - `layers:audit` 5 处 → 0。另 2 处是误报：`Write` 是 PowerShell 动词、`Grep` 是文案。
  - 误报已加白名单并写明理由；`eligibility-gate.mjs` 的 8 处属适配层本职，不动。

### 结构

- refactor(core): 〔开发期〕`checkEligibility()` 187 行拆为「一层一函数」，降到 75 行
  - 提取 `createSettler` 与五个层函数（state / redline / eligibility …）。
  - 不新建文件；层函数只拿注入的 `mark` / `settle`，不自己拼审计行。
  - 审计字段因此不会因拆分层而分叉。
  - 结构异味源文件 8 条（正好顶上限）降到 7 条，重新有 1 条余量。

### 前缀稳定：口径更正为「稳定」，成本重新量化

- fix(docs): 〔开发期〕前缀稳定一节的主语从「收益」改回「稳定」
  - 原写法用「收益约 0.3%」回答「为什么做稳定」，是拿成本口径给正确性问题作证。
  - 只按省钱算，0.43% 会让「不做」也显得合理。
  - 改为：前缀逐字节相同是缓存命中的必要条件，判据是二值的（版本数 = 1、断点 = 0）。
  - 成本是副产品，不进主判据。
- fix(tools): 〔开发期〕`--cost` 选样改为「遍历全部、合格才计数」
  - 原实现先 `slice(0, limit)` 再筛「≥5 步」，靠前的是短会话，恒报「找不到」。
  - 顺带把面板对账修通了：原来「无交集」的主因是没扫到那两条会话。
- feat(bench): 成本重新量化（8 个真实会话，2026-11-20 重测）
  - 合计额外 **315,872 / 74,143,948 tok = 0.43%**，费用省 **1.33%**。
  - 分布极不均：5/8 会话有追加、3/8 一次都没抖；单会话 0.22% ~ 11.83%。
  - 300 步的 `feda270d` 占总量 89.6% 却只省 0.47%；20~32 步的省 7.6%~11.8%。
  - 报比率必须带分母，否则同一件事能说出 0.2% 和 11.8% 两个数。
  - 面板对账首次生效（n=2）：`实测/est4` = 1.13x / 1.14x，「字符/4」低估约 13%。
  - 旧数字（2.50% / 省 8.32%）留在历史条目里不动——改历史等于篡改流水账。

### 动笔闸：方法论自带，不再依赖外部技能

- feat(skills): 〔开发期〕新增自带技能 `focus-plan`——模糊任务动笔前的拆解
  - 三步：问清（一次一问，最多三问）/ 给路线不给方案 / 拆成每步带验收判据。
  - 判据是「有没有说清怎么算完成」，不是请求长短；说清了就不用本技能。
- feat(guard): 〔开发期〕动笔闸认 `focus-plan`，不再只认外部 superpowers 的两个技能
  - 旧口径是「没装技能就拒一次再放行」，闸门于是降级成一条噪音。
  - 现在方法论随包自带，「零依赖」不再是「零 npm 依赖」的辩解说法。
- feat(guard): 〔开发期〕方法论技能按名字 token 认，不按子串
  - `spec-writing` / `planning` 认；`inspect` 不认——子串匹配会把后者也算进去。
- fix(guard): 〔开发期〕`superpowers.mjs` 改名 `writing-gate.mjs`，开关改 `FG_WRITING_GATE`
  - 文件与函数名按当前职责叫；审计触发键随之改为 `writing-gate:deny`。
  - 历史台账里的旧键 `superpowers:writing-gate` 不动——改历史等于篡改流水账。
- chore(notes): 〔开发期〕不内置 superpowers 的理由：它引用 4 个我们不带的下游技能
  - 内置等于内置一条断头链路，还会和宿主已装的同名技能撞名，上游一改还要我们跟。

### 技能层：状态头纠正 + 成本首次量化

- fix(skills): 〔开发期〕`focus-thinking` 状态头「归档」→「权威 · 3.5.3」
  - 它被 ARCHITECTURE 当运行时镜像引用、被验收用例读取，从来不在归档态。
  - 没人归档过它，也没人发现它标着归档——状态头自己成了没人维护的台账。
- fix(skills): 〔开发期〕description 改准：它背两件事，旧描述只说了其中一件
  - 旧描述对应 第 1-6 节聚焦方法；第 7-17 节是法典镜像（256 行）。
  - 按旧描述判断要不要加载，真需要法典时反而不会加载它。
- fix(skills): 〔开发期〕7 节不再写版本字面量，改为指向 `constants.mjs` 的 `ENGINE_VERSION`
  - 原文写「当前 3.5.2」而引擎已是 3.5.3，`version-claim-stale` 判据抓的就是这个。
  - 不写死数字，这一类漂移就不会再发生第二次。
- feat(bench): 〔开发期〕技能层成本首次量化：正文不进常驻，只有 description 进
  - 常驻合计 ≈ 165 tok/会话；8 会话共 1,320 tok，占基线 74,143,948 的 0.002%。
  - 镜像为全本的 42%，每次加载省 ≈ 11,900 tok；一次加载 ≈ 0.094%。
  - 字符/token 比值随文体变（中文 1.5、代码 4），两个口径不能互引。

- refactor(skills): 〔开发期〕法典段（第 7-17 节）拆到 `focus-rules`，`focus-thinking` 只留聚焦方法
  - 拆前一个技能背两件事：聚焦方法 948 字符 + 法典 12,453 字符（占加载成本 93%）。
  - 拆后聚焦场景每次省 ≈ 7,735 tok（8,430 → 695），代价是常驻多 78 tok/会话。
  - 验收用例读的技能文件跟着从 focus-thinking 改为 focus-rules。

### 法典 v1.2：补两条「有实无条」，撤掉全部行号锚点

- feat(rules): 〔开发期〕增补第十五章之五（第九十三、九十四条），法典 v1.1 → v1.2
  - 动笔闸（10-18 起）与改动面闸（10-25 起）在役数月，法典里一直没有条款。
  - 后果：被拦者无处援引依据；未机械化清单只列「有条款没实现」，列不到反方向。
  - 补条不是新增限制，是给已经存在的限制一个可援引的依据。
- fix(rules): 〔开发期〕实现位置索引删除全部行号锚点（41 处）
  - 10-31 抽查过的五条，今日复核三条已漂到无关行（空行 / 另一段注释）。
  - 一次性抽查管不住持续漂移，所以撤行号而不是重校行号；定位改以符号为准。
- fix(rules): 〔开发期〕第六十一条移出未机械化清单——已落地，与清单规则冲突
  - 实测残留曾达 8376 个的数据移到索引表那一行，信息不丢。
- fix(rules): 〔开发期〕第二十一条补事后对账路径；第六十四条(三)改判部分落地
  - 成本：实时不可见，但 `prefix-cost --cost` 可与面板导出对账（est4 低估 13%）。
  - 上下文水位：`compaction/*` 事件可见，`compactionWatch` 只观察不干预。

### 旧写法：退役台账 + 惯用法规则（2026-11-25）

- feat(tools): 新增 `legacy:audit` —— 退役台账驱动的旧名与旧锚点扫描
  - `docs/RETIRED.json` 记「哪个名字已经不叫这个了」，扫描器按它找全仓残留。
  - 锚点只判可证明的失效：行号超过文件长度。`missing-file` 只报不拦。
  - 行内 `legacy:ok` 就地豁免：讲「这里以前是行号」的段落必须自证。
- feat(lint): 房规新增 12 条退役惯用法规则，接入既有 `lint:gate`（不新开闸门）
  - 收的标准是可证明更优：标准已移除的 API / 复杂度更低 / 少一次分配。
  - 首跑全仓 0 命中——代码已现代化，规则的价值是防止以后写回去。
  - filter 两规则靠括号配对而非正则：`l.trim().length` 曾被误判成 filter 结果。
- fix(docs): 〔开发期〕ARCH-MAP 的 `workspace.mjs:38` 改指 `src/memory/workspace.mjs`
  - 原路径已是 5 行兼容转发壳，哈希实现在 memory 层；行号锚点一并撤掉。

### 会话标识：一个 id，一处解析（2026-11-26）

- fix(adapter): 〔开发期〕会话 id 的解析链收成一处——`adapters/dsh/session.mjs` 的 `sidOf`
  - **病根**：真实 id 在 `agent.session.header.id`，而 8 处代码各读 `sessionId` / `agent.sessionId`
    / `agent.id`，全落空 → 一律写 `'dsh-native'`。历史 `AUDIT.log` 里 439 条记在这个假名名下，
    「谁干的」查不出来。
  - **落点**：`sidOf(exec)` / `UNKNOWN_SESSION` / `sessionKey(session)` 三个出口，`dsh/sessionScope.mjs`
    改为反向再导出。分层规则禁止适配层依赖宿主编缝，所以实现只能在适配层。
  - `repeatGuard.mjs` 原手拼会话链（哨兵 `'-'`），一并收口。验收 `session-identity.test.mjs` 两例：
    哨兵只在定义处与一处取值点出现；`src` 内不得再手拼 `header.id` 链。

### 闸门挂到提交上（2026-11-26）

- feat(check): 新增 `gate:fast`——十一条静态闸单独成链（约 5s），`check:inner` 改为
  「测试类 + `gate:fast`」
  - 动因：闸门要人「记得跑」就等于大部分时候没跑。清单只留一份，两个入口共用，不各抄一遍。
- feat(hooks): `pre-commit` 从「只刷生成物」改为「刷生成物 + 跑 `gate:fast`，红即阻止提交」
  - 分工：提交挡「本身就不成立」（lint / 文档 / 旧写法 / 结构 / 契约），推送挡「行为变了」
    （测试 + 对抗评测）。前者改完当场就能改，后者代价高，放 pre-push。
  - 实测全链路 5s（刷新 2 份台账 + 11 道闸）。
- fix(tools): 〔开发期〕`legacy:audit` 的扫描面丢过 `.md` / `.json`
  - 病根：`walkScope` 改为复用 `import-graph.mjs::walk` 后，`walk` 的扩展名是硬编码的 JS 系，
    文档整个退出扫描面——而闸门照样报「旧写法 0 处」。**扫了个空也是绿。**
  - 修法：`walk` 的扩展名改可选参数（默认不变，其余调用方零影响），`walkScope` 显式传 `TEXT_EXT`。
    扫描面 266 → 441 个文件（md 43 / json 128）。
  - 为什么测试没抓到：三个用例都是手工传文件清单，`walkScope` 从未进测程。补一例钉住扫描面本身。

### 发版日之后的收尾（2026-11-26，未进该 npm 包）

> tag 已钉在 `fae7a68`，以下几项在其后合入，只存在于 `main`，随下一版发出。

- perf(release): 判据从「版本文档秒级可读」退回「认 npm 的 201 回执」
  - 实测推翻假设：run `45842083164` 里 14:46:14 收到 201，14:48:13 查 `/focus-guard/3.5.3`
    仍是 404（加 `?bust=` 穿透缓存也 404）——是 npm 官方复制管线的延迟，与本仓无关。
  - 所以 `publish.yml` 的 Verify 改为 `continue-on-error` 的可读性观察：判据落在 Publish 步自身
    的 201 回执上。否则就是一条**每发一版必红**的闸门，训练人忽略告警。
- refactor(tools): 产物面四真值拆到 `lib/release-faces.mjs`
  - `release.mjs` 因注释占位涨到 402 行、越了 400 阈值；按仓库规矩只许拆不许抬。
  - 顺带收敛两处口径：①`--status` 的 `workflow` 行改为纯线索（一次发布可能横跨多个运行，
    按 tag 名 `find` 拿到的是最早那条，于是 14:51 的 success 被 14:16 的 failure 盖住）；
    ②registry 不可达时结论说「查不了」，不再并进「未发布」——查不了不等于没发过。
- docs: 版本面回写 3.5.3
  - `README` / `INSTALL` / `ARCH-MAP` / `RELEASE-POLICY` 的「当前 3.5.2」
    与路线表「3.5.3 树上未发」全部对齐。
  - `PUBLISHED_MAX` 经 `release:sync` 回写为 3.5.3。

- docs(plan): 排期补到可执行粒度——新增 1.7.1 节 / 1.9.1 节 / 1.10 节，合计 49 条任务（原表每档只有一句交付物）。
  - 订正三处失真：tools 裸奔 `25/43` → `23/49`、feat 带测试 `52%` → `40%`（**退步**）、
    3.5.7 原定的 5 个「裸奔」脚本里有 3 个其实已被引用。
  - 新增粒度规矩：每档 ≥3 条、每条带落点、判据可一条命令复算；写不满说明还没想清。
  - 法典「已申报未机械化」10 条单列 1.10 节，排 3.6.3–3.6.6，其中两条倾向判「不机械化」并写明理由。
- fix(tools): `docs:drift` 的路径豁免词补 `待建`——计划表要写「这条任务新建哪个文件」，
  那类路径按定义还不存在。只收这个词，不收「新增」（后者在既成叙述里太常见，加了等于关掉半个闸）。

## 3.5.2 · 2026-11-18

> 版本号依据：修一条「装了但没加载」的安装缺陷，无新能力，按补丁号递增。
> 影响面：`3.5.1` 及以前所有版本——凡走 `dsh plugin add` 装的，包里都带 `postinstall`。

### 安装缺陷：装上了，清单里没有

- fix(install): 〔影响面：3.5.1〕去掉 `postinstall`，自清洁改由会话启动缝调起
  - 病根：`postinstall` 让 pnpm 10 报 `ERR_PNPM_IGNORED_BUILDS` 并非零退出。`dsh plugin`
    是 pnpm 的薄转发器，pnpm 一失败，它后面那步「把声明了 `dsh.bundle` 的依赖对账进
    `dsh.profile.bundles`」就被整段跳过。
  - 表现：包躺在 `dependencies` 里，`bundles` 里没有它 → dsh 起得来、插件不加载。
    第三方验证平台报 `L5.4 not-found`（清单 205 条，其中没有 `focus-guard`），
    而 L4「沙盒安装成功」照样绿——**它测的是装得上，不是加载得到**。
  - 修法：`package.json` 删掉 `postinstall`；`first-run-sweep.mjs` 改由
    `session-start.mjs` 的 `sweepOnce()` 异步调起（每进程一次，失败静默）。
    清洁晚一步，换**装得上**。
  - 实测（同一台机器、同一个 `dsh plugin add`）：3.5.1 报 `pnpm failed` 且 `bundles`
    只有 `@deepseek-ai/dsh-base`；3.5.2 的 tarball 装完 `bundles` 自动多出 `focus-guard`，
    pnpm 2.1s 正常结束。
- fix(docs): README / INSTALL 补「装成功但清单里没有」的判据
  - 判据一条：`<profile>/package.json` 的 `dsh.profile.bundles` 里有没有目标包。
    只有 `dependencies` 里有**不算装上**——loader 清单是按 `bundles` 展开的。
  - 这条判据也解释了为什么本机一直正常、第三方复现不了：本机 profile 是早先用
    `dsh plugin add <本地路径>` 装的，那时 pnpm 还没拦 build script。

### 自检与规则

- feat(check): 新增 `install:gate`——把「装得上」和「加载得到」分开测
  - 静态三项（不需要 dsh）：不得含 install 系脚本 / `dsh.bundle.patch` 文件在 /
    入口导出 `name` + `apply`。
  - 安装档（有 dsh 才跑，没有记 skip 并明说）：本地 tarball 装进一次性 profile，
    断言 `dsh.profile.bundles` 里出现自己，然后拆现场。
  - 变异验证：把 `postinstall` 加回去，静态与安装档**同时红**，红的内容正是本次故障。
- docs(release): 版本节奏改为「10 条下限 / 30 条上限 / 严重缺陷立即发」
  - 原先写「累积 10 次修复 → `x.x.0`」，实际从未执行：3.3.2 攒 91 条、3.4.0 攒 36 条。
  - 「严重」写成三条可核对的：装完不生效 / 数据或安全受损 / 发布链路断。
    本段属第一条，所以不等攒批。

## 3.5.1 · 2026-11-17

> 版本号依据：本段动文档、发布流程（含 `publish.yml`）与一处工具链还债，引擎 `src/` 无改动，按补丁号递增。
> 为什么单独发一版：npm 页面上渲染的正文来自**发布时的 tarball**，版本不可覆盖。
> 3.5.0 发出去时正文还是旧的——它教的是长安装路径，版本表还写着 npm `3.3.3` /
> GitHub `3.4.1`，与页面顶部的 `3.5.0` 自相矛盾。不发这一版，那份就一直是错的。
> 谁受影响：`3.5.0` 的读者看到的是自相矛盾的安装说明，属已分发内容。

### 安装写法

- docs(install): 短写法优先，GitHub 长路径降为「跟 `main` 未发布改动」
  - `dsh plugin` 是 pnpm 的包装，`add` 后面就是 pnpm spec——裸包名一直合法，
    profile 里六个插件本来就是这么装的（`dsh-markdown-lint: ^0.3.1` 等）。
  - 文档长期只写长路径，是两条理由叠加：npm 落后 `main`（写文档时 3.3.3 / 3.5.0），
    以及本仓是 monorepo、GitHub 装法必须带 `#path:/packages/core`。3.5.0 起两者同版本，
    普通用户该走最短那条。
  - 三种写法按场景分：`add focus-guard`（npm 发版）／`add github:…#path:`（跟 `main`）／
    `add <路径>/packages/core`（本地开发）。
  - 顺带修 `INSTALL.md` 标题还叫「FocusGuard 安装指南（v3.0.8）」、状态头停在 3.3.0 / 10-28。

### 发布流程

- docs(release): 清单第 7 条改为「打 tag + 建 Release」——那一步本身就是 npm 发布
  - `publish.yml` 由 `release: published` 触发。原清单写的是手动 `workflow_dispatch`，
    于是 3.5.0 发出去时 npm 有了、GitHub Release 没有。两边不同步的根因就在这一句。
  - 记两条操作陷阱：`gh release create` 会把**最后创建的那个**标成 Latest，补建历史版本会抢走标记；
    漏了也能补建，守卫会在「registry 已有该版本」时跳过发布。
- ci(publish): 已发版本则跳过；Verify 改为轮询断言
  - 没有守卫时，给历史版本补建 Release 就红一次（npm 拒绝覆盖已发版本）。
  - Verify 原来只 `print` 不断言、只等 5 秒。npm 打印 `+ focus-guard@3.5.0` 之后 registry
    还要过两三分钟处理流水线，那一步当时读到旧号 `3.4.1` 却照样算绿。
  - **这两道步骤首次运行即红，v3.5.1 因此没发出去**：Actions 的 pwsh 包装在脚本末尾
    `exit $LASTEXITCODE`，而 `npm view` 查不到版本留下 1——脚本内容全对，步骤照样判失败。
    守卫末尾显式 `exit 0`，Verify 两个分支各自 `exit`。
  - 定位过程也记一笔：首诊写的是 `$ErrorActionPreference = 'Stop'`，改成 `Continue` **仍然红**，
    才找到 `$LASTEXITCODE`。错因写进注释比不写更坏——下一个人会照着错的地方查。
  - 教训一句：改 CI 却没跑过它，等于没改。这次是「守卫」先红，把要守的东西一起挡了。

### 版本面

- docs: 段头日期统一按**对外发布日**，不按动笔日
  - 两种口径在升版与推送同日时重合，差别长期没被发现；3.5.0 拖了六天才推，才暴露出来。
  - 历史段一并改正：3.3.0 → 10-31、3.3.1 → 11-01（两段正文都写着推送日与提交号）。

### 结构债

- refactor(tools): `lint` / `smells` 各抄的 `walk()` 收成 `lib/import-graph.mjs` 的可选参数
  - 同一段 21 行在两边各一份，是重复块里最粗的一条；收成 `skip` 参数，不给就与抽取前逐字一致，
    `health` / `mutate` 两个调用方零改动。重复块 17→15。
  - 没为凑「每版还 1 条」去改引擎——那会让「本段引擎无改动」变成假话。动的是工具链，`src/` 一行未动。

## 3.5.0 · 2026-11-17

> 版本号依据：`RELEASE-POLICY`「每 10 次修复合为一次变更（x.x.0）」——本段含新增能力
> （真皮层资产、记忆自动沉淀），不是纯修补，取次版本号。
> 发布状态：**已推送**——`PUBLISHED_MAX` = 3.5.0。`main`（`0cc6858`）、npm、GitHub Release 三面齐平。
> 影响面：**逐条看标注，不做整段断言**——本段以新增能力（真皮层资产、记忆自动沉淀）为主，`fix` 多为
> 新代码在开发期内自纠；但其中卷宗落点、审计根、`%TEMP%` 上限几条改的是 DSH 壳既有路径，
> 已发布的 `3.4.1` 用户能否碰到未逐条复核。初版整段写「影响面：开发期」，等于替 8 条 `fix` 一并宣称
> 「无用户受害」，2026-11-30 撤掉该断言——**没有证据就别断言零受害**，这比标错影响面更难被发现。

### 更名：FocusGuard → 司会 / Keepward

- feat(brand): 展示层更名，**技术契约一律不动**
  - 起因：`FocusGuard` 的 `Focus` 只覆盖「硬拦截」一块，记忆沉淀与前缀稳定两块在名字里没有位置。
  - 新名取《周礼·天官》「司会」，掌邦国财政考核（日成 / 月要 / 岁会），读 **sī kuài**（会计之会）。
    英文名 `Keepward` = keep watch + keep records，对应「守」与「藏」两层。
  - 只改 `displayName` / `displayNameI18n` / `description` 与三份 README 标题；
    **包名 `focus-guard`、插件 id、状态目录 `.focus-guard/`、环境变量 `FG_*` 全部不变**——
    改这些会让用户机器上已有的台账、卷宗、审批单、记忆全部失联，代价远大于名字好看。
  - npm 包名迁移留到 4.0.0：届时新名取 `dsh-keepward`（npm 侧实际只有 DSH 用户消费，
    ZCode 走插件市场、不经 npm），旧包 `deprecate` 转发；`bin` 保留 `focus-guard-brain` 别名一版。

### 脑壳：装哪儿都是真皮层

- feat(brain): 新增 `assets/cortex.bin`——pial 表面降采样点云，27,638 点
  - 此前模板版的脑壳由 `cortexAt()` 算：三个数学函数拼一个椭球，加 0.022 的噪声起伏。
    它和本机真网格版摆在一起一眼是两个东西——不是背景有没有星，是脑壳不是同一副。
  - 现在 `brain-view.html` 优先读这份资产；`assets/` 被删才退回解析椭球，
    输出明写「解析椭球（未找到 assets/cortex.bin，形状是算的）」。
  - 每点带一个 `grv`（法线·径向的夹角）用来压暗沟底。点云没有光照，
    只靠几何凹陷在稀疏点里读不出来；压暗**只动颜色不动透明度**，降 alpha 会变成"洞"。
  - `emit()` 的厚度带从 20% 收到 3%（网格）/ 10%（解析）：随机内收幅度接近沟深时，
    褶皱会被当场抹平。
  - 小脑与脑干的锚点改由网格给（后下方那一片的重心）。`pial` 只覆盖大脑皮层，
    这两块仍是解析几何，但照旧常数挂会悬在半空、裂出一道黑缝。
- feat(tools): 新增 `make-cortex-asset.mjs`——PLY → 降采样 + uint16 量化 + 法线降维
- feat(assets): `assets/` 列入 `package.json` 的 `files` 白名单——`npm i` 与 clone 拿到同一份皮层资产
  - 早前为规避许可冲突把 `assets/` 挡在包外，代价是 npm 用户只能看解析椭球。
    改为**并列分发**（mere aggregation）：代码 AGPL-3.0-only、`assets/` CC BY-SA 3.0，
    条款各自约束各自部分，聚合不产生衍生作品。
  - `package.json` 的 `license` 仍只声明代码；数据部分的条款与署名由 `assets/NOTICE.md` 承载，
    再分发须保留该文件。
- docs(assets): 新增 `assets/NOTICE.md`，写明来源、生成方式、署名与并列分发口径。

### 记忆：从「手写才有」改成「自己会攒」

- feat(memory): 新增 `memory-distill.mjs`，把反复发生的动作沉淀进 `self-improvement/memory/`
  - 起因：三份记忆文件是私有面且历来手写，别人 clone 下来小脑与右脑恒为 0——
    不是"从零开始长"，是根本没有生长机制。
  - 只沉淀 `tool` / `action`。`file` 不沉淀：182 个文件实体灌进去，记忆退化成文件清单。
    偏好（`facts.md`）**不代笔**——从行为里推偏好，推出来的是行为，不是偏好。
  - 落点由 `brain-regions.classify()` 决定，不另立一套：同一个动作在图上落小脑，
    在记忆里就进 `methods.md`。两处判据不一致，迟早出现"图上在小脑、记忆里在左脑"。
  - 判"习惯"还是"爆发"用**出现过的天数**（≥3 天），不用日历闸——
    同一天跑 200 次和连着 20 天各跑 10 次，次数一样、意义完全不同。
  - 正文带最近一次的实际样本。只有次数的条目是流水账，读不出任何东西。
- fix(memory): 〔开发期〕`ttl` 此前写进实体却零消费，等于给了"会忘"的承诺却不实现
  - 现在真的生效：实体超过 N 天没再出现，条目打 `{invalid:…}`（留痕不删行），
    `brain-docs.mjs` 读到就跳过。
- refactor(brain): `brain` 默认先跑沉淀再读文档源。沉淀写的就是文档源要读的文件，
  顺序反了要等下一轮才进脑。

### 卷宗

- fix(case): 〔开发期〕SessionStart 落卷宗改读 hook 载荷里的 `cwd`
  - 病根：`projectDir()` 只认 `ZCODE_PROJECT_DIR` / `CLAUDE_PROJECT_DIR` 两个环境变量，
    取不到就返回 null；而 `guard.mjs start` 的整个卷宗初始化都包在 `if (projDir)` 里——
    于是 `.ai/CASE_FILE.md` **静默不生成**，连一句提示都没有。
  - 别人的机器上就是这样：工具拦截照常工作（那几条缝不依赖 projDir），唯独卷宗不长。
  - 载荷里的 `cwd` 一直都在（桥的 `base()` 兜底是 `process.cwd()`），只是引擎从没读过它。
  - 现在两个候选依次试：环境变量 → 载荷 `cwd`，每个都要 `isDirectory()` 过一遍。
  - **不拿 `process.cwd()` 兜底**：宿主起 hook 子进程时的 cwd 可能是安装目录，
    而测试正是靠"两个变量都置空"隔离工作区——一兜底，`npm test` 就往仓库根写卷宗
    与审计（实测 275 行漏进真实 `AUDIT.log`）。不确定写哪儿时宁可不写。
- fix(case): 〔开发期〕原生缝的 `projDirOf` 补两道退路，`.ai/` 不再长在宿主安装目录
  - `header.cwd` 缺失时原先直接退 `process.cwd()`，那是插件进程的 cwd，不是用户工作区——
    与 `brain.mjs`「数据根跟包安装位置走」是同一个病。现在先问宿主声明的环境变量。
- test(case): 新增 `case-file-cwd.test.mjs`——只给载荷 cwd、不给环境变量，也要落卷宗
  - 这条路径此前从未被跑过：作者机的宿主一直在环境里设 `CLAUDE_PROJECT_DIR`，
    而 `acceptance.test.mjs` 又把它显式置空、改用 `ZCODE_PROJECT_DIR` 注入。
    于是「两个都没设」这条分支零覆盖，坏了也全绿。

### 审计落点

- fix(audit): 〔开发期〕原生缝的项目根 provider 改为「先问本会话工作区」
  - 原来只有 `() => process.env.FG_PROJECT_DIR || ''`，而这个变量**全仓没有一处设置**
    （只有测试把它置空）→ provider 恒返回空串 → 母版审计全部回退到
    `%TEMP%/focus-guard/`，用户工作区 `.focus-guard/AUDIT.log` 一条也看不到。
  - 新增 `seams/shared.mjs::rememberWorkspace(agent)`：在 `agent/created` 与
    `agent/pre-step` 两处登记「会话 → 工作区」。后者是每回合必过的缝，
    覆盖恢复会话、热重载、以及 `agent/created` 不响的情况。
  - provider 签名从 `() => string` 变成 `(sid) => string`。旧 provider 忽略参数，行为不变。
- fix(audit): 〔开发期〕`auditTarget()` 的缓存从「进程级单值」改为「按会话」
  - 原实现 `if (auditFile !== null) return auditFile`，第一次解析完就锁死；
    而兜底路径里带 sid（`focus-guard-<sid>-AUDIT.log`）。一个进程只服务一个工作区时
    看不出来，DSH 这种并发多会话的宿主里，**第二个会话会写进第一个的文件**。
  - 现在按 sid 缓存（上限 128，超了先进先出淘汰）。登记得再准，缓存不跟 key 走也白搭。
- test(audit): 新增 `audit-workspace-routing.test.mjs`——两会话各写各的工作区，
  未登记的会话退临时目录（不猜工作区：猜错等于把别人的日志写脏）。
- fix(audit): 〔开发期〕DSH 侧 `appendAudit` 的落点不再跟**包安装位置**走
  - `AUDIT_FILE` 是按包相对路径上溯 4 级算的（`../../../../.focus-guard/AUDIT.log`）。
    开发仓里上溯正好是仓库根，看着对；插件装到 `~/.dsh/plugins/<name>` 时上溯就是插件目录，
    于是审计全部写进安装位置，用户在自己项目里永远看不到 `.focus-guard/AUDIT.log`。
  - provider 的定义点从 `core/audit.mjs` 下沉到 `core/audit-writer.mjs`
    （`setAuditProjectDirProvider` / `resolveProjectDir`）。`appendAudit` 在写入器里，
    反向 import `audit.mjs` 会成环，所以只能把 provider 放在底层；
    `audit.mjs` 的 `setProjectDirProvider` 改为转发，对外 API 不变。
  - `appendAudit(row, file)` 的目标从默认参数改为函数内解析——默认参数在调用前求值，
    拿不到 `row.session`，这也是它一直落回包路径的原因之一。
  - 落点优先级：`FG_AUDIT_FILE` > 会话工作区 `.focus-guard/AUDIT.log` > 包相对路径（仅开发仓内正确）。
- test(audit): 新增 `audit-fallback-location.test.mjs`——provider 给出工作区时，
  `appendAudit` 必须落 `<ws>/.focus-guard/AUDIT.log`，不落包安装位置。

### 压缩监察：这次压缩丢了多少坐标

- feat(compaction): 新增 `compaction-loss`——压缩前后各数一次锚点，只报计数差
  - 起因：`compaction` 行只记 `shadowedSeqs` / `shadowedTokenCount`，回答的是「折叠了多少」，
    回答不了「折掉的东西还能不能找回来」。前者是数量，后者才是损失。
  - 数的是四类**可检索落点**：文件路径、`file:行号`、`E\d{4}`、`SCREAMING_CASE` 常量。
    不数字数——摘要重写一遍字数可以更多，坐标却一个都回不来。
    实测（合成语料 1,384 tok / 30 个事实点）：生成式摘要 346 tok 保住 13/30，
    其中**数值类 0/8 全灭**；抽取式 686 tok 保住 26/30。杀死的不是字数，是坐标。
  - 只写计数，不存原文、不存摘要正文。一条审计行几十字节，
    存原文等于把用户代码抄进台账，与「只读监察」的边界冲突。
- feat(compaction): 新增 `compaction-loss-skip`——压缩前读不到原文时自证降级
  - 三态分开记，不合并成「损失 0」：读不到原文 → `skip`（每会话一次）；
    有原文但没观测到摘要正文 → **不写**（"未观测"不等于"零损失"）；两侧都有 → `loss`。
  - 原文取自 `session.messages`。这一路径在真实宿主里**不保证有**，
    所以先验一条降级记录，让 AUDIT.log 自己能回答「这次为什么没有损失数据」。
- test(compaction): 新增 `compaction-loss.test.mjs`——有原文有摘要记 `loss` 且不带原文；
  无 `messages` 记且只记一次 `skip`。
  - 摘要正文的取值位置（`data.content[].text`）是照真实事件夹具写的，
    不是按文档猜的——按文档猜出来的夹具会让整条链在宿主里静默失效。

### 临时文件：6000 个的账

- fix(stale): 〔开发期〕`%TEMP%` 根的 FG 产物加数量上限，超 200 个按 mtime 删最旧
  - 实测堆到 **6000+ 个**。三条原因叠加，缺一条都到不了这个数：
    ① `purgeLegacyRoot` 是**一次性迁移**——清完落 `.legacy-purged`，之后**永不回扫** tmpdir 根；
    ② `TEMP_ENTRY_RE` 只认 `focus-guard-*` 前缀 + `.json`/`-AUDIT.log`/`.tmp` 后缀，
       而测试里约 100 处用的是 `fg-*` + `.log`——**两条都不匹配**，从来没被清过；
    ③ `audit-isolation` 的沙箱只覆盖 `npm run check`，**手动跑单个测试完全绕过它**，
       而这类文件名带 `pid + Date.now()`，每次都是新名字，测试只删当次那个，跑完必留。
  - 判据用**数量**不用年龄：年龄管不住写入量（1.5 节②-补 已论证过这一点）。上限取 200——
    手动跑一遍全量约留 100 个，留一倍余量。
  - 防误删三道：后缀白名单（`log`/`json`/`md`/`mjs`/`tmp`）、1 小时内写的不碰、不超限一个都不删。
    A2 红队（`focus-guard-notes.json` 被误删）的病根就是只看前缀，`fg-` 三个字符比
    `focus-guard-` 更容易撞上别人的文件，所以后缀白名单不是可选项。
  - **不受 `.legacy-purged` 影响**：泄漏源会持续产生，一次性迁移治不了常驻问题。
- fix(test): 〔开发期〕`compaction-loss.test.mjs` 的审计文件从 tmpdir 根挪进一次性目录
  - 原实现 `join(tmpdir(), 'fg-compaction-loss-<pid>-<ts>.log')`，且只在**每条用例开头**删自己，
    跑完最后一个用例就留在磁盘上。这次那堆里就有它留的两份。
- test(stale): 新增 `stale-scratch-cap.test.mjs`——超限按 mtime 删最旧；1 小时内 / 非 FG 命名 /
  目录一律不动。只写一条用例：四个保护是同一判据的四个分支，拆开只是重复证明。

### 包 README：一份没人检查的对外文档

- fix(docs): 〔影响面：3.4.1〕`packages/core/README.md` / `README.zh-CN.md` 重写
  - 原文写「not yet reflected in the version number (still `3.0.6`)」。
    实际已到 3.5.0——差 9 个版本，那句前提（代码已跑、版本号还没记）早已不成立。
  - 同一段 10 条模块锚点有 5 条指向空行：`audit.mjs:120` 实际在 `:60`（差 60 行）；
    `workspace.mjs:38` 所在文件如今只剩 5 行（转发壳，实现搬到 `src/memory/`）；
    `compactionWatch.mjs:239`、`risk.mjs:37`、`wholeFile.mjs:26` 都是空行。
  - 处置：模块路径**一律不带行号**——行号会静默腐烂，路径不会。
  - 连带修两处正文自相矛盾：开头那条「L1 打回 → L2 强制取证 → … → L6 上报」与同一份文档的
    六层表（L2 是绝对红线、L3 是资格审核）**是两套互斥编号**。六层以 `checkEligibility` 为准，
    前者删除。版本节原是一句「当前 3.4.1」，现拆成三个面：npm `3.3.3` / GitHub `main` `3.4.1` / 本树 `3.5.0`。
  - 顺手清掉英文版里混进去的中文开头（`注意 Mutually exclusive`）。
- fix(docs): 〔影响面：3.4.1〕版本面判据从「只读根 README」扩到三份 README
  - 病因：`checkReadmeVersionFace` 只读 `README.md`，而**最该被检查的那份**
    （`packages/core/README.md`，即 npm 页面渲染的那份）不在判据里——所以它错了 9 个版本没人发现。
  - 新判据不是「必须等于已推送」，而是「必须是当下真值之一」：已推送（`PUBLISHED_MAX`）或清单版本。
    根 README 盯已推送、包 README 写清单版本，两种都合法，但都不能是九个版本之前的号。
  - 判据本身搬进 `tools/lib/docs-version.mjs`：塞回 `docs-core.mjs` 会把它顶到 418 行
    （阈值 400）。那个文件 2026-11-05 就为同一原因拆过一次，理由写在它自己头上。
  - 一次性验红：把状态头改回 `3.0.6`，闸门报
    `packages/core/README.md 状态头:1 [version-face-stale] 3.0.6 既非已推送 3.4.1，也非清单 3.5.0`，退出码非 0。
- fix(docs): 〔影响面：3.4.1〕npm 版本声明回填——三处写 `3.3.3`，实际 npm 已到 `3.4.1`
  - 这三处 `docs:lint` 查不到：闸门不上网，没法核对 registry。改为写进发布清单第 8 条人工同步。
  - 流程陷阱一并记下：npm 打印 `+ focus-guard@3.5.0` 时 registry 仍查不到，要过两三分钟处理流水线；
    `publish.yml` 的 Verify 步骤只等 5 秒且不断言，看到旧号是正常的。

### 已知局限

- 右脑的**偏好**仍只能人写。工具从日志推不出偏好，推出来的都是"最近做了什么"。
- `npm i` 装的用户没有 `assets/cortex.bin`，脑壳是解析椭球（输出已明写）。

## 3.4.1 · 2026-11-11

> 版本号依据：`RELEASE-POLICY`「其余按补丁号递增」——本段 4 条（2 `fix` / 1 `refactor` / 1 `docs`），无行为变更级别。
> 发布状态：**已推送**——`PUBLISHED_MAX` = 3.4.1。本仓主渠道是 GitHub `main`（clone 即得），
> main 一推即算公开；npm 渠道随后补发同一份代码。
> 影响面：两条 `fix` 是静态分析告警加固——注入面在旧实现里**确实存在**（工作区路径含 `&` / `|` / `^` 时
> `cmd /c start` 会二次解析），只是触发要路径带 shell 元字符，未按影响面处理，保守记条目级 `〔开发期〕`；
> 其余为结构债与文档。初版段首写「没有已分发用户受影响」，把「罕见」说成了「没有」，2026-11-30 改准。

### 静态分析（GitHub code scanning）

- fix(tools): 〔开发期〕打开浏览器不再经 `cmd /c start`，改 `explorer.exe`
  - 告警 `js/shell-command-injection-from-environment`：`cmd` 会把参数**再解析一遍**，
    工作区路径含 `&` `|` `^` 时就成了命令分隔符。路径由用户决定，含 `&` 完全合法。
  - `explorer.exe` 不是 shell，参数经 `CommandLineToArgvW` 解析，不做元字符展开；
    空格由 Node 的 `spawn` 在 win32 上自动加引号。
  - 退出码不可靠（复用已有实例时常返回 1），调用方本来就只看「是否发起成功」。
- fix(case): 〔开发期〕卷宗转义补上反斜杠，`\\` 与 `\|` 不再互吞
  - 告警 `js/incomplete-sanitization`（high）：`cell()` 把 `|` 写成 `\|` 却不管 `\` 本身。
    旧实现靠「全表只有一个转义符」侥幸自洽——那是巧合不是契约，再加一个转义符就会互相吞。
  - 改为先转义 `\` 再转义 `|`，读出时一次扫描还原；分列阶段同时保护两种序列。
  - 反转义**不单独成函数**：它只在 `loadCaseRecords` 分列时用一次，另立一份必然与写侧漂移。
  - 补一条夹具：`ttlOverride` 含 `\` 与 `|` 的往返（路径列已 `normalize` 成正斜杠，只剩这一列能带 `\`）。

### 结构债

- refactor(selftest): 「未命中绝对红线但被资格闸接管」的断言收成 `notRedline()`
  - 同一行 `(deny || ask) && !/绝对红线/` 在 A1/A2 抄了三遍，重复块台账由此多记 2 条。
    收成函数后源文件重复块 21 → **19**，满足棘轮「每版至少还 1 条」。
  - 判据没变：三个样本仍要求「非红线、但被拦」，只是不再各写一份。

### 文档

- docs(brain): 渲染实现从 README 移入 `packages/core/docs/BRAIN-VIZ.md`
  - README 只留一句「程序化星空，零外部资源」并指向该文档。黑洞几何、draw call 拆分、
    `?stars=0` 的用途属于实现说明，不该占「30 秒速览」的篇幅。
  - 同时写清两个脑入口的区别：模板版在版本库里，`brain:cosmic` 不在（CC BY-SA 3.0 不随仓库分发）。
    干净副本实测：主入口正常出图并如实报「实读 2 份文档，缺 4 份」，`brain:cosmic` 明说找不到生成器后退出。

## 3.4.0 · 2026-11-11

> 版本号依据：`RELEASE-POLICY` 开头「每 10 次修复合为一次变更（x.x.0）；其余按补丁号递增」，
> 本段 **55 条**（26 `fix` / 7 `refactor` / 6 `feat` / 3 `test`，余为 `docs`/`chore`）远超阈值 → 次版本 **3.4.0**。
> 3.3.1 之后一直没有次版本位，55 条挤在补丁号里本身就不合规；本段把它一次性收口。
> 发布状态：**已推送**——`PUBLISHED_MAX` = 3.4.0，与本段一致。
> 影响面：混合段。卷宗转义膨胀存在于已分发版本（用户可踩）；其余为治理收口与新增能力。

### 卷宗（`.ai/CASE_FILE.md`）

- fix(case): 〔影响面：3.3.3〕【三】每保存一次路径反斜杠翻倍，实测 347 MB / 202 行
  - `cell()` 把 `\` 转义成 `\\`，`loadCaseRecords` 却只做 `normalize`（`\`→`/`）不解转义；
    `postProgress` 每次 load→save 一轮，反斜杠就翻一倍——指数项，跑几十次即 GB 级。
  - 行数上限 `CASE_MAX_ROWS` 只封行数，封不住单行；平均一行 1.7 MB。
  - 改为 `cell()` 只转义竖线、`uncell()` 配对还原；路径列统一正斜杠。存量卷宗 gzip 归档
    后 364 KB，按模板重建为 1 KB。
- refactor(case): 表头 8 列改 7 列，列序改为「结论 → 细节 → 定位」
  - 旧：`文件名 | 读取时间 | mtime | size | SHA-256 | 变更历史 | TTL | 验证方式`
  - 新：`读取时间 | 修改时间 | 字节 | 指纹 | 变更 | 重读期限 | 文件`
  - 删 `验证方式`（有指纹即 sha 口径，可推）；`变更历史` 一格塞 `n=1; last=…` 拆成两列；
    文件名让出首列——读者第一眼该看的是「还能不能免重读」，不是 200 字符路径。
- refactor(case): `重读期限` 由留空改为写真值 `自适应 4.0h`
  - 原注释「留空=自适应」只有引擎知道，读者看到空格无从判断；人工覆盖的照原样写 `30天`。
- refactor(case): 时间列改本地 ISO
  - 旧列是 `2026-11-08T10:09:00.962Z`（UTC，人读要心算 +8）与 `mtime` 浮点原值 `…522.414`。
- fix(case): 〔开发期〕`fingerprint` 毫秒取整改 `Math.floor`，与 `Date` 截断对齐
  - 落盘走 `toISOString()`（TimeClip 截断），比较侧曾用 `Math.round`：本机 mtimeMs 小数尾巴
    集中在 `.66`，round 进位差 1 ms → `casefileChanged` 永判「变了」→ 免重读约 2/3 概率失效。
- test(case): 连存三次体积不变 + 毫秒取整确定性夹具
  - 后者用 `utimes` 传带小数的秒数（`1794132461.6836`）稳定造出 `.6` 尾巴，不靠运气。
- fix(case): 〔影响面：3.3.3〕会话启动把【一】整段重写，人类补注每次开机被抹掉
  - **病灶**：`writeEnvDeclaration` 用 `/### 【一】[\s\S]*?(?=\n### |\n## |$)/` 一路吃到下一个标题，
    只把标题和检测行写回去。人类在【一】里补的注（"本机 rg 在 `D:/tools`"这类）每次会话启动即消失。
  - **同源**：与 2026-11-01 红队 A3 修【三】【四】是同一类病——引擎只该拥有它自己写的那几行。
    当时修了【三】【四】，**漏了【一】**，因为那两处会吞掉整段用户内容、症状显眼，【一】只吞一节，没人注意。
  - **改法**：只替换 `- OS=…` 那一行与模板占位语，其余行原样保留并接在检测行之后。
- refactor(case): 模板顶部导航补【五】；【一】标题与写入侧统一为「会话级检测」
  - 原导航写「引擎自动维护【一】【三】【四】」——【五】同样是引擎写的，读者会以为那节要手工维护；
    【一】的标题在模板里叫「会话启动检测」、在代码里叫「会话级检测」，每启动一次标题就变一次。
- fix(case): 〔影响面：3.3.3〕【一】`Shell=` 恒写 `powershell`，而命令实际跑在 bash 里
  - **病灶**：`expectedShellId()` 在 win32 上直接返回 `'powershell'`，注释称「DSH 的 shell 工具
    执行体由宿主固定（win32 上是 pwsh）」。**实测不成立**——DSH Desktop 只有 `dsh-tool-bash`，
    执行 argv 是 `["bash","-c",cmd]`（`@deepseek-ai/dsh-bash-local/lib/index.js:141`），没有 pwsh 工具。
    那条注释是 2.x 时代的遗留假定，从未核对。
  - **连带**：平台禁令按 `shellIdKey` 选规则，于是拿 PowerShell 规则去判 bash 命令；envCache
    的失效 key 也锁在错误值上。
  - **改法**：改为**探测**——扫 `PATH` 找 `pwsh` / `powershell` / `bash`（用**文件名**区分 7+ 与 5.1，
    不读版本号、不拼安装路径），能解析到 bash 就认 bash；探不到才退回 `quickShellId()`。
  - **为什么不拼路径**：本机 `pwsh.exe` 在 `E:\PowerShell-7.7.0-preview.5-win-x64\`——**不在 C 盘**。
    硬编码 `C:\Program Files\PowerShell\7\` 会在这类机器上给出「应该用 pwsh7」的错误建议。
  - **夹具也抄了这个假定**：`env-cache-reuse` 里写 `win32 ? "powershell"`，预置值永远对不上真值，
    「复用」用例实际在测「重算」。改为先真启动一次、拿引擎自己写出的 `shellIdKey` 去预置。
- fix(platform): 〔影响面：3.3.3〕win32 + bash 下 PowerShell cmdlet 跑不通，FG 一声不吭
  - **病灶**：`platformBashViolation` 只写了「bash 语法进了 PowerShell」这一半，反向完全空缺。
    DSH 的 Bash 工具执行 `bash -c`，`Get-Content` / `Add-Content` 必然 command not found，
    而 FG 既不拦也不提示——用户只看到命令失败，不知道为什么。
  - **改法**：补 `win32 + bash` 分支。命中 PowerShell 专属 cmdlet（`动词-名词` 命名约定）即拦，
    文案带**本机实测可用**的执行体与 bash 等价写法，例如：
    `[平台规则·win32/bash] Get-Content 是 PowerShell cmdlet，bash 里没有这个命令。
    本机可用执行体：pwsh7(额外) / powershell(自带) / bash(额外) / cmd(自带)。`
  - 【一】环境声明新增 `可用=` 字段，读卷宗即知本机有哪些执行体，不必再猜。
  - 新增 `tests/env-platform.test.mjs`：探测走 PATH（不依赖安装盘符）+ 双向不误伤。
- feat(env): 环境档案 v2 —— 报告「这台机器的命令语法是新还是旧」
  - **背景**：`env.mjs` 里 `cmds`（grep/sed/awk 存在性）与 `bsd`（darwin 的 BSD 版）两个字段
    早就探测出来了，**全仓 0 处消费**；而 BSD 规则靠 `os === 'darwin'` 硬推，`brew install
    gnu-sed` 之后就全错。这是"有雏形、没接上"。
  - **补完**：生成器新增 `commands` 探测——对 grep / sed / find / awk / xargs / tar 跑一次
    `--version`，按自报内容判 `gnu` / `bsd` / `busybox`，并记版本（BSD 工具把 `--version`
    当非法参数，读 stderr 判型）。实测本机：`grep=gnu 3.0 / sed=gnu 4.9 / find=gnu 4.10.0`。
  - `platformBashViolation` 的 BSD 规则改为**按实际实现**判（`env.commands.sed.impl`），
    OS 只作缺失时的兜底。macOS 上装了 GNU 工具不再误判，Linux 上装了 BSD 工具也会被认出。
  - 卷宗【一】新增一行 `- 命令语法：grep=gnu 3.0 / sed=gnu 4.9 / …`——写命令前就该知道
    `-P` / `-i` 能不能那样写，等被拦一次再说太晚。
  - `OS=` 改用 `Windows/x64`：`win32` 是 Node 的 **API 名**，与「32 位系统」无关，
    直接写进卷宗会让模型建议装 x86 版本。
- feat(env): 档案 v2 增加机器编号与自适应 TTL
  - `machine: { id, host, arch, firstSeen }`：首次分配 `A`。
    `FG_MACHINE_ID` 可覆盖（多台机器手动指定 B / C…）。
  - TTL 不再固定 30 天：`probe.nextAt` 由生成器算——连续未变则间隔翻倍（6h → 12h → 24h … 上限 30 天），
    一变立刻回到 6h。`envFpStale` 优先读 `nextAt`，旧文件退回 `generated_at + 30 天`，升级期不突然全员重探。
- feat(tool): 新增 `fg_env` —— 读环境档案 / 回填模型反馈
  - 探测只看得到 PATH 与 `--version`，看不出「这个 pwsh7 是 scoop 装的」「bash 实为 WSL」
    「grep 3.0 的 -P 有坑」——这些只有真用过才知道，工具给一条写回通道（`notes` 数组）。
  - 不传 `note` 即只读查询：模型可随时确认本机有什么，不必靠猜。
- fix(evidence): 〔影响面：3.3.3〕跨会话拒绝文案与卷宗自相矛盾
  - **病灶**：新会话不读就改 → 拒，理由写「卷宗无取证记录」。可卷宗【三】里明明躺着上一会话的
    那一行（`inherited` 标记），模型翻完卷宗只会怀疑引擎坏了。
  - **改法**：区分两种「没读」——卷宗根本没有，还是卷宗有但属上一次会话（内容不在当前上下文）。
- fix(case): 〔开发期〕含竖线的单元格整行被静默丢弃（读侧 split 早于解转义）
  - **病灶**：`cell()` 把 `|` 写成 `\|`，而 `loadCaseRecords` 先 `line.split("|")` 再对第 8 列做
    `uncell`——顺序反了，`\|` 照样被劈开，列数 10≠9 → 整行 `continue`。不报错、不留痕。
  - **后果**：该文件永远进不了 `caseCache`，免重读判据恒「没读过」→ 每次重读，白付 token。
    POSIX 文件名合法含 `|`（Windows 不可能），属跨平台潜在缺陷。
  - **改法**：split 前把 `\|` 换成哨兵、切完再还原。用例 `case-file-escape.test.mjs` 加一条
    「含竖线路径必须能读回」——原先这条路径在测试里从未出现过，所以两轮转义修补都漏了它。

### 台账落卷（成本 / 额度）

- fix(case): 〔影响面：3.3.3〕【五】成本台账写不进用户自己的卷宗
  - **原落点**：`new URL('../../../../.ai/CASE_FILE.md', import.meta.url)`——跟着**插件安装位置**走。
  - **病灶**：同一份卷宗里【一】【三】【四】都走会话项目目录。开发仓里两者碰巧重合
    （`link:` 指向仓库自身，四级上溯正好是仓库根），装到别处即分家。
  - **用户可见后果**：在自己项目里翻卷宗，【五】永远是一张空表；成本行落进了插件目录下的另一个 `.ai/`。
  - **改法**：与 `core/state.mjs` 同源（`casePath` / `ensureCaseFile`）：`FG_CASE_FILE` > `<会话项目>/.ai/`。
  - **顺带**：删掉两道**恒为假**的"写守卫"（`target !== DEFAULT && !FG_CASE_FILE`）——`casePath` 只有两个出口，
    该条件不可能成立，是看起来在防护、实际什么都没挡的死代码。
- fix(case): 〔影响面：3.3.3〕【四】额度台账在真实会话里恒空
  - **病灶**：`saveLedger` 原在 `settleKpi` 内、且在 `kpiNow === 0` 的提前 return **之后**。
    没有 KPI 增量的回合（纯本地使用、不委派子代理的会话，KPI 恒为 0）永远不写 → 卷宗只剩一张表头。
  - **改法**：与 `reportBlastRadius` 同一类病、同一类修法——搬到回合边界（`turnStoppingListener`），
    出提前 return 的射程。放在结算之前：结算异常不该连本回合的额度快照一起丢掉。
- refactor(case): 【四】`更新时间` 改用 `fmtTime`（本地时间），与【一】【三】同口径
  - **病灶**：这一列仍走 `toISOString()`，同一份卷宗里三处时间两种写法，读者要心算 +8。
  - **顺带**：`saveCaseRecords` / `saveLedger` 的 tmp+rename 样板收成 `rewriteCase`，
    两处各少一份残片清理与失败记账，`state.mjs` 424 → 398 行。
- test(case): 「成本行落进会话项目的卷宗」夹具，用空 `FG_CASE_FILE` 走真实分支
- fix(case): 〔影响面：3.3.3〕【四】三个数字互相加不起来，「任务」列写的是时间戳
  - **病灶一**：`已用额度 = effectiveCalls + invCalls`，而 `invCalls` 是**侦查池**计数
    （`postProgress.mjs:188` 只在 `pool==='investigate'` 时自增）。把侦查池的调用扣进执行预算，
    与「三池分立、互不挤占」直接相悖；「无效调用」列写的又是 `ineffCalls`，于是 `有效 + 无效 ≠ 已用`。
  - **病灶二**：「初始额度」取 `taskInitial`（开局值），「剩余」却用当前 `taskBudget` 减——
    续杯过一次，`初始 - 已用` 就再也算不出「剩余」。
  - **病灶三**：首列表头叫「任务」，写进去的是 `now.slice(0,16)`；末尾「更新时间」写的是同一个 `now`。
    一张八列的表，两列同一个时间戳，任务名一个字都没有。
  - **改法**：`回合时间 | 预算 | 已用额度 | 剩余额度 | 有效调用 | 无效调用 | 侦查池 | 委托池 | KPI`。
    已用 = 有效 + 无效（可验算）；预算取当前值（可验算）；三池各占一格，谁超了看得见；
    删掉重复的「更新时间」。表头迁移期两种都认（`任务` / `回合时间`），老卷宗下次写入即自愈。
  - **判据**：一张表里的列必须能互相验算，否则它只是把几个不相干的数字并排摆着。
- fix(case): 〔影响面：3.3.3〕【五】状态行插进表头与数据行之间，把 markdown 表格劈成两半
  - **病灶**：`setCostStatus` 首次插入时把状态行放在 `|---|---|` 分隔线**之后**，于是表格被一行
    blockquote 截断——实测卷宗里表头下面只剩一行裸文本，读者看到的是「一张空表 + 一行孤零零的成本」。
  - **改法**：插到【五】**标题行之后、表头之前**。注只能挂节首或节尾，插进表格内部就是破坏结构。
  - **夹具原先锁的是 bug**：断言写着「状态行应在表头之后」。改为「在标题之后、表格之外」，
    并加一条「分隔线下一行只能是数据行或空行」——插进表格内部必红。
- refactor(case): 【五】时间列改用 `fmtTime`，与【一】【三】【四】同口径
  - **病灶**：`appendCostRow(new Date().toISOString(), …)` 是这一族最后一个 UTC 出口。实测同一时刻
    【四】写 `22:03`、【五】写 `14:03Z`，差 8 小时，读者会以为成本行来自另一个会话。
  - **教训**：上一轮修【四】时只扫了 `state.mjs`，没扫 `dsh/` 下的写入点——按文件找会漏，按语义找才不漏。

### 结构债

- refactor(dsh): 「只报不改」三条自检收成一个 `selfCheck` 模板，重复块 23 → 21
  - **原状**：策略可达性 / 钩子顺序 / 工具类别各抄一遍同样的 try/catch + `next` 透传，
    三处 11 行逐字重复，差异只有「跑什么」和「失败怎么措辞」。
  - **处置**：`apply()` 内 `selfCheck(name, label, run)`；`apply()` 顺带短了 11 行。
  - **记账**：`RATCHET.json` 补 3.4.0 行（smells 8 / duplicates 21，总和 29 < 3.3.3 的 31）。
    结构异味 8 条不变——`state.mjs` 涨到 424 行成为第 9 条，当场压回 398 还掉，没有进账。
    与 3.3.2 / 3.3.3 同一处置：拆代码，不抬阈值。

### 发布闸与经验库

- fix(release): 发布闸的版本判据是「必须相等」，导致推送窗口内必然红〔开发期〕
  - **原状**：`changelog-audience.test.mjs` 断言 `PUBLISHED_MAX` **等于** `origin/main` 上的版本。
  - **病灶**：版本号 bump 之后、push 之前，本地常量必然领先远端（3.4.0 vs 3.3.3）；
    而 `pre-push` 钩子跑的就是 `npm run check` → 推送窗口内必然红 → **推不上去**。鸡生蛋。
    原判据想表达的是「推送后记得同步常量」，却写成了「推送前就必须已同步」，逻辑上无法同时满足。
  - **改法**：改为「**不得低于**」。领先 = 发布进行中（合法状态）；落后 = 真错（对外展示比远端旧，
    影响面会判错）。**检出能力不变**——常量忘了跟随时它仍然落后，仍然红。
  - **边界**：这是判据变更，不是放宽。改的是那条在发布窗口内自相矛盾的写法，不是阈值。
- fix(release): `privacy:gate` 在 CI 上必红，npm 发布被它挡死〔开发期〕
  - **原状**：断言 A 要求 `.git/info/exclude` 可读且非空。
  - **病灶**：`.ai/` 整个目录不入库，CI checkout 后既没有清单备份、exclude 也是空的 → A 必红。
    而 `npm run check` 2026-11-08 起就是发布闸（`publish.yml`），于是 **3.4.0 的 npm 发布第一次跑
    就红在这里**，与代码质量无关——发布闸装上了一项只能在本地通过的检查。
  - **改法**：没有清单备份时 A 记 **skip** 不记 fail——「这台机器没有私有面」不是缺陷。
    与 D 断言、`changelog-audience`（无 `origin/main` 时 skip）、`env-platform.test.mjs`
    （缺环境指纹时 skip）同一惯例：前置缺失不该报成缺陷。
  - **检出保留**：本地清单还在，「有清单但 exclude 为空」照样红。两种场景各实测一次。
  - **顺带**：skip 时总结行原本仍写「清单已装」——那是没检查过的事，改为「本机无私有面」。
- fix(release): 发布闸只跑测试，不跑整条 `check`〔开发期〕
  - **原状**：`publish.yml` 跑 `npm test` + `working-directory: packages/core`，即
    `tests/audit-isolation.mjs`——763 条测试，但**仅此一项**。
  - **缺口**：eval / eval:dsh / selftest / bridges / privacy:gate / manifest:check /
    docs:lint / lint / smells / schema:verify 全都不在发布路径上。
  - **后果**：测试绿而说明漂移、死链、结构异味超标，照样发得出去。
  - **改法**：改为仓库根 `npm run check`——发布门与本地必须同一条命令。
- fix(scripts): 根 `npm test` 只跑 `acceptance.test.mjs` 一个文件，与 `check` 差 10 个闸〔开发期〕
  - **后果**：`npm test` 绿会被当成"可以发了"——本轮我就是这么误判的，并据此报过错结论。
  - **改法**：根 `test` 改为 `npm run test:all`；`INSTALL.md` 的「101 用例」「check = test+eval」
    与两份包内 README 的 "acceptance" 描述一起改正。
- docs: `ARCHITECTURE.md` 补一句「CI 不是发布闸」，`.githooks/pre-push` 去掉写死的用例数〔开发期〕
  - **原状**：CI 只跑「验收 + 对抗评测 + 桥测试」子集，文档没写这条边界；钩子注释还写着「90 用例」。
  - **判据**：写死数字的注释改一次就漂一次（`90 → 101 → 763`），要么给口径命令，要么不写数。
- fix(patterns): 「教训」行写进去之后没有任何机制促使回填〔开发期〕
  - **两层病**：建库 27 天零条是第一层（写不进去）；补上写入点后还有第二层——
    骨架进去了，`- 教训：<待补…>` 永远空着，而模型看不见"还欠几笔"。
  - **改法**：`pendingPatternStubs(projDir)` 数未回填条数（按 `路径+mtime+size` 缓存，可每回合调）；
    `system-prompt/assemble` 在**真有欠账时**追加一段提醒，清完自动消失。
  - **为什么不做常驻规则**：写进 `SESSION_RULES` 就是每步都付的固定开销；只在欠账时出现才划算。
  - **边界**：引擎只报数，教训写什么仍归模型——替模型写结论就是伪造经验。

### 清单与版本真值

- feat(tools): 清单文案由 5 份收敛为「1 真源 + 4 派生」，新增 `npm run manifest:check`
  - **真源**：`packages/core/package.json` 的 `description` / `displayName` / `descriptionI18n`
  - **派生**：根与 `.claude-plugin` 的 `marketplace.json`、`.claude-plugin/plugin.json`、
    `.zcode-plugin/plugin.json` 三份由 `tools/manifest-sync.mjs --write` 写，`check` 链查漂移
  - **背景**：同一段介绍写 5 份，改一处忘其余——`.zcode-plugin` 那份还留着「4h~7天」「(58条)」
- test(manifest): 「清单说明互不重复」改为「四份副本必须逐字等于真源」
  - 旧判据要求互不相同，与单点派生相反；变更理由写在用例注释里。
- docs: ≤3.0.7 的 16 段移入 `docs/archive/CHANGELOG-3.0.7-and-earlier.md`
  - 主文件 2065 → 1602 行；两个解析型判据的解析面扩到「主 + 归档」并集，门槛 9 → 25 段。
- docs: `docs:lint` 的 `dead-code-path` 豁免额度由 5 收到 0（历史段移走后存量归零）。

### 大脑可视化入口

- feat(brain): `npm run brain` 直接打印 `file://` 地址并唤起浏览器
  - `--open` 此前是死开关：`brain.mjs` 只置 `o.open = true`，全文无 `spawn`/`execFile`。
    唤起逻辑抽到 `tools/lib/open.mjs`（win32 / darwin / xdg）。
- feat(brain): 新增 `brain:cosmic` 入口，加载不入库的 `.focus-guard/viz/build-brain2.mjs`
  - 缺文件时打印原因并 `exit 1`，不静默。

### 许可口径

- fix(license): 〔影响面：3.3.3〕「商用须另购授权」与 AGPL 7 节/10 节冲突，自 3.0.8 起
  - **10 节**：明令「may not impose a license fee, royalty, or other charge」——收许可费被禁止
  - **7 节**：把非许可性附加条款判为 further restriction，并写明「you may remove that term」
  - **后果**：下游可单方删掉该条；客户只要合规就无需购买，主张反而失去依据
  - **改法**：NOTICE 与 LICENSE 头改「alternative, not a restriction」；附条件条款移入 NOTICE
  - **附带**：LICENSE 纯化后 GitHub 应识别为 `AGPL-3.0`，此前判 `other` / `NOASSERTION`
  - **口径来源**：AGPL 原文与 `gnu.org/licenses/gpl-faq.html` 的「并行许可」问答，非自拟
- fix(docs): 〔影响面：3.3.3〕四处文案仍写「商用需单独授权」，另有一处 PolyForm 残留
  - **清单**：`CONTRIBUTING.md` 首段与末尾、`README.md` 许可声明、两份 `packages/core/README*`
  - **同源**：与上一条是同一个错误写多份；PolyForm 那句是 3.0.8 切换许可时漏改的残留

### 文档对账

- docs: 改为按现有功能组织；去掉自造代号，改用项目实际标识符〔开发期〕
  - **新增第十一节**：5 个能优化的功能 + 4 个不该动的，逐条对照现状与收益。
  - **标识符来自代码**：`PRE_STAGES`、`clean()`、`prompt-prefix-shift`，不另起名。
  - **C6 加前置**：无 model 时影子判定恒 `skip`，先证明 model 在跑再排实现。
- docs: 每条约束配机器可读代号（`shadow-check` 等），编号不变〔开发期〕
  - **分工**：人读用 `C#`，审计字段与代码注释用代号；`C6` 永远是 `C6`，代号是附加键。
  - **理由**：编号不可读，名字太长进不了字段。
  - **同步**：`VERSION-PLAN` 1.6 节 / 4.5.3 节的条目已带代号。
- docs: 补读 4 条依据；C5 从「四类调质」降级为「三个 + 另有来源」〔开发期〕
  - **C4**：Damasio 1996 摘要——标记来自生物调节，不限于情绪。
  - **C6**：Botvinick 2001 摘要——ACC 检测冲突并**触发补偿调整**，不只是记录。
  - **C7**：Hastings 2018 摘要——SCN 离体仍自主振荡，**节律不等事件**。
  - **C5 降级**：元参数原文用「may correspond」，二手引述只列三个调质；多巴胺另有来源。
- docs: 新增 `docs/THEORY-BASIS.md`——理论记录完整版，与约束页分工〔开发期〕
  - **内容**：七层理论逐层（含形式化与落到哪条约束）、50 脑区归类、四套记忆系统与三过程、神经元五机制。
  - **分工**：判据在 `DESIGN-CONSTRAINTS.md`，来源在本页；两页互不复制，避免两套真值。
  - **申报**：8 篇已读、4 条待补原文（Damasio / Doya / ACC / SCN），理论页逐条标明。
- docs: 新增第十节「收敛路径」；C2 补容量锚点〔开发期〕
  - **整合**：十一条按来源归档（七层 5 / 脑区 2 / 记忆 3 / 工程 1），密度差一个数量级。
  - **C2**：容量锚点约 4 个组块；7±2 是「rough estimate and a rhetorical device」，非上限。
  - **申报**：11 条里 4 条只有转述（C4/C6/C7 与 C5 的 Doya 部分），下一步补原文。
- docs: 新增 C11 前缀分歧点；C8 从「幂等写」升级为「条件写」〔开发期〕
  - **C11**：KV 缓存依赖精确 token 前缀，分歧点之后失效 → 审计要记分歧点位置，不只记「变了」。
  - **C8**：再巩固需要预测误差 → 内容未变时不得写回；幂等只是兜底，不是正解。
  - **读到的**：Ferrara 2023（再巩固边界条件）、SGLang 2024（前缀复用，吞吐 6.4×）。
- docs: 补读记忆论文两篇，C9 改为「提取抑制竞争者」、C5 累积改为离线重放〔开发期〕
  - **C9**：原文说遗忘是主动抑制竞争记忆，故不做「相似度合并」而做「降权不删除」。
  - **C5**：情景只发生一次而学会需多次重放 → 在线加一计数器形态错，改为离线频次。
  - **C10**：巩固＝压缩后转移，不是保存；原文两篇都把记忆说成 compression。
- docs: 设计约束扩到十条；C9/C10 登记进 4.5 · M3〔开发期〕
  - **新增 C8** 提取即重写（已实现，转义膨胀的教训）、**C9** 相似干扰、**C10** 巩固通道。
  - **C1 改为算术/时序二分**：三种模体（前馈/反馈/去抑制）各自存在，缺反馈一支；`fg_appeal` 是去抑制不是放宽。
  - **读原文后修正两处**：PV/SST/VIP 三分类错（应为 PV/SST/5HT3aR）；「三种抑制」过度简化（模体数 ≥ 细胞类型数）。
  - **神经元层产出 0 条新约束**，只精确化 C1/C5/C7 判据；记忆层产出 2 条。
- docs: 设计约束 C6 登记进 3.3.5 排期（`VERSION-PLAN` 1.6 节）〔开发期〕
  - **范围**：只登记排期，不动代码；`ARCH-MAP` 版本路线同步加注，两处一致。
  - **内容**：deny 后补跑 `eligibility` 一路，结果写 `shadow` 字段，不改 verdict、不新增拦截。
- docs: 新增 `docs/DESIGN-CONSTRAINTS.md`——七条设计约束，每条带失效模式与落点〔开发期〕
  - **来源**：神经科学七层与脑区映射，只保留能说出「不做会怎么坏」的部分；理论本身不进仓库。
  - **产出**：50 个脑区归入 7 类，39 个是已有类或别名；新析出 C6 一致性监测、C7 时间基准。
  - **用途**：改判定链前查一遍；新增约束必须同时给出失效模式与落点，缺一不收。
  - **边界**：C1/C3/C6 标未实现，是**记录**不是**动手**——按 RULES 第九十二条另行排期。
- fix(docs): `ARCHITECTURE.md` 三处与实现相反〔开发期〕
  - 自适应 TTL 仍写四档阶梯（实为半衰期）；`AUDIT.log` 轮转只写体积（实为体积或年龄先到）；
    环境变量漏登记 `FG_AUDIT_MAX_AGE_MS` / `FG_ENV_FP_FILE` / `FG_ENV_FP_AUTO`。
- fix(docs): 三处断链 `HANDOFF 第十一节` → `第十节`〔开发期〕
  - `eligibility-gate.mjs` / `redlines.mjs` / `evidence.mjs`。
- fix(patterns): 空库头部自称「（79条）」〔开发期〕
  - 新增 `normalizeHeader()` 清掉旧计数；条数由条目本身得出，不再手写。
- fix(scripts): `packages/core` 内 5 条脚本少一层目录 → `MODULE_NOT_FOUND`〔开发期〕
  - **改法**：`schema:verify` / `schema:update` / `fixtures:capture` / `handoff` / `layers:audit`
    由 `node packages/core/tools/…` 改为 `node tools/…`
  - **后果**：`check` 依赖 `schema:verify`，此前包内 `npm run check` 直接崩
- fix(docs): 前缀抖动的成本论证用错口径——同一件事在两处给了两种代价〔开发期〕
  - `ARCHITECTURE.md:351` 已写明宿主是 `systemPromptUpdate: "in-history"`（段变＝追加一条
    system 消息，**不改写前缀**），「整段历史按未缓存价重付」不成立；但 `memory/workspace.mjs`
    的两处注释与 `DESIGN-CONSTRAINTS.md` 的 C11 仍拿旧口径当冻结理由。
  - 真实代价：每次多背一份完整系统提示（约 2.5k tok/次），收益量级 0.3%。
  - **判据**：一个机制的理由被证伪时，理由要跟着改——否则下一个读者会照旧口径给它加权重。
- fix(docs): C8 的失效模式写成「每次读取放大一次」，那是已修的历史事故〔开发期〕
  - 转义放大（347 MB / 202 行）2026-11-07 已由 `uncell()` 配对修掉；现存残余是含竖线单元格
    整行丢弃（见「卷宗」节）。照旧写法会让人以为 C8 还欠一笔大的。

### 留痕文档

- fix(env): 〔影响面：3.3.3〕环境指纹只生成一次、永不刷新，实测停在 31 天前
  - 生成入口 `ensureEnvFingerprint` 是 `if (existsSync(fp)) return`——装一次就冻结
  - 而 `.ai/env-fingerprint.json` 同时是 `hardCheck` 第 1.5 层的**规则来源**（`grep→rg`）
  - 环境变了规则表不变 → 同一条命令「这边拦、那边放」，且没有任何信号
  - 改为 30 天保质期：过期 / 坏文件 / 缺 `generated_at` 一律重探（后台 spawn，不压启动）
- fix(docs): `HANDOFF.md` 头部称「10 处注释以 HANDOFF § 为锚点」，实为 15 处〔开发期〕
  - 数字改成 15 并附口径命令——手写计数不给口径，改一次就漂一次
- fix(env): 环境指纹的生成子进程带 `detached: true`，Windows 上弹窗且从不产出〔影响面：3.3.3〕
  - 实测：`detached: false` 立刻落盘；`detached: true` 等 3 秒文件仍不存在、目录为空
  - 症状：每次会话启动弹一个控制台窗口，而 `.ai/env-fingerprint.json` 永远不生成
  - 去掉 `detached`，保留 `stdio:'ignore'` + `unref()`：不阻塞启动，也不弹窗
- fix(case): 卷宗【一】用 UTC 带 `Z`、【三】用本地时间，同一文件两种口径〔开发期〕
  - 实测同一份卷宗里【一】比【三】早 8 小时，读者会误判环境声明是上次会话留下的
  - 统一走 `fmtTime()`：卷宗内只允许一种时间写法——本地时间、不带 `Z`

### 测试隔离

- fix(test): `postProgress-state` 用仓库 cwd 当项目目录〔开发期〕
  - `projDirOf` 读 `header.cwd`，用例恒传 `process.cwd()`，于是每跑一次就往**真**
    `.ai/CASE_FILE.md` 的【三】写一行指向 `Temp/fg-poststate-*` 的记录；实测积了 5 行。
  - `mkExec` 加 `cwd` 参数，会真读文件的用例指向自己的 tmp 目录。
- fix(seam): 〔开发期〕环境指纹子进程不再把项目目录设成 `cwd`（Windows 上攥住句柄 → 目录删不掉）
  - **病灶**：`spawn(..., { cwd: projDir })` 让那个后台进程成为项目目录的持有者，
    期间删/改/移动该目录一律 `EBUSY`。实测 `env-cache-reuse` 的 `after` 清理报 `rmdir EBUSY`，5/6 通过。
  - **判据**：该工具只往 `--out` 写、只探 `PATH`，不读项目目录——cwd 是纯负债。
- test(case): 新增 `case-file-ownership.test.mjs` 2 条
  - ① 卷宗路径只允许由 `core/state.mjs` 的 `casePath()` 构造（扫 `src/` 与 `hooks/` 的非注释代码行）。
    2026-11-08 那个「【五】跟着插件安装位置走」的故障修好之后，没有任何东西拦着第五个写入点再自拼一次路径。
  - ② 会话启动不得吞掉【一】里人类补的注（A3 同源，防再漏一节）。

## 3.3.3 · 2026-11-07

> 发布状态：**已推送**——`PUBLISHED_MAX` = 3.3.3，与本段一致。
> npm：**3.3.3 已发布**（2026-11-07，OIDC 受信发布 + 签名 provenance；首次让 npm 与 GitHub `main` 对齐，此前 npm 停在 3.0.7）。
> 影响面：混合段。版本断言、审计轮转删除行为两处缺陷存在于已推 `main` 的 3.3.2；其余为治理收口与新增判据。

### 版本真值

- fix(docs): 〔影响面：3.3.2〕根 `README.md` 结尾写「当前 **v3.2.1**」，与同文件开头 3.3.2 冲突；
  `packages/core/README.md` 与 `README.zh-CN.md` 整份停在 3.0.8，并对外宣称
  「repo is 3.0.8, not yet released」。clone 即见，读者据此判断装哪个版本会拿到错值。
- fix(skill): 〔影响面：3.3.2〕`skills/focus-thinking/SKILL.md` 向模型声称引擎版本为 3.0.8。
  这份文件是喂给模型的，比 README 写错更危险。
- 判据：`docs:lint` 新增 `version-claim-stale`。正文「当前 / Currently / repo is / 本仓为 + 版本号」
  必须等于 `PUBLISHED_MAX`；「适用版本」状态头是**滞后标记**，不入此规则——强行拉平等于
  逼文档宣称没做过的核对。
- 判据：`checkVersionFace` 由「清单 = CHANGELOG 最新段」改为三条——清单互洽、CHANGELOG 不落后
  于清单、对外展示等于 `PUBLISHED_MAX`。旧判据把本地未推送的最新段当真值，等于逼对外文档跟着漂。

### 治理

- 五层治理对账写入 `docs/GOVERNANCE-LAYERS.md`：硬核 / 协作层 / 授权主体 / 记忆 / 治理，
  含四条待裁决与编排版本排期。
- 经验库 `PATTERNS.md` 由「只建空壳」改为熔断首次跃迁写事实骨架：时间 / 环境 / 触发 / 证据
  由引擎填，`教训` 一行留空给模型补。两个入口（`hooks/guard.mjs`、`src/dsh/stopGuard.mjs`）
  收敛到 `src/core/patterns.mjs`，不再各写一份。
- 审计轮转加年龄维度（`AUDIT_MAX_AGE_MS`，默认 30 天）。原判据只看体积：27 天写了 2.76 MB，
  离 5 MB 阈值还差一半，约 45–50 天才轮一次——体积约束磁盘，年龄约束可读性，此前只做了一件。
- fix(audit): 〔影响面：3.3.2〕`audit-writer.mjs` 注释写「只归档、不删除」，代码却在超出 10 份时
  `rmSync` 删除旧档。改为如实描述：只归档活动日志、不删记录，归档保留最近 10 份。
- 对外文档清除「某月某日某人批示「原话」」引用体（28 处），改写成规则 + 日期；
  `docs:lint` 新增 `citation-style` 规则兜底。

### 结构

- `docs-core.mjs` 回到 392 行（阈值 400）：新增的版本断言判据独立成 `tools/lib/docs-version.mjs`，
  没有抬高阈值。
- `real-fixtures` 用例的会话 cwd 改为从文件位置推仓库根。原写死作者本机的
  `E:\DSH\focus-guard-main`：换台机器该路径不存在，整文件闸 stat 失败即无声放行，
  4 条真实样本全变「漏拦」。本地因此永远绿、CI 必红——发布作业正是被它挡住的。
  另有 4 条「本机环境」样本以 `.ai/env-fingerprint.json` 为前提，而那是私有面文件、
  不入版本库；干净 clone 上命令硬校验按设计 fail-open，断言随之失效，现按前提缺失跳过。

## 3.3.2 · 2026-11-02

> 版本号依据：以 `origin/main` 上的 `ENGINE_VERSION` 为准（2026-11-02 定）
> 是 **3.3.1**（`6bf25cb`），本地另有 4 个提交未推 → 下一个补丁位就是 **3.3.2**。
> `3.4.0` / `3.5.0` 是内容里程碑名，按 `VERSION-PLAN.md` 1.1 节的 B 方案只作内部代号，
> 实际仍走 `3.3.x`——「满 10 条才升次版本」与「里程碑」的冲突由此解掉，不再挂着。
> 发布状态：**已推送**——`PUBLISHED_MAX` = 3.3.2，与本段一致。此后的本地改动尚未成段，满批再记。
> 影响面：**不是整段开发期**——`P0-1` 一节修的是 `3.3.1` 发布版里的行为：状态文件直接写 `%TEMP%` 根目录，
> 实测堆到 **11,856 个** `focus-guard-*`、资源管理器打开即卡死。节内 6 条（迁目录 / 保留期 / 随机名独占创建 /
> 目录权限 / 上限判据 / 回收 `.tmp`）已改标 `〔影响面：3.3.1〕`。其余为新增工具（3D 脑 / 关系引擎 / 知识筛选）、
> 治理收口与测试断源，装包用户不跑，属开发期。初版整段写「影响面：开发期」，与上一行「已推送」自相矛盾；
> 2026-11-30 复核更正——段级声明以本节实际受影响的条目为准，不再整段一标了事。

### 缺陷 P0-1 · 临时目录残留

- fix(temp): **状态文件迁出 `%TEMP%` 根目录**〔影响面：3.3.1〕
  - 新增 `src/core/tempPath.mjs` 的 `stateDir()`：默认 `<tmpdir>/focus-guard/`
    `FG_STATE_DIR` 可覆盖——与 `FG_AUDIT_FILE`、`FG_CASE_FILE` 同口径，
    此前唯独状态文件没有覆盖口。
  - 实测 `%TEMP%` 根曾堆 11,856 个 `focus-guard-*`：资源管理器打开即卡死，而 `cleanStaleTemp`
    每次会话启动还要对 1.2 万个匹配项逐个 `statSync`。
- fix(temp): 保留期 30 天 → **7 天**，且只扫自己的子目录〔影响面：3.3.1〕
  - 30 天 × 实测 1700 个/天 = 稳态 5 万个，等于没清。
- fix(temp): **测试断源**——`audit-isolation` 给子进程注入一次性 `FG_STATE_DIR`〔开发期〕
  - 730 个测试原先每个都往系统临时目录写一份且不删，占残留来源的 92%。
- fix(temp): `acceptance` 的 `after` 钩子补 `recursive: true` 与 `RUN` 标记〔开发期〕
  - 原来只删文件不删目录、且 `freshDir()` 名里没有 `RUN`，两个原因叠加 → 每跑一次留 15 个空目录。
- fix(temp): `threat-eval` 评测产物 `exit` 时删除〔开发期〕
- fix(temp): **中间文件改随机名 + 独占创建**〔影响面：3.3.1〕
  - `saveState` 原用 `path.<pid>.tmp`：pid 可预测，同机他人可预置符号链接，`writeFileSync`
    跟随链接改写目标文件（CWE-377 / CWE-59）。改为 6 字节随机名 + `openSync(…, 'wx', 0o600)`
    ——已存在即失败、且不跟随链接，路径无法被预置。
- fix(temp): **状态目录与审计目录权限 0o700**〔影响面：3.3.1〕
  - 状态文件里装的是 `fused` / `rejectedCmds`，即熔断决定的输入；原目录用默认 mode
    （POSIX 上 0o755），落共享 `/tmp` 时同机他人可读。Windows 忽略 mode，无害。
- fix(temp): **清理加上限判据**——`STATE_FILE_CAP = 500`〔影响面：3.3.1〕
  - 前几条全是"按年龄清"，而年龄判据不约束写入量：只要再出现一条"每次测试写一份"的路径，
    7 天窗口照样堆满。上限判据与写入量无关，是唯一能给出稳态上界的东西。当前会话文件豁免淘汰
    （活跃会话若长时间不写状态，光看 mtime 会变成"最旧"，被上限误删等于清空熔断状态）。
- fix(temp): 清理正则补 `.tmp`，回收进程被 kill 留下的中间文件孤儿〔影响面：3.3.1〕
- fix(test): `acceptance` 的「不遗留 .tmp 残片」断言改扫真实落点〔开发期〕
  - 上一批把状态文件迁进 `stateDir()` 后，这条断言仍扫 `tmpdir()` 根，**变成恒真**——
    照绿但什么都不测。属本仓「写了但没连上」的第七例。

### 工具 · 3D 脑（只读，不进判定链路）

> **不计入 fix 计数**——这是新增工具，不是缺陷处理，不参与「满 10 条升次版本」的账。

- feat(tool): `tools/brain.mjs` 把审计摊成一个可旋转的脑〔开发期〕
  - 判据一：**位置 = FNV-1a(实体名) → 分区顶点**。实体不变，位置就不变——每次刷新乱跳的图
    看不出东西在长，那它就只是烟花。
  - 判据二：**解剖位置即语义**。脑干 = 硬约束（条号、deny/熔断/红线），永不遗忘；
    小脑 = 程序性记忆（工具、机械动作），半衰期 180 天；大脑左 = 判据与代码，60 天；
    大脑右 = 叙事与文档，30 天。左右半球按代码/文档自动分边。
  - 判据三：**大小与亮度 = 遗忘曲线**（Ebbinghaus 指数衰减）。强度跨四个数量级，故走对数；
    距上次出现超过半衰期的向灰收敛（封顶 0.6，否则色标会被灰度吃掉）。
  - 判据四：**推断边**——A 与 B 从没在同一行出现过，但结构上有关系就自动连上。
    用 Adamic-Adar：`score(A,B)=Σ 1/ln(2+|N(z)|)`，门槛「共同邻居 ≥2 且 score ≥0.5」。
    共同邻居越热门说明力越弱，`1/ln(度)` 正是把这个衰减掉——所以真正把 A、B 拉到一起的，
    是那些**冷门但两者都碰过**的中间物。
    不用 embedding 的理由：闸门的记忆必须可复算、可解释——要能回答「因为它们共有 3 个中间物，
    其中 2 个很冷门」，而不是「因为向量余弦 0.83」。前者能复跑，后者不能。
    视觉上**事实边画成线、推断边画成雾**（灰蓝、低透明度、可一键关掉），两者必须一眼可分。
    实测 800 条：`pipeline.mjs` 与 `seams.mjs` 从未同现，因 4 个共同中间物被连上。
  - 实测：12,381 条事件（活日志 8,585 + 归档 3,796）→ 258 实体 / 410 事实边 + 800 推断边；
    0 坏行。（分区数随判据演进，见下方「知识筛选」一节的最新值。）
- feat(tool): **增量索引**——事件无界，实体有界〔开发期〕
  - `.focus-guard/brain-index.json`（180 KB），按游标只读新增行；实测第二遍「新增 0 条」。
  - 这是"审计不无限增长"的真正实现：按**强度**修剪而不是按年龄（与 P0-1 同一条判据），
    上限 20,000 实体 / 60,000 边只是最后一道保险。`archive/` 里的原始底稿可以删，记忆不会丢
    ——索引里已有聚合。
  - 附带：`action` 与 `trigger` 同名的 8,075 行（94.5%）不再建孪生节点。
- feat(tool): 皮层网格自算，不引 three.js、不碰 CC BY-SA 数据〔开发期〕
  - `memory-brain` 的皮层数据（`cortex` 目录下的 `.bin`）是 **CC BY-SA 3.0**
    （Anderson Winkler），不与 GPL/AGPL 兼容，不能随包分发。
    这里的 9 万顶点是三个椭球 + 几组正弦褶皱算出来的。
  - 渲染用原生 WebGL1（约 200 行）。本仓 `dependencies: {}` 是唯一的性格，为一张图破例不值得。
  - 产出单文件 HTML（约 200 KB，数据内联），断网可看。
- 验收方式：真截图 + 真点击，不再只靠数学〔开发期〕
  - 此前只能拿假 DOM/假 WebGL 跑一遍验"数值有没有 NaN、投影在不在画面内"——验得了**错**，
    验不了**看不见**。本轮在**仓库外**装 `playwright-core`（复用本机已装的 Edge，5 MB，
    不碰 `dependencies: {}`），用真浏览器截图。
  - 当场抓到两件数学验证永远抓不到的事：① 形状是个球不是脑（纵裂看不见、左右半球分不出）；
    ② **字段撞车**——节点对象里 `x` 既是"证据样本数组"又是"三维横坐标"，`...n` 展开后被坐标
    覆盖，点开实体即 `n.x.map is not a function`。样本字段已改名 `ev`。
- 用法：`npm run brain`（→ `.focus-guard/brain.html`）／`--rebuild`／`--json`

### 工具 · 关系引擎（知识与知识自动连线）

> 同样不计入 fix 计数。

- feat(tool): `tools/lib/brain-relate.mjs` —— 关系是**另一个物种**，单独成文件〔开发期〕
  - `brain-core` 管「记什么」（实体、强度、衰减），这里管「谁跟谁有关」。混在一起，两边都说不清
    自己在算什么。
  - 一条关系由四个信号合成，**每个都能单独复算、单独解释**，详情卡里逐项列出：
    ① 结构（Adamic-Adar）② 统计（PMI）③ 亲缘（共同路径前缀）④ 共活跃（按天直方图余弦）。
  - 为什么不上 embedding：闸门的记忆必须能复跑。上面四项都能拿日志手算，向量余弦不能。
    一条解释不了的关联，等于没有关联。
- fix(tool): **事实边强度改用 PMI**，原始计数会把枢纽变成万能关系〔开发期〕
  - `PMI = log2(w·N / (c_A·c_B))`。原始计数下 `reset-fired`（3,220 次）跟谁都「强相关」——
    它不是跟谁都有关，它只是太常见。PMI 减掉偶然，只留超出预期的部分。
  - 单次撞见（w=1）的 PMI 会因小样本虚高，乘 `min(1, w/3)` 折价。
- fix(tool): **分簇从标签传播改为模块度局部移动**〔开发期〕
  - 标签传播在稠密图上必然塌：实测 258 节点 / 1,210 边，最大簇塞进 145 个成员，
    等于把半个脑涂成一个颜色。改用 Louvain 第一阶段局部移动
    （`ΔQ ∝ w(i→C) − k_i·Σtot_C/(2m)`），确定性靠固定遍历顺序 + 增益相等取小编号。
  - 实测 56 个社区，最大 65（`random-audit`），次之 `evidence-gate` 36 · `deny` 25 ·
    `risk:destructive_api` 20。
- fix(tool): **簇名取簇里最强的成员**，不取目录名〔开发期〕
  - 目录名会把三个簇都叫成 `packages/core/tests`，读者分不出谁是谁。
- fix(tool): 分簇**只用事实边**，不喂推断边〔开发期〕
  - 把 800 条自己推断出来的边也拿去分簇，等于拿猜测去证明猜测。
- fix(tool): **噪音路径在抽取阶段就挡掉**〔开发期〕
  - 437 个实体里 179 个是测试临时文件（`v:TEMP/…`、`AppData/Local/Temp/focus-guard-*`），
    占了半个脑。`NOISE_RE` 在 `entitiesOf` 里过滤，不按文件名猜、只认目录特征。
    过滤后 437 → 258 实体，索引 330 KB → 180 KB。
- feat(tool): 索引升到 **v2**，实体多存一份**按天直方图**〔开发期〕
  - 共活跃信号的原料：稀疏存，只记有事件的那几天。这是「两件从未同现、也不同目录的事，
    如果连续三周一起活跃，那就是有关系」唯一能落地的算法形式。
- 门槛是量出来的，不是拍的〔开发期〕
  - 1.0 只出 27 条，太稀；0.8 → 68、0.6 → 719、0.5 → 951、0.45 → 972。跳变点在 0.6→0.5 之间，
    0.5 正好是「两个共同邻居、各自度数约 50」的位置。取 0.5，上限 800 条。
  - 样例：`CHANGELOG.md ↔ docs/RULES.md` 从未同现，结构 0.03 · 亲缘 0 · 共活跃 0.71 → 0.456
    ——把它俩拉到一起的是「同一段时间一起在动」，不是内容相似。
- 验收方式的教训补一条〔开发期〕
  - 本轮唯一一处「看起来是 bug」的东西（详情卡里「路径结构 0.03」连成一行）实际是
    **测量手段的问题**：脚本读 `textContent`，`<br>` 不会变成换行。真截图一看是正常两行。
    报「某个东西坏了」之前先问一句：我的检测手段能看见它吗。

### 工具 · 知识筛选（分区判据重写）

> 同样不计入 fix 计数。

- fix(tool): **分区判据从「关键词 if 链」改成「先验词表 + 打分 + 可覆盖」**〔开发期〕
  - 旧版是三组硬正则按顺序 if。对着 258 个实体逐个核对，它错在四处：
    `cleanup.mjs`（228 次，最大的文件实体）落在右脑——判据是「路径里有 `src/`」，
    而根目录的 `.mjs` 也是代码；`trigger` 类型根本没有分区分支，22 个全落右脑，
    其中 `high-risk-rm` 出现 **1,729 次**，被当成「叙事」按 30 天半衰期遗忘；
    `grants-swept` 不命中 `sweep`（屈折变化）；新词只能靠改代码。
  - 现在：词表是**数据**，命中算分取最高，同分按硬度（脑干 > 小脑 > 左 > 右）；
    屈折变化靠前缀互含（`denied`→`deny`、`swept`→`sweep`）识别，权重减半；
    多词短语整名命中权重最高（`drop-database` 压过 `drop`）。
- fix(tool): **代码靠扩展名认，不靠目录形状**〔开发期〕
  - `.mjs`/`.py`/`.sh` 放在哪儿都是代码。配置清单（`.json`/`.yml`）单独一档归小脑——
    它既不是叙事，也不是判据逻辑，是「这东西怎么跑」的程序性记忆。
- fix(tool): **触发器是判据的实例，兜底归左脑而不是右脑**〔开发期〕
  - 没命中词表的 `trigger` 按「判据面」算（半衰期 60 天），不按「叙事」算（30 天）。
- feat(tool): **`--unknown`：认不出来就报出来，不硬猜**〔开发期〕
  - 分类器没命中时标 `fallback`，`npm run brain -- --unknown` 按次数列出，并附一条共现建议：
    跟它连得最多的邻居都在哪个区。实测 17 个未命中 / 119 次，补完配置后降到 5 个 / 28 次。
  - 为什么建议只进报告、不自动生效：分区决定位置（位置 = hash → 分区顶点池）。
    让分区随图演化，同一个实体就会今天在左脑、明天在右脑——那就看不出东西在长了。
    **自动学习只配提议，落地必须写进配置，由人拍板。**
- feat(tool): **配置外置 `.focus-guard/brain-config.json`**（不存在即默认值）〔开发期〕
  - `lexicon` 数组**追加**（不替换，否则升级一次就把默认词表丢了）、`rules` 前置
    （人工永远压过机器，连「条号必进脑干」也能被推翻）、`noise` 只做追加、关不掉内置判据。
  - 改配置**立刻生效**：`reclassify()` 每次加载后按当前判据重算所有实体的分区。
    不这么做的话，"灵活"就只对新数据灵活，老实体永远停在旧判据上——那等于没有。
    只改 `r` 不动强度：强度是历史累积，换分区只影响「以后衰减多快」。
- 实测（判据重写后，同一份 12,381 条事件）〔开发期〕
  - 分区：脑干 20 → **41** · 小脑 24 → **57** · 大脑左 94 → **133** · 大脑右 120 → **27**。
  - 右脑少了 93 个，不是「删了知识」，是那些东西本来就不是叙事：`.mjs` 是代码、
    `trigger` 是判据、`package.json` 是配置，此前全被当成故事按 30 天遗忘。
  - 索引版本升 v3（分区判据变了，旧索引里的 `r` 是旧判据算的，必须重算）。

### 工具 · 卷宗相关条目（【六】）

> 同样不计入 fix 计数。

- feat(tool): `npm run brain -- --casefile` 把推断关联写进卷宗【六】〔开发期〕
  - 让卷宗自己长出「相关条目」：查一个东西时先看它跟谁有关，不必把 12,381 条事件从头读一遍。
    每条带四项拆解（结构 / 亲缘 / 共活跃），分数可逐项复算。
  - **默认不写**，要显式 `--casefile`：脑是只读面的工具，卷宗是判定面的文件。
    每次跑脑都顺手改判定面的文件，测试里那条「软记录变化」会被自己的噪音淹掉，
    「只读审计」这条边界也就名存实亡。
  - 已排除「两边都是盘符绝对路径」的条目（同目录同批产生的探针，关联是自明的），
    把位置让给本仓内的关联。

### 债务偿还（棘轮）

- fix(tool): 可达闭包 BFS 收成一份 `lib/reach.mjs`〔开发期〕
  - `health-core.mjs` 与 `import-graph.mjs` 各有一份逐字相同 12 行的
    `closure` / `reachFrom`。两份实现必然分叉——本仓栽过一次（`stripLiterals` 各写一份，
    其中一份漏了正则字面量，把 398 行的函数抹成 0）。
  - 重复块 27 → **25**（棘轮要求每版至少还 1 条，本版还 2 条）。结构异味 8 条不变。
  - 顺带：`brain-core.mjs` 拆出 `lib/brain-regions.mjs`（分区与筛选），
    从 464 行回到 319 行——它本来是第 9 条结构异味，是这次改动自己涨出来的，自己还掉。

### 工具 · 3D 脑（解剖修正）

> 同样不计入 fix 计数。这一节全部来自用户一句评价：「小脑像一个长在脑子上的肿瘤，
> 接一个管子，左脑和右脑中间像东非大裂谷」。三条都说对了，是解剖错了，不是风格问题。

- fix(tool): **纵裂从「掰开两半球」改成一条窄而浅的沟**〔开发期〕
  - 旧实现把 `|x|<0.15` 的点整体外推 `0.125`——等于把两个半球掰开。
  - 真实纵裂宽约 3mm（相对脑宽 0.02），深约半球高的 1/3，底面由胼胝体连着，**沟到不了底**。
    现在：高斯 σ=0.04、位移 0.03，且只在上半部生效（`y<-0.16` 逐渐合拢）。
- fix(tool): **小脑从「外挂橙球」改成嵌进枕叶下方的扁宽叶**〔开发期〕
  - 旧版是 0.40×0.25×0.33 的孤立椭球，悬在脑干后面、亮橙色。
  - 现在：0.75×0.37×0.48 的扁宽椭球，上缘埋进大脑底面（小脑幕下）；
    加**蚓部**（中线凹陷）与 **folia**（沿前后的密集横纹，小脑最好认的特征）；颜色压暗压灰。
- fix(tool): **脑干从「等径输液管」改成中脑 → 脑桥 → 延髓**〔开发期〕
  - 旧版是一根半径 0.085 均匀变细的直管，吊在正中。
  - 现在：脑桥处向前膨出（r 0.058 → 0.098），延髓渐细；整体在小脑**前方**并略前倾。
- fix(tool): **底面做成平底，不再是尖锥**〔开发期〕
  - 只把 y 往上抬、不动 x，会把椭球极点压成尖锥——正面看是心形，不是脑子。
    改成按该高度的**截面半径**缩放，得到颅底那样的平底。
- fix(tool): 比例改按真实人脑取〔开发期〕
  - 前后长 167 / 左右宽 140 / 单半球高 93 → `0.86 : 0.68 : 1.00`。
    旧版 `0.94 : 0.82 : 1.06` 太「高」，所以看着像个球而不是脑子。
- fix(tool): **表面不再出现同心环**〔开发期〕
  - fib 螺旋在椭球缩放后会显出一圈圈纹理（俯视像洋葱）。点加 ±0.006 抖动
    （约为点间距的 0.8 倍），并把脑回相位随 y、z 漂移，打散规则性。
- 验收：三视图真截图（front / side / top）〔开发期〕
  - 上一轮只截了斜后方一张，纵裂、小脑、脑干三者互相遮挡，正好把三个问题全挡住。

### 工具 · 3D 脑（视觉门控）

> 同样不计入 fix 计数。上一节靠「我肉眼看截图」，这一节把「像不像」变成可复算的数字。

- feat(tool): 采用 `img2threejs` 的**质量门控**（Apache-2.0，装在仓库外）〔开发期〕
  - 它的主张是「不让 AI 盲写公式」：先有参考图，再渲染、比对、修正。本轮缺的正是这个。
  - 只借方法，不引依赖：门控脚本用 `playwright-core` + 本机 Edge，本仓 `dependencies: {}` 不动。
- feat(tool): `gate.mjs` —— 剪影 IoU + 极坐标轮廓差 + 叠图〔开发期〕
  - 参考图（生成的一张侧面解剖图）→ 亮度阈值 + 膨胀 → 剪影；我的渲染同法；
    两者按高度归一化后算 IoU，并输出「红=参考、绿=我、黄=重合」的叠图。
  - 叠图是关键：数字只告诉你差多少，叠图告诉你**差在哪**。
- fix(tool): **先修测量，再修模型**——头三次读数全是假的〔开发期〕
  - ① 相机 `dist=2.6` 时脑溢出画面，bbox 被图像边界截断，IoU 0.517 是假的；
    ② 截图没隐藏左上角面板，UI 被算进剪影；③ 点云有缝，膨胀半径 3px 填不满，
    量到的是「点够不够密」而不是「形状像不像」。膨胀改 9px 后真实基线只有 **0.30**。
  - 这就是「测量工具本身必须先被测量」的第四次应验。
- fix(tool): 按叠图定位改了三处，全部是**形状**不是比例〔开发期〕
  - **去掉「平底」**：为了颅底平而按截面半径裁切，侧看成一整块宽盘，下半部全是多余。
    参考的脑底部是收窄的，只有颞叶下缘 + 小脑 + 脑干。
  - 半轴 `0.86:0.68:1.00` → `0.78:0.96:1.00`：旧值前后长:上下高 = 1.47，太扁。
  - 脑干从 0.52 缩到 0.32：参考里脑干只占脑高约 1/5，旧版占 1/3，把整体高度撑大了。
- 实测：剪影 IoU **0.30 → 0.544**，宽高比 1.069（参考 1.046）〔开发期〕
  - 半轴支持 `?ax=&ay=&az=` 覆盖，是给门控做参数搜索用的；不传就是默认值。
  - 数字只对「侧面剪影」负责。它证明的是轮廓吻合，不是沟回真实——那要靠正面/俯视参考图。

### 工具 · 3D 脑（重画）

> 不计入 fix 计数。上一节把 IoU 提到 0.544，用户看完说「更加丑了，而且性能完全是
> 让显卡硬算的」。两条都对，而且同源：**我优化的是指标，不是东西**。

- fix(tool): 半轴退回解剖值 `0.84 : 0.56 : 1.00`〔开发期〕
  - 上一版为了凑侧面剪影的高度，把 y 拉到 0.96 而 x 只有 0.78——**脑子比宽还高**。
    真人脑 167:140:93，宽度永远大于高度。这是「竖着的鸡蛋」的全部原因。
  - 错在**把高度算在大脑头上**：侧脸之所以接近 1.3:1，是因为脑干垂在下面。
  - 教训：IoU 涨了不等于好看。**参考图本身也要被怀疑**——那张是我用 ImageGen 生成的，
    拿一张幻觉当基准去优化，只会把东西优化到更像幻觉。
- fix(tool): 关掉加法混合与「关深度测试」，皮层改为**不透明 + 写深度**〔开发期〕
  - 旧版每一条视线要穿过 100 层点，8.4 万点叠出来是一团雾——看到的是点云的统计，不是表面。
  - 深度一开只画看得见的那一面，填充率掉一个数量级，形也立起来了。
- fix(tool): 不再每帧 `getAttribLocation` / `getUniformLocation`〔开发期〕
  - 那是字符串查表，一帧 17 次、60 帧 1000+ 次。改为链接后取一次存起来。
- fix(tool): 静止时一帧都不算；DPR 上限 1.75，连续掉帧自动降 1；帧时间显示在 HUD〔开发期〕
  - 旧版画面一动不动 GPU 照样满载，那才是「让显卡硬算」最直白的样子。
  - 性能不靠口头保证：底部常驻 `xx ms/帧 @ Nx`。
- fix(tool): 沟回从「正弦叠加」改成**三维值噪声的等值线**〔开发期〕
  - 正弦有主方向，叠几条就出几套平行长脊，侧看是一条切了花刀的面包；
    直接拿噪声当高度则是**一块块黑斑**（像石头上的苔痕）。
  - 正解是取噪声等值线附近的一个窄带当沟底：沟是**线**，不是块。
    几何位移只留很小一点——位移大了会把点云撑出缝，露出背景成黑洞。
- fix(tool): 去掉「平底」裁切；加颞叶下垂、小脑后移、顶点压平、枕侧略高〔开发期〕
  - 平底裁切时极点附近 `cut/rr` 顶到上限 2.2，底部撑出一圈裙边，侧看是一张飞碟，
    把小脑和脑干全盖住。真实颅底不是平盘，是颞叶下缘 + 小脑 + 脑干凑出来的。
- fix(tool): 关系边改为**只在选中实体时**画，且关深度测试当覆盖层〔开发期〕
  - 边是关系不是几何：A 与 B 同现过，不代表它们之间有一根结构。
    1210 条穿过脑内部的弦铺满屏幕就是「蜘蛛网 / 裂纹玻璃」。
- fix(tool): 节点沿表面法线外推、按区域缩尺寸〔开发期〕
  - 随机方向有一半落进皮层，深度一开全被埋掉；脑干半径只有大脑 1/8，
    同一套大小贴上去就是一颗亮瘤子。
- 验收：交互复测通过（点击命中实体、卡片显示分区理由、连接线可见、无 pageerror）〔开发期〕
  - 未做到：**正面/俯视参考图仍未补**，纵裂与脑形没有经过门控；这一版靠肉眼判断。
  - 未做到：从「椭球 + 噪声」里拿不到真正的解剖细节（颞极、枕前切迹、中央沟）。
    要真像，得引入一份 CC0 的脑表面网格——那是依赖与许可决定，得用户批。

### 工具 · 3D 脑（拆掉实体脑）

> 不计入 fix 计数。上一节交付后用户问：「难道不是由记忆节点构成脑状吗？为什么搞出实体脑？」
> 这一问问在根上——**我把主次搞反了**：脑不该是个容器，脑就是里面那些东西。

- fix(tool): **删掉整个皮层网格**，不再画任何实体脑〔开发期〕
  - 上一版花了两轮做三角网格（33,227 顶点 / 65,376 面），做得越像，越错：
    用户要的不是一颗解剖模型，是「记忆长成的形状」。
  - 连带删掉：表面着色器、法线累加、索引缓冲、深度测试——一共约 120 行。
- fix(tool): 形状改由**表面采样点 + 记忆影响场**撑出来〔开发期〕
  - 先在脑的表面上撒点（这是「可能长东西的地方」），每个点再算离最近的实体
    有多近、那个实体多重：**近就亮，远就几乎不亮**。轮廓由点撑住，内容由记忆点亮。
  - 试过「每个实体撒一团」：258 个实体摊在一个脑那么大的面上，团与团之间全是空档，
    出来是一堆葡萄。258 个点撑不出一个脑——这不是调参能解决的，是数量级不够。
- fix(tool): 强度改为**分区内归一**，不是全局归一〔开发期〕
  - 全局归一的话，小脑和脑干（9783 / 8805 次）最强节点把 k 顶到 1，
    大脑最强的只有 0.5，整块大脑被压成一层暗雾。
  - 跨区比强度本来就没意义：小脑里最强的工具调用和左脑里最强的判据不是同一量纲。
- 验收：26,600 个场点 + 258 个实体点；点击命中、卡片、连接线、无 pageerror〔开发期〕
  - 15.8 ms/帧（headless 软件渲染，真实 GPU 约 2–3 ms）。
  - 未做到：小脑与脑干因为提及次数高一个数量级，仍然是画面里最亮的两团。
    这是真实分布，不是渲染错误——但看着确实压过大脑。

### 工具 · 3D 脑（记忆不是足迹）

> 不计入 fix 计数。上一节交付后用户问：「真正的文件内容记忆呢？某某工具怎么执行，
> 某某函数调用？踩过的坑，人格画像呢，use.md 培养呢，这样怎么训练情感」
> ——**这一问问在根上：脑记的是名字，不是内容。**

- fix(tool): 脑里的 `docs/RULES.md` 指向一个**不存在的路径**〔开发期〕
  - 真实位置是 `packages/core/docs/RULES.md`。日志里 85 次提到旧路径，脑就照着记了。
  - 这不是笔误，是判据的必然结果：**只记名字的东西，永远不知道自己记错了**。
    内容在哪儿、搬没搬、还成不成立，它一概不知道。
- feat(tool): 新增**文档源**，六份文档 → 349 块记忆〔开发期〕
  - `self-improvement/memory/lessons.md`（踩过的坑，带 ttl/imp/vfy）、`methods.md`
    （某某工具怎么执行）、`facts.md`（人格偏好）、`.ai/notes/USER-prefs-draft.md`
    （USER.md 草稿）、`packages/core/docs/RULES.md`（497 行法条）、`CHANGELOG.md`。
  - 结果：法条 88 · 坑 244 · 方法 2 · 偏好 15。**每一块是能独立读懂的一段**，
    不是一行日志、不是一个文件名。
  - 切块判据是「一块 = 一个意思」，所以每份文档有自己的起始正则：法条按「第X条」，
    坑/方法/偏好按 `- [` 行，USER 草稿按 `§ `，CHANGELOG 按 `- fix(...)`。
- fix(tool): 分区由**来源文档**决定，不由标题文字猜〔开发期〕
  - 法条→脑干（硬约束）、坑→左脑（判据面）、方法→小脑（程序性记忆）、偏好→右脑。
  - 拿词表去跑「第43条 未经调查取证即改文件」这种长标题只会落到兜底，分区就成噪音。
- feat(tool): 卡片直接显示**正文**，并标明出处与类别〔开发期〕
  - 点开一块记忆看到的是「脑干 · 记忆 · 法条 · packages/core/docs/RULES.md」+ 条文全文，
    不再是「出现 85 次 · 强度 0.09」。前者是记忆，后者是足迹。
- fix(tool): 记忆按类别分色（法条金 / 坑橙 / 方法青 / 偏好粉），图例各自计数〔开发期〕
  - 349 个白点糊成一片时，看不出「我知道的东西里法条和坑各占多少」。
- fix(tool): 字段 `k` 撞车——视图里 `k` 是强度归一值，kind 也叫 `k` 就被覆盖了〔开发期〕
  - 症状是卡片上类别显示成 `0.7967684441888273`。改叫 `kd`，并写进注释。
  - 这是同一类错误的**第二次**（上次是 `x` 既是证据数组又是横坐标）。展开运算符不查重。
- feat(tool): 加 `?debug=1` 测试缝，露出节点表与 `showCard`〔开发期〕
  - 点只有 3 像素，网格扫描命中率极低；界面验证只能靠真点击，否则等于没验。
  - 不传参数时什么都不挂，正常打开与原来一致。
- 验收：559 实体（记忆 349 + 日志 210）/ 1181 边；索引 414 KB〔开发期〕
  - 四类记忆卡片逐一验证：法条、坑、方法、偏好各点开一次，正文与出处都对，无 pageerror。
  - 19.8 ms/帧（headless 软件渲染）。2 个切块用例 + 14 个脑数据层用例全绿。
  - **未做到**：记忆块之间还没有边。`deny` 和它依据的那条法条该连起来，现在连不上——
    日志里没有「依据第X条」这个字段，只能靠共现猜，那就不是事实边了。
  - **未做到**：`use.md` 培养（写回 USER.md）不在本轮。现在只读不写，
    写回要接 hermes 的注入路径，那条路至今未验证（草稿里记着 `review-output chars:0`）。

### 工具 · 3D 脑（心跳不是知识）

> 不计入 fix 计数。上一节交付后用户两连问：
> ① 「为什么无聊的第 xx 次审计，也要记？难道是 library 的东西很少吗？」
> ② 「3条 残留(已清理): fused readSet=21 / 第 35 次写操作全量审计 —— 这种记得干嘛？难道是里程碑？」
> 两问都问在同一个地方：**我把"出现次数"当成了"重要度"**。

- fix(tool): **没有对象的动作不再进脑**〔开发期〕
  - 旧版把每条日志的 `action` / `tool` / `trigger` 无条件建成实体。实测 12,721 次提及里
    `reset-fired` 3,220 次、`residue-check` 2,940 次，两个机械动作占掉 48%——而它们的内容是
    `prompt:有 kw=10 budget=10 eff=0`，每回合一次，**同一件事在重复发生，不是新知识**。
  - 代价很具体：真实文件实体 166 个、最高只有 228 次（`cleanup.mjs`），全被压成暗雾。
    所以判据改成「**动词不是名词**」：动作只有作用在某个对象（文件、条号、小节）上才值得记，
    不指认任何对象的动作只是一次脉搏，该留在 `AUDIT.log` 里。
- fix(tool): 强度不再按次数算，改成**见过几种不同的样子**〔开发期〕
  - 第一版改「按天折叠」，用户仍然问「难道是里程碑？」——他问得对，「活跃 16 天」和
    「很重要」不是一回事。真相是这份日志 **8,585 行只有 622 种不同的样子**：
    `residue-check` 2,940 行 = 3 种，`random-audit` 181 行 = 1 种，`handover-inspect` 79 行 = 1 种。
    **提及次数量的不是重要度，是重复度。**
  - 新判据 `s = 种数 × √(种数 / 次数)`：每次都新 → 退回计数；翻来覆去同一句 → 趋近 0。
    连续过渡，没有「多少次算例行」这种拍脑袋的线。
  - 「同一种样子」= 抹掉三样东西后的骨架：**对象**（路径、条号、小节——它们各自有实体，
    再数一遍是双重计数）、**数字**（`readSet=5` 和 `readSet=1` 是同一件事的两个读数）、
    **`key=value` 整对**（参数名不是内容）。只存 32 位哈希，不存原文，索引没胖。
  - `c`（原始次数）与 `h`（按天直方图）不动：PMI 的分母要真实频次，共活跃要真实形状。
  - 卡片上也把话说明白：`出现 2,940 次　其中 3 种不同的样子　强度 0.09`——
    只说「2,940 次」，读的人就会当成 2,940 件重要的事。
- 实测：12,721 → 7,311 次提及；255 → 210 实体；索引版本 3 → 4 → 5（旧索引必须重建）〔开发期〕
  - 榜首变成 `evidence-gate`(11.1) / `deny`(10.9) / `第48条`(7.0)，
    以及 `subagent-spawn`(7.0)、`tests/acceptance.test.mjs`(4.5)——内容真的在变。
  - 例行沉底：`handover-inspect` 0.092、`第36条` 0.092、`rules-registered` 0.085、
    `cleanup.mjs` 0.066、`第42条` 0.14。**例行与真事差 168 倍**，不用另设过滤，它们自己就沉了。
- fix(tool): 场点**按表面积分配**，不再按器官大小随手拍〔开发期〕
  - 旧版大脑 11000 / 小脑 3200 / 脑干 1600，可小脑表面积只有半球的 1/21——点密度高 6 倍，
    加法混合后整块小脑糊成一盏灯。**「谁亮」该由记忆强度决定，不该由点数配额决定。**
- fix(tool): 场的点**开深度测试**，只有最近一层留下〔开发期〕
  - 不测深度时前后两层点叠加成一张透明的皮，亮暗是两面的和，怎么打光都是一张平的雾。
    实体点仍关深度走加法——它们是浮在上面的标记，不该被自己的体积吃掉。
- fix(tool): 点云也能打光——**法线不必靠面算**〔开发期〕
  - 表面是参数方程，椭球梯度 `(x/a², y/b², z/c²)` 就是法线，一个点自己就知道朝哪儿。
    有光才有体积，没有它 6.8 万个点只是同一团均匀的雾。
  - 沟回同理：三维噪声的**等值线窄带**当沟底，既压暗也往里压 5%。压多了会撑出缝露背景成黑洞。
- 验收：点击命中、卡片、连接线、无 pageerror；14 个脑数据层用例全绿〔开发期〕
  - 17.9 ms/帧（headless 软件渲染，真实 GPU 约 2–3 ms）。静止不重绘仍然有效。
  - **未做到**：轮廓仍是一个椭圆。人脑侧视的剪影本来就近似椭圆——「气球感」的真正来源是
    表面没有可读的沟回，不是轮廓。当前沟回只是细纹理，离解剖级中央沟/外侧裂还差得远。
    要真像，得引入一份 CC0 脑表面网格；那是依赖与许可决定，得用户批。
  - **未做到**：强度改成「种数」后，整个脑变成一片均匀的星点——因为记忆本来就分散。
    上一版那种"小脑一盏灯"反而是错的。这一版没有明暗层次，但它诚实。

### 工具 · 3D 脑（密度、权重、关联）

> 不计入 fix 计数。上一节交付后用户一句话四条批：「额，密度太大了吧，没有权重吗？
> 还有关联算法，文本格式，都要进一步更改」
> ——四条里三条是内容保真，一条是表示法；**上节那条「未做到：记忆块之间还没有边」
> 就是这里的第一条**。

- fix(tool): 关联算法重做——**记忆之间的关系不经过日志**〔开发期〕
  - 上一版只连「记忆 → 日志实体」。实跑 356 块里只有 41 块连上边，423 次提及落空：
    其中 304 次是日志从没碰过的路径，119 次是**各条自己的条号**。88% 的记忆是孤岛。
  - 判据错在拿日志当中介：日志记的是「我碰过什么」，而两条法条之间、两个坑之间的关系，
    本来就不经过日志。现在分三类边，各连各的：
    `trace` 记忆↔日志（锚点）、`ref` 记忆↔记忆（提到同一条法条）、
    `share` 记忆↔记忆（共享一个**冷门**对象，2~4 块提到才算）。
  - 自指不算关系：「第三条 照第一条办理」是一条 ref；「第一条」提到自己的条号是它的名字。
  - 结果：有边的记忆块 41 → 119，平均度 2.73。**仍有 244 块无连接**，它们既不提文件也不提
    条号——那类关联只能靠语义，我没有语义模型，不编。
- fix(tool): 权重被遗忘曲线衰减，`imp 9` 的偏好块在闸门 8 时整类消失〔开发期〕
  - `snapshot` 对所有实体套 `decayTo`。可 `s` 对足迹是「强度」（越久没提越淡，对的），
    对记忆块是**人给的 imp**，是绝对刻度——一条法条不会因为写下三个月就不算数。
  - 症状：右脑半衰期 30d，`imp 9` 被衰减到 6.1。衰减曲线把「权重」偷换成了「新鲜度」。
- fix(tool): 两套量纲混在一个归一里——`imp 8` 的法条和一条碎日志一样大〔开发期〕
  - 足迹的 `s` 是种数公式（0.06~11），记忆的 `s` 是 imp（3~9）。同用 `log1p/区内最大`
    归一，法条只拿到 0.27。「没有权重」的观感就是这么来的。记忆块直接 `imp/9`。
- feat(tool): **权重决定径向深度**——imp 9 贴皮层表面，imp 3 沉进深处〔开发期〕
  - 一条判据同时答两个问题：密度（轻的退到里面，表面只剩重的）与权重（权重变成可见的深度）。
  - 光照另算 `fk = 0.45 × st`：记忆 363 块、足迹 210 个，两套 k 直接混进光照会整片发白，
    记忆把足迹吞了。
- feat(tool): 加**记忆目录**面板——同一份数据的第二种表示〔开发期〕
  - 点云答「在哪」，目录答「是什么、谁更重」。按类别→权重→文档内序号排，
    所以法条是第一条往下走，不按字符串序（那样「第八十八条」会跑到「第八十二条」前面）。
  - 点闸门后面的条目，闸门自动放到它那一档——**能看见才谈得上查看**。
- feat(tool): 加**权重闸门**（3/6/7/8/9，默认 6）〔开发期〕
  - 573 → 315 个可见点。默认砍掉的 258 条几乎全是 CHANGELOG 条目，`imp 3` 是**我给的
    类别默认值**，不是人标的——所以摆在按钮上，不藏在代码里。
  - 图例数字改成「可见 / 总数」：写着「坑 251」而屏幕上只有 1 个橙点，人会以为渲染坏了。
- fix(tool): 作废的条目不画——`facts.md` 里有条旧口径挂着 `{invalid:…}`〔开发期〕
  - 那是被后续批示推翻的许可证说法。把它当记忆读出来，就是把「已改掉的规矩」当现行规矩。
  - 重建输出报「跳过作废 1 条」，不静默丢。
- fix(tool): 卡片元信息从「这是一块记忆本身，不是它的足迹」改成实答〔开发期〕
  - 现在写「权重 8/9　类别默认值，无人标注 / 2026-11-01　法条　互引 1」。
    `imp` 是人给的还是我猜的必须分开——否则我猜的 8 分冒充用户定的 8 分。
- 验收：573 实体（记忆 363 + 日志 210）/ 1370 边；索引 451 KB〔开发期〕
  - 关联：痕迹 53 · 互引 27 · 同题 110，落空 314 处（如实报，不藏）。
  - 四类卡片逐一验过；`?debug=1` 下 `setGate` / `visible` / `memList` 可查同一份渲染数据。
  - 4 个记忆文档用例（新增关联与作废两条）+ 14 个脑数据层用例全绿。
  - **未做到**：`deny` 与它依据的那条法条仍连不上。日志里没有「依据第X条」字段，
    只能靠共现猜，那就不是事实边——这一条和上节一样，仍然空着。

### 工具 · 3D 脑（重新像脑）

> 不计入 fix 计数。上一节交付后用户一句：「怎么又开始不像脑了」。
> **"又"字是对的**——上节自己就写着「整个脑变成一片均匀的星点」，那是个没解决的问题，
> 不是新出现的故障。这次追到四个机制，都不是调参。

- fix(tool): 场光**不看闸门**——藏起来的 258 块记忆仍在照亮皮层〔开发期〕
  - `FIELD` 按 `n.fk` 算每个场点的亮度，从头到尾没问过这个节点画不画。
    闸门把它 alpha 置 0，它照样在发光。258 个点铺满皮层，把明暗差**均匀垫高**，
    而脑之所以像脑，靠的正是"有的地方亮、有的地方暗"。垫平之后只剩一团雾。
  - 改法：`FIELD` 只算位置和最近 6 个邻居（7 万点 × 573 节点，算一次），
    亮度切闸门时现算（`refillField`）。**关掉的节点算权重 0，不是"画淡一点"。**
- fix(tool): **节点自己不受光**——315 个亮度均匀的实心球把场光的层次全盖住〔开发期〕
  - 场点云按法线打光（近亮远暗），节点却是纯 `fade`。形状是全体点的明暗一起说的，
    有一个物种不参与，它就说不成。给节点补径向法线，乘 `lit = 0.42 + 0.58·dot^0.8`。
  - 下限 0.42：背面的点要暗，但不能暗到点不中——它还是个可点的实体。
- fix(tool): 亮度公式的常数底 0.22 太厚、指数 0.85 方向反了〔开发期〕
  - 0.22 是**每个点**的底，7 万个点铺一层，叠出来是一层均匀的雾。
  - 指数 0.85 会抬小值，于是"有点记忆"和"没记忆"一样亮。改成线性 `0.085 + 0.92·inf`：
    **亮度严格正比于记忆强度，明暗才分得开。**
- fix(tool): 记忆只按权重定径向，88 条法条全挤在 0.04 厚的球壳上〔开发期〕
  - 权重相同的块落在同一个壳层 → 脑干一团过曝的黄斑，比周围亮一个数量级。
    加 `0.14·u` 铺开：imp 8 落在 0.82~0.96，是一簇不是一块。权重决定**平均**深度不变。
- 试过但**不对**，记下来免得下次再试：把单点 alpha 压到 0.06，想靠 35 层累积出体积感。
  - 实测有效叠加只有约 3 层，整片直接黑掉。**层数要量，不能按几何推。**
- 验收：577 实体（记忆 367，含本节自身 4 块）/ 1370 边；18.9 ms/帧〔开发期〕
  - 闸门 6 → 315 个可见点；切闸门重算场光一次约 42 万次循环，无卡顿、无 pageerror。
  - 记忆目录、四类卡片、关联边全部复验通过。
  - **未做到**：沟回仍是三层噪声的等值带，不是真实脑表面网格。要真像，
    得引一份 CC0 脑表面网格——那是依赖与许可决定，得用户批（与「视觉门控」那节同一句话）。

### 工具 · 版本号单点

> 同样不计入 fix 计数。

- feat(tool): `tools/version.mjs` —— 一处改动，九处跟随〔开发期〕
  - 此前版本号散在 **9 个地方**（7 个清单 + `ENGINE_VERSION` + CHANGELOG 最新段），每次发版
    靠手工同步 7 次。`docs-lint` 只负责事后喊「你们不一样」——它是**比对器**，不是**写入器**；
    比对器能抓住错误，抓不住「忘了改」本身。
  - 唯一真源 = `ENGINE_VERSION`，依据是 `ARCHITECTURE.md` 已写死的那句「版本以 `ENGINE_VERSION`
    为准，代码即事实」；其余 7 个清单是宿主与发布面的**副本**，只能由工具写。
  - `--set X`：写 7 个清单 + `ENGINE_VERSION` + 在 CHANGELOG 顶部插入 `## X · 日期` 标题段
    （正文留一行「待填」，工具不代笔）。实测 9 文件各改 1 行，无格式噪音。
  - 写 JSON 时保留原行尾：本仓清单是 CRLF，`JSON.stringify` 吐 LF，写一次就在 `git status`
    里留一条假记录而 `git diff` 是空的——噪音会训练人忽略 status。
  - 自检：本文件的清单与 `tools/lib/docs-core.mjs` 的 `VERSION_FILES` 必须同源，不同源即 exit 1。
- 用法：`npm run version:check`／`npm run version:set -- 3.4.0`（加 `--dry` 可演练）
- 首次实战：本版 `3.3.1 → 3.3.2`〔开发期〕
  - 一条命令改完 8 个文件 + 认下 CHANGELOG 段标题，九处一致；无格式噪音、无 CRLF 假记录。
  - 定版依据不再是「感觉该发版了」，而是可复算的事实：`origin/main` 的 `ENGINE_VERSION`
    是 3.3.1（`6bf25cb`），本地 4 个提交未推 → 下一个补丁位 3.3.2。

### 工具 · 3D 脑（星空、空态、私有面）

> 不计入 fix 计数。上一节交付后用户：「背景可以做点星空或者宇宙的，请参考社区代码，
> 验证可靠性，另外测试这个项目刚被下载时没有记忆时会怎么样，
> 以及我自己开发时的记忆会不会被下载过去」。

- feat(tool): 背景星空——6000 点球壳 + 240 点聚成三团星云〔开发期〕
  - 参考 three.js 官方 `webgl_points_sprites`，**两处明确不照抄**：
    位置用立方体均匀（`rand()*2000-1000`），角落比面心远 √3 倍，星空会角落更密——改球壳
    `φ = acos(2v-1)`（写成 `v·π` 也不对，两极会堆积）；亮度用均匀随机，撒出来像撒盐——改
    幂律 `m = rand()^3.4`，只有约 4% 拿到 0.7 以上亮度，才有一等星二等星的区别。
  - 星云靠**聚集**不靠数量：90 个均匀大暗点叠起来只是一层灰。240 点按高斯聚成三团，
    三团按 120° 分开——相机在绕转，只堆一坨的话转到背面就没了。
  - 复用的是那一组状态：`SRC_ALPHA, ONE` + 关深度 + 先画。`?stars=0` 关掉星空，
    **不是用户开关，是性能 A/B 的对照臂**。
- 验收（性能）：交替 A/B 3 轮 × 2 次，有星空中位 **29.4 ms**、无星空 **28.2 ms** → 开销 **+1.2 ms（4%）**
  - 绝对值不可信：同一份代码先后读出过 18.9 / 28 / 45 ms 三个值。**只有同时刻的差值可信**，
    所以测法是交替跑，不是先跑 A 再跑 B——先跑 A 再跑 B 会把温度、GC、后台编译的漂移算进来。
- fix(tool): 首次下载时脑几乎全黑——底不该是常数〔开发期〕
  - 干净副本（排除 `.git` / `.focus-guard` / `self-improvement` / `.ai` /
    `.workbuddy-ai` / `node_modules` / `archify` / `HANDOFF.md`）——
    0 个足迹实体，每个场点 `inf = 0`，只剩常数底 `0.085` → 一片黑，新人第一眼会以为装坏了。
  - 底改成跟记忆密度走：`0.085 + 0.50·max(0, 1 - mean(inf)/0.08)`。有记忆时 `mean` 远超 0.08，
    退化成常数、与原来一致；空态时底升到 0.585，**形状由沟回 + 法线光照撑住，不靠记忆点亮**。
  - 这是空态问题，不是审美问题：一个工具在「刚装」和「用了三个月」两个状态下差到像两个东西，
    说明它的默认状态没设计过。
- fix(tool): 输出把「配置里有几份文档」当成了「实读了几份」〔开发期〕
  - `DOC_SOURCES.length` 恒为 6，干净副本只有 2 份存在，界面照写「来自 6 份文档」。
    `readDocs` 改记 `stats.found/missing`，输出「实读 N 份，缺 M 份（属私有面，随使用自己长）」。
  - 同一处空态还有一条假信息：日期范围 `2026-11-01 → 2026-11-02` 来自**文档条目的 mtime**，
    跟「事件」没关系。第一次改判据用 `from ? ... : ...` **没用**——`from` 来自全部节点
    （含记忆块），永远非空；改用 `idx.seen`。
- fix(tool): 工具在，入口不在——`npm run brain` 没注册、README 零提及〔开发期〕
  - `brain.mjs` 注释写着「`npm run brain` 手动跑一次」，`package.json` 里没有这条 script；
    `grep -n "brain\|3D 脑" README.md` 零命中。**别人 clone 下来根本不知道有这个东西**，
    于是「首次下载是空的」这件事连入口都不成立。
  - 补 script + README 一节：跑什么、产出在哪、首次为空属正常、`?stars=0` 是 A/B 不是用户开关。

### 私有面 · 发布泄漏实测

> 用户：「我自己开发时的记忆会不会被下载过去」。三条都是跑出来的，不是「应该不会」。

- 实测（`privacy:gate` 之外的手工复核）：
  - `git check-ignore`：`.focus-guard/`（`.git/info/exclude:10`）、`.ai/`（`:11`）、
    `self-improvement/`（`:14`）全部命中。
  - `git ls-files`：三条私有路径**零跟踪**，历史里也没有。
  - `npm pack`（`packages/core`）：**153 文件 / 574.5 kB**，无私有面
    （`.focus-guard` / `self-improvement` / `AUDIT` 一个都没有）。
- 私有面记在 `.git/info/exclude` 而不是 `.gitignore`：后者进版本库、是公开的，
  在里面点名一条就等于对外宣告「我有这么一类私有数据」——内容看不到，分类全暴露。
  代价是不随仓库走，换机器 clone 后要 `privacy-guard --install` 重装，这已经有守卫盯着。
- fix(doc): 本文件里一条本机绝对路径（`E:/DSH/_install/*.mjs`）已删〔开发期〕
  - **核准过的事实**：`git show origin/main:CHANGELOG.md | grep E:/DSH/_install` 零命中，
    引入它的提交 `e72b79e` 也不在任何远端分支上——**这条没推出去**。
    先前的说法（"已进公开版本库"）是错的，以本条为准。
  - 真正公开的是另一批：`E:/DSH/...` 在 `origin/main` 的 10 个文件里（`docs/HANDOFF-*.md`、
    `tools/bench-ab.mjs` 等的兜底默认值），也随 npm 包发出去。已记入「未完成」。
  - 描述的是同一件事，删掉路径不影响可读性。**发布物里的绝对路径就是环境指纹**，
    留着等于告诉别人这个仓库是在哪台机器上写的。

### 工具 · 3D 脑（恒星、银河、黑洞）

> 不计入 fix 计数。用户：「最开始的那版星空我喜欢，坑？新下载的为什么会有坑？
> 这个是每个人应该从 0 开始啊除了法条……另外背景可以做恒星，黑洞等宇宙奇观」。

- fix(tool): 星点尺寸回到第一版——上一版压到 0.0045，投影不到 1 像素〔开发期〕
  - 那不是"克制的星空"，那是没有星空。该克制的是**亮度分布**（幂律），不是**可见性**。
  - 现 0.010~0.060（投影 1.5~9 像素 @dpr1），亮度走幂律 `rand()^3.6`——
    指数拉到 3.6、地板压到 0.05：**悬殊才是星空**，一层亮度均匀的灰点只是噪点。
- fix(tool): 三团"星云"读起来像污渍——这就是用户说的「坑」〔开发期〕
  - 均匀撒的大暗点叠出来只是一层灰，形状不受控，看起来像屏幕脏了。
    换成**银河带**（沿大圆密集撒点、纬度方向高斯收窄）与两个**星团**（中心密边缘疏）。
    一条带子会读成银河，一团暗斑只会读成污渍。
- feat(tool): 恒星**会闪**——星星不该是钉在屏幕上的点〔开发期〕
  - 用户：「恒星呢？不固定的恒星呢」。相位由顶点位置哈希出来（`sin(dot(aPos,…))`），
    **不加 attribute、不加 buffer**，一个 uniform 开关。
  - 只有星空给 `uTw=1`；脑自己的点必须恒定——会呼吸的脑看着像在喘。
  - 坑：闪烁写成无条件计算，7 万个皮层点每帧白算两次 `sin`，**实测吃掉 9 ms**。
    改成 `if (uTw > 0.0)` 之后回到原价（uniform 分支整批顶点同路，不产生 warp 分裂）。
- fix(tool): 黑洞第一版"像甜甜圈"——因为我是凭印象画的，没看参考〔开发期〕
  - 用户：「你要不是上个网，这个黑洞太丑了吧」。查 NASA Goddard 2019 与 EHT 的 M87：
    **盘几乎侧对**（双峰）、远侧被透镜抬到视界上方成亮弧、边缘是光子环、
    朝我们转的那半因多普勒更亮。我画的是正对的均匀圆环，方向就错了。
- fix(tool): 照 sundyme/event-horizon 重画——取它的物理量，不取它的积分器〔开发期〕
  - 用户：「能不能有点史诗感？github 那么多参考……你哪怕去参考参考呢」，并给了六个项目。
    选 sundyme/event-horizon 作参照：单文件 HTML、零依赖，与本工具同构。
  - 它逐像素积分零测地线（300 步/像素）。我们是 30 ms 里的背景、还在软件渲染下跑，
    抄不起——所以只抄**几何与光度学**：ISCO=3r_s、半厚 h(r)=0.028+0.017r、
    Shakura–Sunyaev 温度剖面、**黑体色**（不是手调色卡）、亮度 ∝ g⁴
    （g = 多普勒 × 引力红移，ISCO 处两侧差约 80 倍）。
  - 盘倾角改成**离侧对 11°**。侧对才有"一条亮带"，正对是甜甜圈。
    盘绕到黑洞背后、碰撞参数 < 2.598 r_s 的那段被吞掉——阴影是"这里没有光"。
- feat(tool): 补上**次级像**——远侧盘被弯到 b≈b_crit 上的那道弧〔开发期〕
  - 没有它，阴影上方是个生硬的缺口。做法：把被吞掉的点按原方位压到 1.00~1.55 r_crit。
  - Interstellar 顶上那道弧就是它，也是"史诗感"里最值钱的一笔。
- fix(tool): "光子环"画了三版全删——一条几何完美的细圆，怎么调都像圆规描的〔开发期〕
  - alpha 从 0.30 降到 0.022 还是线：两千个点挤在同一条周长上，密度均匀得不像自然光。
  - 那圈光已由两件事做出来：盘的**内缘**（tprof 在 r=3 最亮）+ **次级像**。
- fix(tool): 只放一台黑洞，65 秒的自转里只有十来秒看得见〔开发期〕
  - 用户当场问「我的恒星呢？黑洞呢，事件界限呢」——不是没做，是**转过去了**。
  - 改两台：主黑洞在默认视角右上，副的在斜对面、小一号暗一档；自转 0.0016 → 0.0009
    （一圈 65 秒 → 116 秒），开场那段一直在画面里。
  - 教训：**"做了"和"看得见"是两件事**。会转到画面外的背景元素，等于半个没做。
- fix(tool): 星空重做后帧时间从 21.7 涨到 53.7——加大的软点把填充率吃光了〔开发期〕
  - 根因一：假 bloom 对**整批**点放大再画一遍。银河那些 13 像素的雾点再放大一倍，
    画面上毫无区别，填充率却翻三倍。
  - 根因二：黑洞盘面 8800 个点又大又吃 bloom，全花在一层本来就靠重叠出来的软光上。
  - 改法：**拆成两个缓冲**——锐点（只剩恒星）走 bloom，雾点（银河/星云/盘面/外晕）只走一遍。
    盘面再按"多点小点"重排：覆盖面积不变、颗粒更细，填充反而更低。
- 验收（性能，交替 A/B 3 轮 × 2 次，每轮丢第一个读数）：
  有星空 **31.2 ms** / 无星空 **20.1 ms** → **+11 ms**
  - 省下来的是**填充率**，不是点数：两个缓冲去掉了"对雾点做 bloom"那三倍面积。
  - 绝对值是软件渲染（SwiftShader）的数，真实 GPU 上只会更低；只有同时刻差值可信。
  - 测法又发现一处：这一轮的读数是**双峰**的（56/57/35 与 42/20），前几个读数被
    机器抢占污染。所以只报稳定后的那段——**中位数掩盖双峰，得先看分布再看中位**。
- fix(tool): 装到 node_modules 之后**文档源一条也读不到**——下载的人永远是 0 条〔开发期〕
  - 仓库里法条在 `packages/core/docs/RULES.md`，装完在 `focus-guard/docs/RULES.md`。
    只认仓库位置，于是"新下载从 0 开始"变成了"根本长不出来"。
  - `readDocs` 改成两个基都试（仓库基 + 包基，包基去掉 `packages/core/` 前缀）。
  - 实测安装副本：**记忆 88 块（实读 1 份，缺 5 份）· 脑干 88 · 尚无审计事件**——
    正是"除了法条，从 0 开始"。

### 私有面 · 首次使用自清洁

> 不计入 fix 计数。用户：「有没有我这边上传是有的，但是下载之后开始使用会被清理掉的，
> 这个代码我要求无法被更改，由于现在 ai 崛起，容易被修改」。

- feat(security): `tools/first-run-sweep.mjs`——装完就把误打包的运行期产物清掉〔开发期〕
  - 事实是发布物里本来就没有（`npm pack` 155 文件，零私有面）。但那是靠 `files` 字段写对，
    **而 `files` 可以被改错**。这条是第二道闸：万一打包配置坏了一次，下载的人装完自动清掉。
  - 判据靠 `.git` 分辨"谁的副本"：开发副本里的私有产物是**数据**，动了就是删用户的记忆；
    安装副本里的只可能是**误打包**。`--dry` 只报不删。
  - 实测：装到临时目录、植入 `.focus-guard/brain-index.json` 与 `.ai/CASE_FILE.md` →
    真跑清掉 2 项；同一份代码在仓库里跑报「开发副本，不动」。
- fix(security): 自清洁第一版会删掉作者自己的 `.ai/CASE_FILE.md`〔开发期〕
  - 判据写成"包根下有 `.git`"，而 monorepo 的包根是 `packages/core`，`.git` 在仓库根。
    `--dry` 当场报「会清理 1 项：.ai」——那 1 项是真实数据。改成**往上找 `.git`**。
  - 教训：删数据的代码，判据少想一层就是事故；所以它必须带 `--dry`，且不确定就不动。
- feat(pkg): `postinstall` 挂上自清洁〔开发期〕
  - 装在用户机器上，清洁失败不该让安装失败：整段包在 try 里，只报不抛。
- ~~feat(security): 守门人指纹（一个校验脚本 + 一份哈希清单）~~ **同日撤回**〔开发期〕
  - 做过：内容哈希 + 历史审计 + 提交标记 `integrity-approved`，实测能抓住"往
    `privacy-guard.mjs` 追加一个空行"，exit 1。
  - 用户批示：「算了这个指纹去掉直接吧，保持 0 私有文件上传即可」。
  - **撤得对**：本地文件本来就防不住改，指纹只值"改了会发现"；而维护它要三处锚、
    批准标记、基线日，成本高于它挡住的损失。**标准退回一条可验证的事实：
    发布物里 0 个私有文件**——`npm pack` 数文件、`privacy:gate` 判跟踪面，两条都不靠人记规矩。
  - 留下的 `first-run-sweep.mjs` 不是同一类东西：它挡的是"打包配置被改错"这一种具体故障，
    不需要额外约定，也不要求任何人守纪律。

### 未完成（已排期，未落地）

- `prompt-prefix-shift` 接线：`prefixStability.mjs` 已写但生产代码零引用，
  `AUDIT.log` 中该 action 恒 0 条。见 `VERSION-PLAN.md` 1.5 节①。
- **本机绝对路径仍在发布物里**：`E:/DSH/...` 命中 10 个文件（`docs/archive/HANDOFF-2026-10-27.md`、
  `tools/bench-ab.mjs`、`tools/prefix-*.mjs` 等的兜底默认值）。这些是**环境指纹**，
  不是数据，但也不该出现在别人下载的包里。收敛它们属于 D 项（309 处 → `paths.mjs`），
  要动测试夹具，单独一轮做，不混在视觉改动里。

## 3.3.1 · 2026-11-01

> 版本策略：3.3.0 之后 fix/feat 累计 **8 条** → 未满 10，走补丁号。
> 本版主题：回合出口补齐、知识索引统一、文档收口（D3/D4/D6）——三处一并补完。
> 发布状态：**已推送 GitHub `main`**（`16c7d28`，2026-11-01）；npm 未发布、未打 tag。
> 影响面：`fix(stop)` 修的是 3.3.0 已发布的 Claude Code 侧缺口；其余为新增能力、工具与文档。

### 回合出口

- feat(stop): **被掐断的回合必须承认**〔开发期〕
  - 收尾未说明"剩下什么没做"→ 审计 `turn-cut-short` + 警告一次，不拦（拦会死循环）。
- fix(stop): **回合出口补 Claude Code 侧**——不拿 DSH 的限制当 FG 的限制〔影响面：3.3.0〕
  - DSH 无 `stop_hook_active` 才降级为"承认"；Claude Code 有该字段，按强出口判定。

### 知识 / 卷宗

- feat(knowledge): **M2 统一索引**——146 条三源合并，`ns:id` 解编号撞车
- fix(knowledge): 源分类纠正——105 份是历史积木，不是外部原文〔开发期〕
- feat(library): 积木索引——文件名当索引，28 项 638 字符
- feat(case): 卷宗体检 + 半衰期替代四档阶梯
  - 用一条曲线替换四档人工阈值；`case:audit` 只读报告，不自动淘汰。

### 质量闸

- feat(eval): **评测对象对齐活路径**——补 `src/dsh/` 纯函数层 + 样本单一来源
- feat(docs): 索引完整性口径扩到全部文档——参考级漏登记也报
- test(post): 补 state 断言——变异杀伤率 34.9% → 46.7%
- refactor(tools): 四个工具收掉复制的 `decode()`，重复块 41 → 29

### 文档收口（3.4 D3/D4/D6）

- docs(3.4): 旧交接归档 + 数字单点 + 技术映射索引〔开发期〕
  - D3：旧 HANDOFF + 对外说明移入 `docs/archive/`；根 `HANDOFF.md` 保留（运行时读取）。
  - D4：`ARCH-MAP.md` 只留结论并指回 `BENCH.md`（唯一数字源）；早期 A/B 无 session id 如实标注「未记录」。
  - D6：`RULES.md` 第三部分补「实现位置索引」35 条 `file:line`，抽查 5 条一致。

## 3.3.0 · 2026-10-31

> 版本策略：3.2.1 之后累计 fix/feat **12 条** → 满 10，走次版本号。
> 本版主题：**界**——公开面与私有面切开：前缀稳定性收口、卷宗人治、资料库成书、私有面隔离、校验链补漏。
> 发布状态：**已推送 GitHub `main`**（`cb44c57`，2026-10-31）；npm 未发布、未打 tag。
> 影响面：两条 `fix` 逐条标了〔影响面：3.2.1〕——改的是已推送版本里的缺陷，升级即可感知；其余为新增能力与内部结构，无用户可踩。

### 前缀稳定性

- fix(prefix): 〔影响面：3.2.1〕**观测器移到瀑布最外层，前缀漂移才看得见**
  - **病根**：Cordis `cbs.shift()` 是「注册在前的先跑」（`lib/index.js:317` 原注释 outermost-first），观测器注册在规则之后，看不到规则追加的段。
  - **改法**：`system-prompt/assemble` 首位注册观测器；测试走真实 `apply(ctx)`，变异（挪回末位）会红。
  - **字节口径**：指纹按 UTF-8 字节算，不用 UTF-16 码元——中文一字两字节，码元算会把长度报小一半。
- feat(prefix): **黄金指纹 + 宿主段单独诊断**
  - **为什么**：原先「宿主段变了」与「自己写坏了」报同一句红，红得没有信息量。
  - **改法**：hostTracker 单独诊断宿主段；黄金指纹可在 CI 复现。
- feat(prefix): **`--cost` 接面板实测对账**
  - **口径**：命中率分母从 `total`（含 output）改为输入，即 `cacheRead/(cacheRead+uncached)`。
  - **诊断**：对账不再只说「无可匹配」，补「共 N 条、最新日期、扫描 M 个、原因」。

### 卷宗与记忆

- feat(case): **卷宗条目可人工打标签 / 删除 / 打分**
  - **病根**：实测 10 条决策里 4 条是口语碎片；淘汰是 `slice(-10)`，说十句闲话就能把长期目标挤掉。
  - **改法**：`[goal]` 永不淘汰且注入、`[done]`/`[note]` 不注入；`fg case --tag/--drop/--score` 交人治。
  - **测试**：变异「淘汰退回 `slice(-10)`」→ 红，报「长期目标不该被闲话挤掉」。
- fix(workspace): 〔影响面：3.2.1〕**超预算不再裁剪——半句比不写危害大得多**
  - **依据**：超预算允许留着——半句比不写危害大得多。
  - **改法**：删掉渲染闸（1200 字），上限由 10×200 兜底；测试断言超 1200 仍全部保留。
- docs(memory): **立 4.5 里程碑**：记忆系统独立成模块、静态知识库改革、与伪 RLHF 联动。
- feat(case): **人工动作留痕**——`--drop` / `--tag` / 列表各写一条审计
  - **病根**：卷宗是「人治」，但人治的动作一条不留痕；删了什么、何时删的，事后只能翻备份，「这功能有没有人用」只能靠猜。
  - **改法**：`auditCase()` 写一条 `dsh-native` 行（`trigger: 'cli'`）。写失败**不阻断**文件操作——人已经按下确认，记账不能反过来把改动吞掉。

### 资料库

- feat(library): **静态知识库可双击成书**——单文件 HTML，点目录翻章
  - **为什么单文件**：`file://` 下 fetch 被 CORS 拦，内容必须内嵌；产物落 `.ai/`，工具进版本库。
- feat(library): **两种切法并存**：按 `##` 切（卡片 28 块）与 `--by-file`（章节 7 章）
  - **实测差别**：章节版 53853 字、卡片版 51801 字；多出的 2052 字是各份资料开头的来源说明，卡片版一直是丢的。
- style(library): **资料书重排**：正文衬线、行长 38em、认笔记的三层体例（条目名 / 动作行 / 出处行）

### 私有面与校验链

- feat(privacy): **私有忽略规则搬出 `.gitignore`**
  - **为什么**：`.gitignore` 进版本库、是公开的，点名一条就等于向外界宣告一类私有数据。
  - **代价与对策**：exclude 不随仓库走，配守卫 `privacy:gate` 四条断言，含「换机器忘了装」。
- feat(docs): **`docs:lint` 新增行内路径校验**（`dead-code-path`）
  - **为什么**：原先只查 `[文字](路径)`，行内代码写的 `` `tools/lint.mjs` `` 从未被校验。
  - **实测**：223 条行内路径引用，两套基准各占一半（142 相对 `packages/core/`、74 相对仓库根）；真死 5 条全在 CHANGELOG 历史段，按「历史条目不动」记明账豁免。
- feat(smells): **存量棘轮加台账**（`RATCHET.json`）——闸门只防涨，台账催还，每版至少降 1 条
- refactor(tools): **收掉四份复制的 `decode()`**，重复块 41 → 29，棘轮同步下调
  - **为什么必须下调**：降了不下调，棘轮记的就是旧高度，等于把还掉的债又借回来。
  - **顺带修**：台账规则④原写 `total < booked`，而两边都是本版记账的和、恒为 false——判据和它自己声明的语义断线。

## 3.2.1 · 2026-10-28

> 版本策略：3.2.0 之后 fix/feat 累计 **2 条** → 未满 10，走补丁号。
> 本版主题：插件工具只读口、熔断预算、结构债、文档重置第一批——四条互不相干，合成一个补丁。
> 发布状态：**已推送 GitHub `main`**（`d4a0159`，2026-10-29）；npm 未发布、未打 tag。
> 影响面：两条 fix 都修 **3.2.0 已发布**的行为（只读工具被拦 / 熔断过易）；其余为内部结构与文档，不改判定。

### 闸门行为

- fix(gate): **`plugin_manager` 只读动作不再被当成"改动类无路径"**
  - **病根**：`list_plugins` 没有 `file_path`，被取证闸按"改动类无可解析路径"挡死；`install_bundle` 的 `target`（包名）被当文件路径，反而放行。
  - **改法**：母版加动作级只读注册（`registerReadOnlyActions` / `isReadOnlyCall`），适配层登记三个 `list_*`；取证链改用 `isMutatingInvocation(tool, args)`。
  - **测试**：`mutation-classify` +2 条；selftest 抓回一处 fail-open 回归（`exec.arguments` 是抛错 getter 时异常逃出判定链）。
- fix(gate): **熔断太容易：回合级计数从不归零 + 闸门拒绝被当空转**
  - **根因①**：`effectiveCalls` / `invCalls` 跨回合累计且从不归零；到硬上限后每个有效调用都重新置 `fused`，换回合也解不开（实测状态文件 `effectiveCalls=201`）。
  - **根因②**：闸门 deny 被当失败 → 无 progress → `stalledStreak+1`，连改 3 个被拦文件就熔断。
  - **改法**：换回合清零两个计数与 `invWarned`；识别 `focus-guard-native` 的 deny 并跳过停滞累加；`STALL_FUSE` 3 → 5。
  - **测试**：新增 `fuse-budget.test.mjs` 4 条；`repeatGuard` 的"先停手"改为每会话一次。
- fix(gate): **MCP 写工具以动词结尾时漏判为改动类**〔开发期〕
  - **病根**：兜底正则要求动词后紧跟下划线（`__write_`），`mcp__hindsight__hindsight_write` 这类「工具名+动词结尾」全落成 `other`，写库工具绕过取证闸。
  - **改法**：分隔符放宽为 `_{1,2}`、收尾为 `(?:_|$)`；方向有意偏严——误判只多要一次取证，漏判会让写工具天生免检。
  - **测试**：新增 `tool-kind-coverage.test.mjs` 16 条，含 `overwrite`/`rewrite` 不得误判的反例。
- feat(gate): **启动自检报出未登记语义类别的 MCP 工具**〔开发期〕
  - **为什么**：`other` 不是"不管"——熔断期落 deny 分支（`preGuard.mjs:223`），且算执行池而非侦查池（`progressPolicy.mjs:62`）。
  - **做法**：`agent/created` 扫 `ctx.tools.schemas()`，只报 `mcp__` 前缀，只 warn 不改判定。
  - **存量**：同时登记 `cities2-mcp` 的 7 个只读工具（`analyze`/`get_*`/`list_*`/`query_*`/`status`），否则自检上线即报 7 条。
  - **基线**：`schema:verify` 的「缺 tools_map」属存量缺陷，**不回写基线**——254 里有 170 个 `mcp__rea__*` 只是暂未加载，等它挂回后一次 `--update` 自会补齐。
- feat(tooling): **`schema:verify` 把「插件没连上」和「schema 漂移」分开报**〔开发期〕
  - **病根**：原判定只有「hash 相等 = PASS」「不等 = 漂移」两档，170 个 `mcp__rea__*` 因服务器没连上而消失时也报「漂移」，红得没有信息量。
  - **改法**：判定抽到 `core/schemaDrift.mjs`（纯函数），五档结局：match / suspect-plugin-gone / unknown-baseline / environment-switch / drift。
  - **粗判**：基线缺 `tools_map` 时按数量比（<60%）判「疑似未加载」，输出里注明「只能粗判」，不假装精确。
  - **测试**：`schema-drift.test.mjs` 19 条；实测当前环境报「疑似插件未加载」exit 0。
- fix(gate): **检索后端探测每步扫 PATH，判定延迟 p95 18.35 → 3.18ms**〔开发期〕
  - **病根**：`wholeFileStage` 每步调 `detectSearchBackends()`，它遍历 73 个 PATH 目录 × 3 后端 × 4 扩展名 = 876 次 `accessSync`，单次 13.72ms；模块头写着"每会话探测一次并缓存"，实现里没缓存。
  - **改法**：加 60 秒 TTL 缓存，键含 `PATH`/`FG_SEARCH_TOOL`/`FG_SEARCH_BIN_DIR`——缓存不能比它的输入活得久。
  - **测试**：`search-hints` +4 条（命中缓存 / 环境变即失效 / PATH 变即失效 / reset）。
- fix(gate): **改动面闸把裸 `npm install` 当新增依赖，任务基准误伤 2 → 0**〔开发期〕
  - **病根**：`shouldGate` 对任何 `install|add` 返回 true，T40（裸 install）与 T41（`--save-dev`）双双被拦，B 组合规掉到 55/57。
  - **改法**：按本闸立意（"新增依赖 = 维护负担"）收窄——裸 `install`/`ci`/`--production` 放行、`-D` 放行、只有带包名的生产依赖才拦；`pip install -r` 的文件参数靠 flag 表跳过。
  - **测试**：`value-gate` +3 条；B 组回到 57/57、误伤 0，热路径 p50 +21.59 → +5.29ms。
- feat(gate): **关闭型开关改为「仅测试生效」，生产环境四道闸关不掉**〔开发期〕
  - **起因**：立法「不允许关闭任何功能」与四个 `=0` 关闭口冲突；而 DSH 插件机制只提供整插件级禁用，并无闸门级开关要求——这些关闭口是自选的。
  - **改法**：新增 `src/dsh/testRuntime.mjs`，`gateSwitch` / `gateThreshold` 在生产环境恒返「开」——不是设了无效，是代码里没有那个分支。
  - **判据**：`NODE_TEST_CONTEXT`（`node --test` 自动注入，用户伪造不了）或显式 `FG_TEST_MODE=1`；**不用 `NODE_ENV=test`**——本仓测试跑法实测为 `undefined`，用它等于把关闭权交给谁都能设的变量。
  - **范围**：只收 4 个关闭型（取证 / 改动面 / 抽查B / 结果准入）；旁路型 3 个（`FG_MUTATION_UNMAPPED`、`FG_PTC_ALLOW_RM_RF`、`FG_BLAST_REPORT`）未动。
  - **测试**：`production-gates.test.mjs` 8 条（生产设任何值都无效 / 测试仍能关 / 阈值下限 1）；全量 608/608，`random-fuse` 与 `result-admit` 的关闭用例零改动即通过。

### 顺序

- docs(hooks): **核查 hooks-ordering：waterfall 参与者承载不了 deny**
  - **起因**：能不能把 FG 的 `pre-execute` 声明为 `before` 其他参与者，让「先拦」从碰巧变成必然。
  - **实测**：真包 1.0.15 + 最小 ctx，FG 排第一、`run` 返回 `{kind:'deny'}`，派发结果仍是 `HOST-DEFAULT`。
  - **根因**：`runPhase` 是 `for (const e of topoSort(entries)) await e.run(...payload)`，**返回值没人接**；serial 那条才有 `isBailed(result) return result`。
  - **后果**：硬接等于「`plan()` 显示排第一、实际一次没拦住」，比不装更糟。
  - **结论**：waterfall 侧不可用；`agent/turn-stopping` 属 serial，那条有 bail 语义。
  - **全文**：`packages/core/docs/HOOK-ORDERING.md`——四条路与各自的代价。
- feat(core): **FG 自己做定序者：`pre-execute` 阶段表改为声明式 + 拓扑排序**
  - **动机**：顺序此前只存在于数组的书写位置里。想表达「红线必须最先」只能写注释，而注释不会被执行——挪一行数组，行为就变了，没有任何东西会红。
  - **新增** `src/core/stageGraph.mjs`：稳定拓扑排序 + 环检测，零依赖纯函数。并列保持输入顺序、未知目标忽略、成环点名失败。
  - **改造** `PRE_STAGES`：从函数数组改为 `{id, run, before?}` 声明，顺序由 `orderStages` 推出。
  - **只声明一条硬约束**：`redline` 先于其余 8 段。其余不编造约束——稳定排序保持原顺序，不为「用上拓扑」把数组换个写法。
  - **测试** `tests/stage-graph.test.mjs` 13 条：稳定 / 前推 / 后推 / 一对多 / 未知目标 / 自指 / 成环 / 重复 id / 缺 id / 纯函数 / 重复边 + **顺序不变量** + **红线第一**。
  - **等价性**：`npm run check` exit 0、558/558，9 段实际执行顺序与改造前逐条相同。
  - **边界**：解决「FG 内部顺序可声明、可断言」，**不解决**别的插件 prepend 插队——那只能改上游或让 FG 接管整个钩子。

### 结构

- refactor(dsh): **结构异味 27 → 8，健康分 79 → 93**〔开发期〕
  - **拆分**：`seams` 498 → 137 行（拆 4 个模块）、`preGuard`/`stopGuard` 分段 helper、`volume`/`runtime`/`evidence`/`postProgress`/`compactionWatch` 抽函数。
  - **工具**：`source-text` 拆 `scanQuoted`/`scanRegex`/`blankSpan`；`library-build` 拆 `buildTable`/`renderIndex`。
  - **棘轮**：`smells` 28 → 8、`health` 79 → 93，只许降不许升。
  - **验证**：`npm run check` exit 0、524/524；`health`/`smells`/`lint` 的 `--strict` 均 exit 0。
- refactor(core): **会话级内存态归一，三个裸 Map/Set 收进 `sessionScratch`**〔开发期〕
  - **病根**：`nativeReadSet` / `evidenceBlockedOnce` / `remindedNoBackend` 各在各模块 `new`，无生命周期——测试无法重置、长驻进程只增不减、变异测试锁不住记账分支。
  - **改法**：新增 `src/core/sessionScratch.mjs`，`sessionSet(name)` 给每会话一个 `Set<T>`、`sessionFlag(name)` 给「已做过」标记；`clearSession(sid)` 一次清掉该会话在所有表的痕迹。
  - **上限**：每表最多 200 个会话，超出按插入序删最旧——不引入 TTL（时钟会让测试变成有时序的测试）。
  - **顺带**：基准现在能固定会话（`clearSession` + 每轮重置），准确率保持 100%；此前固定会话会掉到 94%。
  - **未解**：p95 的 7–8ms 是**真实开销**不是构造伪影。固定会话后仍 7.5ms、去掉 `rename` 仍 8.0ms、`statSync` 只有 0.02ms。
  - **撤回**：早先写的「真实热路径 1.16ms」是在 9 个用例串味（准确率 94%）时测的，已删。慢的 5 个用例全是 Read/Grep，下一步查 `volume.mjs` 三闸。
  - **测试**：`session-scratch.test.mjs` 10 条；全量 618/618。

- feat(smells): **新增重复块检测，首测 41 处存量**〔开发期〕
  - **起因**：审计行构造曾散在 5 处，字段集各不相同，那 5 份复制体穿过了 lint / smells / quality / schema 四道门禁一次没被看见。**漏报比误报隐蔽。**
  - **改法**：滑动窗口（连续 8 行、窗口字符数 ≥120）+ 前后扩展取极大块；同一位置只报最长的一条；同文件两段不许重叠。
  - **口径**：混合重复（src ↔ test）归测试口径，不占源文件预算；`DUP_BUDGET = 41` 独立棘轮，只许降不许升。
  - **存量**：最大一坨是 `walk()`——同一个 49 行目录遍历函数在 6 个 tools 文件里各有一份。
  - **测试**：`toolchain-tools.test.mjs` +6 条（该报的报、不该报的不报、短于窗口不报、纯符号不报、混合归测试、超限 exit 1）。

### 基准

- fix(bench): **判定基准的相对回归改看 p50，p95 只留绝对上限**〔开发期〕
  - **病根**：`p95` 的抖动来自基准构造——每用例每轮换 `sessionId`，每次调用都在首次访问一个新建的状态文件。同一份代码连跑三次 13.88 / 8.16 / 5.83ms。
  - **对照**：`sessionId` 固定成每用例一个，p95 落到 1.03ms，p50 几乎不变——抖的是构造不是判定。
  - **改法**：相对回归判 `p50 > 基线 ×2`；p95 只保留 100ms 绝对上限兜底；`--update` 显式写入 `_latencyNote`（原来整体覆盖会把手写归因抹掉）。
  - **归因修正**：旧注释说 8ms 来自 `statSync`——实测 0.017–0.026ms。逐阶段计时：总 903ms 里 `risk`（哨兵冷启）530、`superpowers`（状态文件首次访问）289、`wholeFile` 仅 27。
  - **基线**：p50 0.36 → 0.46ms；旧 p95 2.37ms 与 byCase 的 7.3ms 自相矛盾（整体 p95 不可能低于所有用例 p50），一并作废。
  - **顺带修**：会话名加 `process.pid` 前缀并在结束时清理本进程状态文件。原来同一天第二次跑起 `evidence-new-session-allow` 会被上次留下的空状态文件带偏（准确率 93.33%），而 tmpdir 已累积 11,570 个残留。
  - **深查未采**：固定会话 + 每轮重置能把 p95 压到 1.16–1.76ms，但 `nativeReadSet` 等模块级会话态跨轮串味、9 个用例准确率掉到 94%。（该 1.16ms 已撤回，见「结构」段）

### 性能

- fix(startup): **会话启动 231ms → 24ms，去掉无人消费的 shell 版本探测**〔开发期〕
  - **病根**：`detectEnv` 无条件 spawn 一次 powershell 取版本号，实测 202.6ms，占其总耗时 228.2ms 的 89%；版本串只进 `env.shell`，全仓 0 处消费。
  - **改法**：版本探测改为 `opts.probeVersion` 显式索取，默认不跑；`cmd /c chcp`（18.9ms，产出 `encoding`，有 1 处消费）保留。
  - **顺带**：`detectEnvInto` 补回 MASTER-PLAN 第三节 的「`envCache` 非空即已检测」判断——此前每次 SessionStart 都重算，文档写了没做。
  - **为什么重要**：`agent/created` 对同一会话反复触发（审计 82 次调用 / 21 会话，单会话最多 33 次），每次白付一遍。
  - **失效判据**：缓存 key 含 `os` + `shellIdKey`，对不上就重算——缓存不能比它的输入活得久。
  - **实测**：新会话 p50 231.2 → 23.8ms；同会话重复触发 → 4.4ms（只余卷宗载入与落卷）。
  - **测试**：`env-cache-reuse.test.mjs` 5 条；全量 623/623；`check` exit 0。

### 审计

- refactor(audit): **审计行构造从 5 处收敛到 1 处，seq 不再撞号**〔开发期〕
  - **起因**：拿真实 `AUDIT.log`（7875 行）做体检，记录本身暴露出三个缺陷——不是猜的。
  - **病根①**：造行代码在 5 处各写一遍（`shared.mjs::auditRow`、`postProgress`/`preGuard`/`stopGuard` 的 `audit()`、`compactionWatch::row()`），字段集各不相同。
  - **病根②**：4 处拿 `performance.now()` 取整当 seq 尾数，同毫秒连写即撞号——7227 条带 seq 的记录里 **17 组重复**；`audit-chain` 按 seq 建索引，撞号即丢边。
  - **病根③**：`fuse-waste`(11) / `grant`(5) / `grants-swept`(8) / `audit-purge`(1) 缺 `trigger`/`level`/`pardon`——契约写在 `ARCHITECTURE.md:63`，但没有代码强制。
  - **改法**：`core/audit-writer.mjs` 新增 `buildAuditRow()`（唯一构造点）+ `nextSeq()`（时间戳·计数·pid 三段，跨进程也不撞）；`appendAudit()` 落盘前 `normalizeRow()` 兜底补七字段与事件号。
  - **优先级**：`session`/`action` 由位置参数定，附加字段改不动（否则一条 `deny` 能被改成别的动作）；其余字段 `opts` > `extra` > 缺省。
  - **顺带**：母版 `core/audit.mjs::audit()` 补上体积轮转——此前只有 DSH 侧轮转，两条路写同一文件，只有 DSH 在跑时母版日志无界增长。
  - **可观测**：`tools/log-audit.mjs` 增「行契约体检」段（缺字段 / seq 撞号 / 行形态分布），把这次临时写的探针固化进工具。
  - **测试**：`audit-row-contract.test.mjs` 12 条；全量 635/635；`check` exit 0；真实日志零增长（Δ0）。
  - **存量**：历史 51 行残行与 17 组撞号**不回写**——审计记录是执法档案，只修正未来，不改过去。

### 记录面

- fix(test): **三个测试文件改写真实记录，隔离守卫从「只看 AUDIT.log」扩到整个记录面**〔开发期〕
  - **起因**：拿"跑测试前后比哈希"普查 7 个记录文件，发现 `npm run test:all` 会改写真实 `.focus-guard/approvals/pending_request.json` 与 `.ai/CASE_FILE.md` 的【四】额度台账。
  - **为什么一直没发现**：`audit-isolation` 守卫只盯 `AUDIT.log` 行数，换一个文件就看不见——它每次都报「零增长 PASS」，那是**假绿**。
  - **定位**：逐个跑 65 个测试文件、每跑一个比一次哈希 → `eligibility` / `integration` / `acceptance` 写审批、`seams` 写卷宗。
  - **第二轮**：守卫扩面后当场又抓到 `npm run eval` 与 `npm run selftest`——它们不是 `.test.mjs`，逐个跑覆盖不到；`selftest.mjs:216` 的样本正是那条待批记录的来源。
  - **根因**：`state.casePath()` 不认 `FG_CASE_FILE`（只有成本台账那一节认），所以卷宗**根本没有可重定向的开关**；审批目录有开关但四个文件没设。
  - **改法**：`casePath()` 补 `FG_CASE_FILE` 覆盖，与 `auditFilePath()` / `approvalDir()` 同口径；四个测试各设自己的沙箱；`seams` 的 `mkAgent` 原来把 cwd 指向真实仓库根，改为沙箱工作区。
  - **守卫**：`audit-isolation` 增加记录面哈希快照——审批 / 面板记录**硬红**（宿主只在拦截时写），卷宗 / 工作区快照**只报不拦**（宿主自己也写，硬红会变成假阳性，假阳性会训练人加绕过开关）。
  - **顺带**：`seams.test.mjs` 与 `state-ownership.test.mjs` 里两条「真实工作区未被本次测试触碰」的断言原来是 `readFileSync(p).length >= 0`——**恒真**，名字说没碰、实际什么都没验。改成与文件头指纹比对。
  - **清理**：审批目录里两件测试残留（10-25 的 `probe` 批准、10-29 的 `it-d6` 待批）移入 `.focus-guard/archive/approvals-test-residue/`，不删——执法记录只归档不销毁。

### 审批与台账

- fix(approval): **一条批准从"全局一次性"收窄为「一次 × 一个会话 × 30 分钟」**〔开发期〕
  - **病根**：`approvalId` 只绑工具+命令；`consumeApproval` 既不看会话也不看时间。`approvals.mjs:61` 那句「换会话要刷新」只在**写** pending 时生效，消费端没这层校验——注释承诺的防线不存在。
  - **风险**：会话 A 批了 `rm -rf /data` 而模型没重试；几小时后会话 B 跑同一条命令，直接消费掉。
  - **改法**：`consumeApproval(tool, command, session)` 校验 `record.session`；两侧都认得出身份且不一致 → 拒绝并**保留**批准文件（本会话自己还能用）。
  - **宽松档**：`dsh-native` / `unknown` / 空值是"我不知道你是谁"，不算身份——放行并标 `loose`，避免误杀合法批准；这条残余口子会落进返回值，可观测。
  - **时效**：`approvedAt` 起 30 分钟（`FG_APPROVAL_TTL_MS` 可调），过期当场清掉；时间戳不可解析判过期（fail closed）。
  - **留痕**：新增 `approval-expired` / `approval-session-mismatch` 两类审计——"有批准却没放行"必须能查到原因。
  - **测试**：`approvals-scope.test.mjs` 7 条（含闸级：跨会话仍被拦、原会话仍可消费）。
- fix(cost): **台账暂停时在卷宗里写明「暂停中」，空表不再假装没事**〔开发期〕
  - **病根**：`usageLooksReal` 守卫拒绝假账后，卷宗【五】只剩一张空表，而章节标题仍写"自动追加"。读的人分不清"这阵子没用量"和"采集早就断了"——空表自己不会说话。
  - **改法**：`setCostStatus()` 原地维护一行状态：退化 usage 写「暂停中」并注明原因与恢复条件，记账成功自动换回「记录中」。
  - **判等**：按**状态名**判等而非整行（细节里的时间每次都变），状态不变就不动卷宗，不刷 mtime。
  - **边界**：卷宗没有【五】就不擅自开节；路径守卫照旧（非默认卷宗且无 `FG_CASE_FILE` 一律拒写）。
  - **测试**：`cost-ledger-status.test.mjs` 5 条，子进程跑——`warnedDegenerate` 每进程只触发一次，进程内测幂等等于什么都没测。

### 前缀与成本

- fix(prompt): **卷宗段会话首步冻结——并发会话不再让别人的快照改写本会话前缀**〔开发期〕
  - **实测**（`npm run prefix:drift`，读真实会话落盘）：工具表 56,486 字与首条 user 段全程 1 个版本；系统段 2 个版本。逐字段拆开：**决策 1 版、约束 1 版、「上次会话」2 版**——抖动源是快照行。
  - **病根**：`workspace.json` 每工作区一份，并发会话在回合结束各写自己的快照，A 的系统提示里忽而是 B 的快照、忽而是自己的。
  - **改法**：`renderWorkspaceSectionOnce()` 按 `工作区hash|会话` 冻结首步渲染，整场会话逐字节不变；换会话是另一份，交接信息仍在。
  - **代价（如实写）**：本会话内新增的约束不进提示；但约束由闸门实时执行，提示里那份只是提示。空渲染不冻结，免得新工作区整场拿不到卷宗。
  - **对比**（`--ab`，30 回合 + 并发每 3 回合改写的压力场景）：改前 11 版本 / 19 断点 / 36.7%；改后 1 版本 / 0 断点 / 100%。**压力值不是现状**，真实落盘每会话只变 1 次。
  - **机制更正**：`request/context` 写着 `systemPromptUpdate: "in-history"`——系统提示变了是**往历史追加一条新 system 消息**，不是改写前缀。故"一变就整段重付"不成立，代价是追加一份完整提示并在此后每步重复背负。
  - **收益量级（实测，四个真实会话）**：额外 149,054 / 5,957,471 tok = **2.50%**；费用 $0.019006 → $0.017425 = **省 8.32%**。费用比是 token 比的 3.3 倍——追加那份按未命中价（贵 50 倍）。
  - **量级纠错**：本条初版写"约 2.5k tok / 0.3%"，只算了追加那一次、漏了它此后**每步都被重新发送**（实际 ×19）。`--cost` 已固化这个口径。
  - **可测**：每次装配算 FG 段指纹，同会话内变了写 `prompt-prefix-shift` 审计（段名 + 字节差）。顺序变了也算变。
  - **纠错**：本条初版把抖动源写成「决策」行——那是看错分歧上下文，实测是「上次会话」行。已在 `docs/ARCHITECTURE.md` 同节改正。
  - **顺带**：`prefix-audit` 与 `prefix-drift` 的 `walk` / `decode` 抽进 `tools/lib/sessionDump.mjs`——重复块检测当场报了 44 > 41。
- fix(prefix): **观测器移到装配最外层，字节口径改 UTF-8，fuse 白名单改限次**〔开发期〕
  - **盲区**：观测器原住在 rules 监听器内部，而 cost 段由外层在 `next()` 之后追加——cost 变了审计不响。现独立成监听器、注册在 `system-prompt/assemble` 第一位。
  - **依据**：Cordis `lib/index.js:317` 是 `cbs.shift()`，注释 `Listeners run outermost-first`——注册在前先跑。测试用真实 `apply(ctx)` 跑链锁住，变异会红。
  - **字节**：`text.length` 数的是 UTF-16 码元却标成 `B`，中文低估约 3 倍；改 `Buffer.byteLength`。
  - **限次**：fuse 单独翻转超过 3 次判 `churn` 照常报——白名单不能把真故障吞掉。
- feat(prefix): **黄金指纹进 CI，宿主段漂移单独诊断**〔开发期〕
  - **黄金指纹**：固定规则 + 固定卷宗 + 固定熔断文案 → 断言指纹 / 总字节 / 分段字节。注入内容漂移直接红，改内容须显式更新黄金值。
  - **分责**：`hostTracker` 只看非 FG 段，变了写 `prompt-prefix-host`，每会话最多一次——分清"FG 又抖了"与"宿主变了"。
- feat(prefix): **`--cost` 接面板对账，并统一命中率分母**〔开发期〕
  - **口径**：`hit` 原用 `cacheRead/total`，而 total 含 output；现改 `cacheRead/(cacheRead+uncached)`，与 `collect-panel` 一致。
  - **如实**：真实运行只报"sid 无交集，对账没有发生"——`panel-runs.json` 只有 3 条 10-22 记录。功能没坏，是没数据。
  - **顺带**：`runCost` + 面板匹配抽到 `tools/lib/prefix-cost.mjs`，CLI 412 → 312 行。

### 卷宗

- feat(case): **卷宗条目可人工打标签 / 删除 / 打分——僵尸记忆靠人治，不靠公式**〔开发期〕
  - **实测**：本机卷宗 10 条顶格，4 条是口语碎片；而淘汰是 `slice(-10)`——说十句闲话就把「本科→普通级→高级」挤掉。
  - **标签**：`[goal]` 永不挤掉、`[done]`/`[note]` 不注入、无标签按 FIFO。用文本前缀，零 schema 变更。
  - **命令**：`fg case` / `--score` / `--tag <序号> <标签>` / `--drop <序号>`（删前整份备份）。
  - **顺带**：`MAX_ITEMS×MAX_CHARS=2000 > MAX_RENDER=1200`，原先会在头部切半句；改为丢整条。

### 文档

- docs(changelog): **全 21 段重排，并修掉 16 段从未被审计的盲区**〔开发期〕
  - **改前**：235 条里 134 条 >120 字，条目均 275、最长 529；段内把背景/原因/改动/测试揉成一段。
  - **改后**：一条结论 + `**标签**：` 子项；235 条全部 ≤120，最长 120；子项 117 → 约 500。
  - **盲区**：`splitVersions` 要求标题带日期，而 3.0.6 及更早的 16 段没有日期 → 从未被解析，"零违规/棘轮"一直空转；改为日期可选后 21 段全审，棘轮 753 → 120。
- docs: 三处失效的 `../CHANGELOG.md` 相对链接改为 `../../../CHANGELOG.md`；README / ARCH-MAP 的锚点随拆分归一。
- docs(readme): **README 413 → 81 行，机制正文迁入 ARCHITECTURE**〔开发期〕
  - **拆法**：入口页只留状态头 / 30 秒速览 / 为什么 + 四层表 / 快速开始 / 文档地图 / 版本 / License；机制正文迁 `docs/ARCHITECTURE.md`（266 行，权威）。
  - **清过期**：删与 AGPL 头矛盾的 PolyForm 段、"3.0.8 尚未发版"、"版本号仍记 3.0.6"、写死的用例数。
  - **闸门**：`docs:lint` 增加 README 硬指标（≤160 行 / ≤10 标题 / ≤30 表格行 / 正文禁三位数，版本号与 ISO 日期豁免）。
- docs(lint): **`docs:lint` 进 `check`，五类判据一次上锁**〔开发期〕
  - **判据**：版本面（七处清单 + 两常量 + CHANGELOG 最新段）、相对链接可达、权威文档状态头、`docs/INDEX.md` 覆盖权威文档、README 硬指标。
  - **口径**：`--strict` 棘轮 `BUDGET=0`，新增问题即红；测试 7 条含 4 条"必须能红"夹具。
- docs(tuning): **画像回流台账重算到 10-29，补 T6/T7 两条新发现**〔开发期〕
  - **数据**：deny 182→360、会话 53→129、审计 3,575→7,875 行；`fuse-waste` 从 0 行变成 4 会话（浪费 38/17/3/1 步）。
  - **T3 转判**：`stalledFuse` 样本已到，判读为「保持 3/4」——浪费指向"模型不知道已熔断"，10-27 的 `focus-guard-fuse` 段待验证。
  - **T6 新增**：判定延迟 p95 18.35ms 超报警阈值 12.11ms，定位 `wholeFileStage` 独占 14ms；`ee580e0` 对照同为 14.5ms，非本批引入。
  - **T7 新增**：任务基准 57/57 → 55/57，T40/T41 的 `npm install` 被改动面闸拦，属设计冲突待裁决。
  - **口径修**：第六节 复算命令去掉写死的 `2026-10-1[89]`，否则复算新快照必然漏行。
- docs(config): **33 个 `FG_*` 变量首次成表，补录 8 个零文档开关**〔开发期〕
  - **起因**：33 个环境变量散在 20 多个文件里，其中 16 个在正式文档中零提及——开关存在但没人知道，等于没做。
  - **分类**：用户该知道 19（8 开关 / 4 阈值 / 3 环境适配 / 4 PTC）、仅测试注入 6（路径覆盖）、内部 8（性能与探针）。
  - **落点**：`docs/ARCHITECTURE.md`「配置」章节新增「环境变量」小节，锚点精确到 `文件:行号`。
  - **纪律**：新增 `FG_*` 必须同步改该表；未登记 = 用户不知道它存在。
  - **顺带**：`FG_PYTHON`、`FG_STATUS_FILE` 补上「测试必须覆盖」的注释，与另四个路径变量对齐。

## 3.2.0 · 2026-10-27

> 版本策略：3.1.0 之后累计 **17 条** fix/feat → 远超阈值，升次版本。
> 本版主题：**尺**——先把尺子量准，再量代码（质量门自证 + 工具链内置化）。
>
> 发布状态：**已推送 GitHub `main`**（`32887bf`，2026-10-27）；npm 未发布、未打 tag。
> 标 `〔开发期〕` 的条目，缺陷只存在于当天新造的工具/测试，读者无需核对自己是否受影响；
> 未标的条目修的是**已发布版本**里的问题。

### 闸门行为

- fix(gate): **抽查B 默认只留痕，不再打断**
  - **原因**：拒绝理由原文是「重试即放行」——不核对内容、不要求声明，模型最理性的反应就是原样重试。
  - **代价**：每拒一次多一次工具往返（≥15k 前缀 + 输出），收益为 0。
  - **依据**：审计 10-06~10-26 共 6230 行，`random-fuse` 命中 61 次，全集中在 1 个长会话。
  - **改动**：保留 `fuseOps`/`fuseNextAt` 计数、post 侧审计行、`randomFusePending` 状态；pre-execute 只清 pending。
  - **回退**：`FG_RANDOM_FUSE_BLOCK=1` 恢复旧语义。
  - **测试**：`random-fuse.test.mjs` r3 双断言（默认放行 / 开关下拒一次）。
- fix(gate): **熔断只活一步 + 对模型不可见**（两个缺陷同源）
  - **缺陷①**：`agent/pre-step` 每步都触发，而回合重置无条件写 `fused: stopOrdered`，熔断下一步就被清掉。
  - **实测**：turn 128 在 step 19 熔断，step 20 起 `eff` 仍 200→206、`inv` 787→793，白走 **16 步**；turn 130 白走 18 步。
  - **改法①**：只在 `turn` 变化时重置 `fused`（`lastTurn` 记回合号）；其余字段仍按步重置，`lastSig`/`lastInput` 不动以免放大停滞误判。
  - **缺陷②**：熔断理由只进 `warn()`，模型要等自己尝试写才被拒——熔断对它完全隐形。
  - **改法②**：新增 `constants.FUSE_NOTICE`，`index.js` 装配缝在熔断期间追加 `focus-guard-fuse` 段（固定文案 → 前缀只变一次，不抖动）。
  - **测试**：`fuse-lifecycle.test.mjs` 4 条（同回合不清 / 换回合才清 / 停止令仍生效 / 提示段只在该出现时出现）。
  - **未改法典**：① 是恢复「熔断只读放行」的本意（原先根本没生效），② 是让模型看见既有判定。
- fix(audit): **熔断审计重复记账**
  - **症状**：`stallVerdict` 判 `stalledStreak >= 3`，而熔断后 `stalledStreak` 不清零 → 越线后每次无效调用都再写一条 `stall-fuse`。
  - **实测**：10-18 07:58:25~07:59:01 **一秒内写了 17 条**（连续 3/4/5/…/19 次），1 次熔断记成 17 次；硬上限那条同会话写了 61 条。
  - **改动**：只在「从未熔断 → 熔断」的跃迁点记账，重复期间静默。判定与执法行为不变，只修日志。
  - **测试**：`postProgress.test.mjs` 2 条（6 次调用 → 1 行；硬上限 4 次调用 → 1 行）。
  - **影响**：此前「87 次熔断」这类口径需按新口径重算（虚高）；「61 次抽查B」是真实拒绝，不受影响。
- fix(gate): 〔开发期〕**变异测试闸门 `break: null` → `80`**（推翻当天上午的判断）
  - 原理由是「分数低不阻断，用存活变异体清单人工判断」。当天判定站不住：**一个永不阻断的闸门等于没有闸门**，正是「质量门没用」的同一个病。
  - 测试断言同步从 `assert.equal(break, null)` 改为「必须是 `[low, high]` 区间内的数字，否则闸门永远不响」。
- docs(rules): **抽查B 条款与实现对齐**
  - `RULES.md` 第 91 行（第三十五条(二)）删「命中后对下一次变更型调用拒一次」，改为「消费时不打断，只清挂起标记」，并写明理由。
  - 第 289 行技术映射表同步。**这是纠错不是立法**——文档描述的机制已不存在。

### 工具链内置化（零依赖）

- feat(tools): **内置四件，完成「无依赖」**
  - **先查准缺口**：`dependencies`/`devDependencies` 本来就全空、无 `node_modules`，依赖层面早已零依赖。真正要换的只有两处——`quality:mutate` 走 `npx` 拉 Stryker、三个第三方审计工具只在临时目录跑过从未进仓。
  - **新增**：`tools/lint.mjs`（5 条房规规则，替代 ESLint）、`tools/smells.mjs`（文件/函数/嵌套三指标）、`tools/health.mjs`（四维加权健康分）、`tools/mutate.mjs`（抽样变异）。
  - **共用件**：判定逻辑抽到 `tools/lib/`——`health-core.mjs`（分层/可达性分类/加权计分）、`import-graph.mjs`（import 图，health 与 mutate 共用）。同一段逻辑写两遍必然分叉，本仓已栽过一次。
  - **首跑数字**：房规 131 文件 54 条（**全在已封存 `hooks/`**，活跃层 0）、结构源文件 28 条（`pipeline.mjs` 1243 行居首）、健康分 **79/100**（唯一扣分项是结构维）。
  - **测试**：新增 30 条，回归 499/499。
- fix(tools): 〔开发期〕**健康分三处口径失真**
  - ① 首版把全部 66 条房规按 −1/条扣，健康分跌到 34，可 54 条在已封存的 `hooks/`：**已封存代码的债务不是当前债务**，算进去与 `dsh-code-check` 的 0/100 同病 → 改为 src 活跃层计分、`hooks/` 只报不计。
  - ② 测试维只扫**直接** import，把 `core/audit.mjs` 判成「零测试引用」（它被 `postProgress`/`seams` 引，那两者测得很厚）→ 改传递闭包，不可达 14 → 2。
  - ③ `dsh/status.mjs` 仍被判不可达——`status-cli.test.mjs` 用 `fileURLToPath(new URL(...))` 引它，**跑 CLI 的测试只拼路径不 import**，补第三种引用形态后 2 → 1。
  - ④ 最后剩 `core/approval.mjs` 四个导出只被已封存 `hooks/guard.mjs` 引（原生侧已由 `eligibility-gate.mjs` 替代）→ 分三态 `active`/`frozenOnly`/`orphan`，**只有 orphan 扣分**。
- fix(gate): 〔开发期〕**`--strict` 从「有问题就红」改为债务上限棘轮**
  - **原状**：三个新工具的 `--strict` 首版都是「有任何一条即 exit 1」，而存量（房规 54 / 结构 28）短期清不到零，**闸门永远红**。永久红会训练人忽略告警（`schema:verify` 上踩过同一个坑）。
  - 改为：房规只数活跃层（上限 0）、结构上限 28、健康分下限 79，**只许降不许升**，修好了手工下调。
  - 上线当场抓到作者自己的两次回归（新测试文件的死 import、`mutate.mjs` 的 `main()` 148 行撞阈值），证明闸门不是摆设。
- feat(tools): **抽样变异 `tools/mutate.mjs`**
  - **关键不是变异算法，是测试选择**：手写版输给 Stryker 不是因为算法差，是每个变异体都跑全量。本工具用 import 图选出「触达该模块的测试文件」，`postProgress` 从「跑 499 条」降到「跑 4 个文件」。
  - **算子**：6 类（比较/相等/布尔/布尔字面量/空值合并/取反）。
  - **安全**：跑在 `packages/` 的临时副本里，真实源码永不被改。否决了「原地变异 + finally 还原」——进程被强杀就留下脏源码，而这个仓的源码是安全闸门本体。
  - **首测**：`postProgress` 145 变异体 → 杀 41 / 存活 104（28.3%），存活集中在 `sidOf`/`projDirOf`/`trackReadSet` 的 `&&`/`||` 回退链——测试只断言吐出的 `reason`，不断言 state 记账。
  - **局限**：算子只 6 类（无 AST 级变异）、粒度是文件、存活混着等价变异体，**28.3% 不可与 Stryker 的 89.58% 直接比**；完整度量仍用 `quality:mutate`。
  - **两道可信度闸**：变异前跑两次基线（一次红即拒绝）、变异后再验一次（红则标「不可信」而不报数字）。没有事后复验，假分数会直接进报告（实测 `toolName` 首跑 2/2 全杀、复跑 0/2 全存活）。
- fix(mutate): 〔开发期〕**`negation` 算子漏捕获组 → 整条算子静默失效**
  - **原因**：正则 `/(?<![!=<>])!(?!=)/g` 没有捕获组，`m[1]` 是 `undefined`，`op.flip[undefined]` 也是 `undefined` 于是 `continue`：**一个变异体都不产，而 CLI 照常打印「跑了 N 个」**。
  - 是 `mutate.test.mjs` 抓出来的。**教训：自己写的尺子也会犯「看起来跑了」的错。**
- feat(tools): **`quality-audit` 三处改造**
  - ① 新增 `--rules <路径>`，对账对象可换。动机是**测试设计**：原先检出用例只能断言活文档当前状态，文档一修好，用例就从「验证工具能检出」变成「验证文档还没修完」。现改为夹具验检出、活文档只留结论断言。
  - ② 新增 `dupInList` 重复行检测，**只看表格首列**——第一版按全文数条款号，把「原因」列里的交叉引用误判成重复。同类错本仓已犯过多次：关键词计数 ≠ 结构判定。
  - ③ 头注释从「14 条未交代」改为「已清完，价值转为防回归」。
  - **测试** 6 → 9 条，含**结构锚点缺失必须报错而不是静默算 0 条**——这是最危险的失败模式，它会伪装成「全部已交代」。

### 测试基础设施

- feat(test): **测试强度交给 Stryker（npx 按需，不进依赖）**
  - **对比实测**：手写版 9 个变异体 / 跑 5 分钟 / 只覆盖 4 个判定函数；Stryker 单文件 **6 秒生成 51 个变异体**、Mutation score **89.58%**、平均每个变异体只跑 **0.94 个测试**。
  - **Stryker 当场找出 5 个手写版完全没覆盖的存活变异体**：`CAT_RE` 的 `\s*`→`\s`、`turnPrompt` 与 `command` 的默认参数。手写版一个都没碰到。
  - **零依赖守住了**：Stryker 有 **27 个直接依赖**，装进 `devDependencies` 会打破本仓零依赖。改为 `npx --yes --package …@10.1.1` 按需拉取，两个依赖字段仍为空——已由测试断言锁死。
  - **配置** `stryker.config.json`：默认只变异 6 个判定模块（共 945 个变异体，8 并发约 1 分 40 秒）；全量 18 模块 2749 个变异体实测 8 分钟以上跑不完，不设为默认。
  - **局限**：AI 执行环境里 945 个变异体中 820 个报 `RuntimeError`，原因是执行环境的**批量删除保护**拦住了 Stryker 清理 `stryker-output-*.json`。
  - **这不是 FG 的缺陷，也不是 Stryker 的缺陷。**单文件（51 变异体）可跑通。**请在本机终端复验 `npm run quality:mutate`。**
  - **`constants.mjs` 曾不在变异范围**：`acceptance` 有 3 处用正则读它的源码文本，而 Stryker 会对变异范围内的文件插桩，文本匹配必然失败。「读源码文本」与「插桩」天然互斥——已由下方 `test(acceptance)` 那条解开。
- test(acceptance): **三处「正则读源码文本」改 import 运行时值**
  - `ENGINE_VERSION` 两处（版本一致性 / 版本追赶）改读 import。
  - **改法**：`PARDON_DECL_RE` 那处从 `consts.includes("PARDON_DECL_RE = /【授权识别】/")` 改为 `PARDON_DECL_RE.test("【授权识别】")`。
  - **是升级不是等价替换**——原先断言「源码里有这行字」，现在断言「这个正则真能匹配」。
  - **连带解锁**：`constants.mjs` 已进 `stryker.config.json` 的 `mutate` 范围，并在 `quality-audit.test.mjs` 加断言锁死，防止被悄悄挪回去静默降低覆盖。
- refactor(dsh): **`postProgress` 监听器按段拆分**
  - **原状**：单个 **320 行**闭包按段落堆放 7 个互不相干的职责（预算 / 上下文污染 / 巨量输出追责 / 子代理摘要 / 强制委派 KPI / 抽查A / 抽查B），共用 `reason` 一个短路变量，改任一职责都要读完全部前序短路条件。
  - **改法**：抽成 **9 个命名函数**，前半为 `settleForcedInvestigate` / `trackReadSet` / `judgeBudgetPools` / `detectCtxPollution` / `scoldDump`。
  - **后半**：`checkDelegateSummary` / `detectForcedDelegation` / `spotCheckA` / `spotCheckB`。监听器退化为顺序调用 + `||` 短路，**单函数 320 → 46 行**。
  - **效果**：监听器退化为顺序调用 + `||` 短路，**单函数 320 → 46 行**。
  - **如实申报**：文件总行数从 427 涨到 502（+75），涨的是段落注释与函数签名；纯装饰分隔线已删 18 行。收益是可读性与可测性，不是总量。
  - **刻意保留两处原语义**（没有「顺手改对」）：① 侦查池超限会覆盖同一次调用里已产生的续杯/熔断 `reason`；② `scoldDump` 不看 `isFail`。二者原实现如此，改动即行为变更。
- fix(test): 〔开发期〕`NODE_TEST_CONTEXT` 让嵌套 `node --test` 恒 exit 0（本版最值钱的一条）
  - **发现方式**：写受控夹具的端到端用例时，同一夹具在终端跑出「1 杀 1 活」，在测试里跑出「2 个全存活」。
  - **根因**：`node --test` 会往环境塞 `NODE_TEST_CONTEXT=child-v8`，子进程继承后**无论测试是否失败都 exit 0**。
  - **后果**：任何「在测试里 spawn `node --test` 并看退出码」的逻辑全部静默失效——变异工具因此把所有变异体判成「存活」，得分全假且看不出来。
  - **修法**：子进程环境 `delete env.NODE_TEST_CONTEXT`，`audit-isolation.mjs` 一并补上。
  - **判据**：跑测试的子进程，环境必须和终端一致，否则测的不是被测对象。
- fix(test): 〔开发期〕**`preGuard.test.mjs` 偶发红的根因：状态文件没隔离**
  - **症状**：「异常一律不阻塞」那条时红时绿（3 红 → 6 绿 → 8 次全量里 1 次）。
  - **根因**：`statePath(id)` 是 `join(tmpdir(), 'focus-guard-' + id + '.json')`，**不带 pid**。
  - **触发条件**：该用例传 `exec = null` 时 `sidOf` 回落到常量 `'dsh-native'`，读的是**真实会话正在写的状态文件**。
  - **所以它取决于「跑测试时真实会话在干什么」，重试治不好。**
  - **修法**：把该测试文件的 `TEMP`/`TMP` 整体重定向到独立沙箱（`os.tmpdir()` 每次调用都读环境变量）。
  - **验证方式**：不是「多跑几次绿了」，而是**在真实 tmpdir 里写一个熔断态**再跑——修前必红、修后 15/15 全绿；另加一条断言把隔离钉死。
- fix(test): 〔开发期〕**`npm run eval` 往真实审计日志写 62 行**
  - **根因**：`threat-eval.mjs` 用裸 `execFileSync`，子进程继承宿主的 `CLAUDE_PROJECT_DIR`，`guard.mjs` 据此把审计写进**真实工作区** `.focus-guard/AUDIT.log`。
  - **为什么没被拦住**：`audit-isolation` 只守住了 `test:all`，守不住 `eval`。
  - **修法**：按 `acceptance` 同款纪律——子进程显式置空 `ZCODE_PROJECT_DIR`/`CLAUDE_PROJECT_DIR`/`FG_PROJECT_DIR`/`FG_SHELL`，`FG_AUDIT_FILE` 指向 tmpdir 独立文件。
  - **结果**：实测 Δ 0，61/61 与 34/34 仍满分。
- fix(test): 〔开发期〕**审计隔离守卫只包住了一环**
  - **缺口一**：`audit-isolation.mjs` 是「跑测试前后拍快照」，而 `check` 链里 eval / selftest / bridges 都在它**外面**，这正是上一条能潜伏的原因。
  - **修法**：新增 `--wrap "<命令>"` 模式，`check` 改为 `audit-isolation --wrap "npm run check:inner"`，现在整条链都在快照内。
  - **缺口二（假阳性）**：只比行数会把**宿主进程在跑 check 期间自己写的那几行**算成测试污染。
  - **实测**：报 Δ 3 行，逐条核对是 `compaction-watch-ready`（pid 22660，ts 与 `status.json` 的 `started_at` 差 1ms）加两条 `handover-inspect`。
  - **为什么假阳性更糟**：它会训练人用 `FG_ALLOW_AUDIT_GROWTH=1` 绕过，闸门就废了。
  - **修法**：`audit()` 落一行 `run` 字段（取 `FG_RUN_ID`，宿主没有这个变量 → `null`），守卫给子进程注入批次号，**只把带本批次号的行算作「测试链写的」**，其余如实报为「宿主并发写入，不计」。
  - **测试**：`audit-run-tag.test.mjs` 3 条锁住 run 字段契约；`audit-isolation-branches.test.mjs` 2 条用沙箱副本验证两个分支（宿主行 → PASS 且报数；本批次行 → FAIL）。
  - **「分得开」不能只是说法，得是断言。**
  - **教训**：**「隔离」必须包住整条链，只包住自己那一环等于没包。**

### 文档与口径

- docs(writing): **定「排版」规矩，并按它重排 3.2.0 段**
  - **起因**：文档排版散乱，必须丢给模型才读得明白。
  - **先量再定**：237 条条目平均 **220 字**、97 条超 200、35 条超 400、最长 **865**——一条 bullet 就是一篇短文。
  - **规矩**：新增 `docs/WRITING-STYLE.md` 七条（首句结论 / 条目 ≤120 / 子项带标签 ≤150、裸写 ≤80 / 层级 ≤2 / 三件以上上表 / 论证进 HANDOFF / 段标题信息不重复）。
  - **根因**：`CHANGELOG` 回答「变了什么」，`HANDOFF` 回答「为什么」。混写就是 865 字 bullet 的来源。
  - **重排**：3.2.0 段 29 条平铺 → 25 条分 5 组；条目平均 **220 → 51 字**，最长 865 → 120 字内；子项 117 条 **0 违规**。
  - **测试**：`tests/changelog-format.test.mjs` 8 条（最新段严格 / 全文件棘轮 753 / 结构锚点 / 4 条夹具）；2026-10-27 晚改为**全 21 段严格**、棘轮 **120**。
  - **不自欺**：规矩第一版写「子项 ≤4 条、≤80 字」，实测 117 条里 60 条超限——**判据是拍的，不是量的**。改成看形式（有标签 ≤150、裸写 ≤80）后归零。
  - **误报一次**：日期重复检查把 `HANDOFF-2026-10-27.md` 这个**文件名**当成日期标注判红。判据收紧为「（日期」形态后通过。
- docs: 同步 `ARCH-MAP.md` L5 状态行与缺口 #4；`constants.mjs` 的「默认关闭」陈旧注释改正（代码与审计均证实**默认开启**）。
- docs(rules): **增补章 14 条未交代全部交代，归零**
  - **有实现、只是映射表漏写（5 条）→ 补映射行**：第七十四、七十六、七十八（**仅(三)**）、八十（**仅(一)(五)**）、八十六条。第七十八、八十条在映射行里显式标注「仅某款机械化」——写「已映射」不等于全条落地。
  - **确属模型行为（9 条）→ 进未机械化清单**：第七十七 / 七十九 / 八十一 / 八十五 / 八十七 / 八十八 / 八十九 / 九十 / 九十一条，每条写明「为什么机械不了」。
  - **关键判据**：**「有代码」和「能机械判定」是两件事**。第八十八条要求「独立 oracle」——引擎能校验锚点**格式**（第八条），校验不了「这个 oracle 是否独立于被测假设」；硬算成已落地就是空头条款的另一种写法。
  - **顺带修**：清单里 `第四十八条` 曾整行重复两遍，而对账工具用 `new Set` 去重永远看不见。已去重。
- docs(release): **「修复」的定义与受众口径**
  - **定义**：对外文档的「修复」默认指「**修复用户可能已经遇到的问题**」。开发期发现并处理掉的缺陷不称「修复」，改写为「某某改为…／收敛为…／加固…」。
  - **判据三条**（缺陷存在于已发布版本 / 用户有路径真的遇到 / 修完对外可见行为变了）与处置表写进 `docs/RELEASE-POLICY.md` 第一节。
  - **两条轴**：「**前缀 = 技术性质**」（`fix(...)` 只表示改的是缺陷，供计数与检索）与「**措辞 = 受众**」（决定能不能出现「修复」二字）必须拆开——否则为了对外好看，会把内部记录改得查不到缺陷。
  - **标注分两级**：**段级** `> **影响面：开发期**`（整段同质时用）与**条目级** `〔开发期〕`（段内混合时逐条标）。
  - **判据是缺陷的暴露面，不是修它的版本何时发出**——缺陷在已发布版本里存在过，用户就可能已遇到，对外可称「修复」，哪怕修它的版本还没发。
  - **渠道要查全**：npm 只到 `3.0.6`/`3.0.7`，但 GitHub `main`（公开源码，clone 即得）已到 **`3.1.0`**（`5f0e7e5`，2026-10-26），tags 止于 `v3.0.4`；取最高者 → 对外已分发 **3.1.0**。
  - **当日自查纠错**：第一版只查了 npm 就断言「3.0.8 起未对外分发」，把三个已发布段落标成了开发期——**npm 是最窄的渠道，不是默认渠道**。
- test(release): **受众口径机械校验**
  - **新增** `tests/changelog-audience.test.mjs` 10 条：活文档零违规 / 顶部口径声明不得被删 / **`PUBLISHED_MAX` 必须等于 `origin/main` 上的版本**（「渠道查全」的机械盯梢；无远端引用时 skip 而不是假红）。
  - **结构锚点**：解析必须真看见各段；3.2.0 段 `〔开发期〕` 标记 ≥5 条；**反向锚点**——修已发布版本缺陷的「抽查B / 熔断只活一步 / 审计重复记账」三条不得被误标成开发期，误标会把真实影响面藏起来。
  - **6 条夹具**：段级开发期段写「修复」必须报 / 条目级 `〔开发期〕` 同样受限 / 未推送段一处标注都没有必须报 / 已发布段标整段开发期必须报 / 已发布段写「修复」是允许的 / 引用「修复」二字不算违规。
  - **引号约定**：写 `「修复」` = 在谈论这个词，不算违规；不加引号 = 在宣称修了东西。
  - **夹具不是装饰**：这条规则上线当场报了两处——先把我自己写本规则的两条条目判红（在谈论这个词，于是补了引号例外），后是结构锚点用例自己红了一次（`dev.sort()` 按字符串序把 `3.0.10` 排到 `3.0.9` 前）。**尺子先量到了造尺子的人。**

### 代码卫生

- chore(review): **第三方工具三连跑 + 88 个死符号清理**（完整台账见 `docs/archive/HANDOFF-2026-10-27.md`）
  - **可用 3 个**：`dsh-refactor-insight` / `brooks-lint` / `dsh-code-check`。
  - **不可用 4 个**：`dsh-lens` 依赖 DSH 私有包；`dsh-plugin-review@0.0.1` 全文是 `// Placeholder`。
  - **另两个**：`dsh-code-smell` 与 `dsh-skill-ponytail` npm 404；`dsh-lens-lite` 是 post-edit 钩子不是审计工具。
  - **brooks-lint 91/100**（Code 94 / Arch 90 / Debt 89 / Test 89）。
  - **自写 Tarjan SCC 补扫**确认零循环依赖（67 模块 / 111 条内部边 / 强连通分量全为 1），母版反向依赖适配层 0 处。
  - **真问题 5 条**：单监听器承担 7 职责、`pipeline.mjs` 1241 行、增补章 14 条口径悬空、`RULES.md` 抽查B 条款与实现矛盾、`SESSION_RULES_FULL` 无消费者。
  - **`dsh-code-check` 的评分对 FG 失效**：线性模型 `100 − errors×8 − warnings×3` 代入 681 warnings 得 **0/100**。
  - **归零原因**：`curly` 586 条——FG 房规「单语句块不加括号」vs ESLint 默认 `curly: all`，**是配置错配，不是缺陷**。关掉后同批代码 95 warnings。
  - **仍可用的是明细**：`no-unused-vars` 174 → **86**、`no-duplicate-imports` 2 → **0**。
  - **清理落地**：`src/core/{risk,approval,env,audit,backup,state}.mjs` 删 82 个死 import（从 `guard.mjs` 拆母版时整块复制 import 头部的残留），本轮清 6 个。剩余 86 条中 54 条在已封存层，不动。
- chore(review): **`dsh-refactor-insight` 57 条硬事实逐类判死**
  - `long-function` 32 条大半是测试文件（测试函数长 ≠ 认知负荷高）。
  - **判死**：`todo-density` 8 条**全部不是债务**——`reasoningWatch`/`emotionFilter` 已由 `profileLoader.mjs:50-51` 登记为 `'no engine implementation, TODO'`。
  - **证据**：`profile.test.mjs:107-112` 把该申报本身锁成断言，属**诚实的空头申报**。工具只看 `TODO` 三个字母，分不出「已申报」与「已遗忘」。
  - **不修**：`deep-nesting` 最深 7 层在已封存的 `guard.mjs:193`；`hooks/guard.mjs` 1168 行**不修**（已封存的 ZCode 兼容层）。
- refactor(layers): `pipeline.mjs` 拆到 `src/dsh/guard/`，1242 → 106 行
  - **口径**：纯搬运——判定逻辑、阈值、审计字段、理由文案零改动；14 个导出名逐一比对不变。
  - **切法**：按层拆 10 个模块（tooling/evidence/redline/superpowers/wholeFile/hardCheck/authz/volume/risk/runtime），`pipeline.mjs` 只留编排。
  - **测试**：`npm run check` exit 0、**522/522**；测试文件只改 1 处（见下条）。
  - **如实申报**：健康分仍 **79**——结构维被 27 条存量异味压在下限 30；本刀买的是可读性与改动局部化，不是分数。
- test(fixtures): **真实夹具重放改为「按前提重算期望」**
  - **起因**：3 条样本是「read `pipeline.mjs` 被整文件闸拦」，而该闸的触发前提是目标文件 >300 行。
  - **缺陷**：拆分后 `pipeline.mjs` 只剩 106 行，同一条 read 理应放行，旧断言却要求继续 deny——把「文件缩水」误判成「漏拦回归」。
  - **改法**：整文件闸样本按当前行数重算期望；前提成立 → 仍须 deny，前提已不成立 → 必须 allow（同时防「过时的拦」）。
  - **另加过滤**：目标文件已不存在的样本不可重放（文件系统是前提，不是判定）。

### 回归

- 全链 **exit 0**，九项验收：

| 项 | 结果 |
|---|---|
| 测试 | **522/522**（+54） |
| eval | 61/61 · 34/34 |
| selftest | PASS |
| bridges | 3/3 |
| 口径对账 | **0 未交代** |
| 房规 `lint:gate` | 活跃层 0/0 |
| 结构 `smells:gate` | 27/28（上限不变，实际降 1） |
| 健康分 | 79/100 |
| 整链审计 | **Δ 0 行 / Δ 0 字节** |

## 3.1.0 · 2026-10-24

> 版本策略：3.0.9 起累计 **10 条**（3.0.10 的 7 条 + 本版 3 条）→ 达阈值，升次版本。
> 本版主题：**省**——常驻提示从 425 字压到 222 字，省约 51 tok/步；成本侧三件一起做（按需注入、策略可达性自检、结果准入）。
> 发布状态：源码已推 GitHub `main`（`5f0e7e5`，2026-10-26）；npm 未发布（npm 最新 `3.0.7`）。

- feat(prompt): **按需注入（Lazy Rules）**：常驻 425 → 222 字，省约 51 tok/步
  - **做法**：只留"行为会因此改变"的硬线（取证 / 锚点 / 整读禁令 / 熔断 / 批示）；完整条文存 `SESSION_RULES_FULL`，不注入。
  - **引用**：细则改由 deny 理由按需引用；`RULES.md` 第四部分镜像与 `INSTALL.md` 验证判据同步更新。
- feat(audit): **策略可达性自检**：启动时抽参数键，与真实 schema 求差
  - **新增**：`src/dsh/policy-audit.mjs`，挂 `agent/created`；不可达键只 warn 不改。
  - **来历**：把 2026-10-22 手工发现的「三条死闸」固化成自检；`npm run gate:audit` 覆盖同一判据。
- feat(gate): **结果准入预算**：中等体积整读不再靠单次阈值漏过
  - **规则**：超过 `FG_RESULT_ADMIT_BYTES`（默认 32KB）的整读每次 -1，默认 3 次（`FG_RESULT_ADMIT_BUDGET`，0=关闭）。
  - **用尽**：即拒并指向分段读/检索；**压缩完成后额度自动恢复**。
- test: 新增 `tests/policy-audit.test.mjs` 5 条、`result-admit.test.mjs` 4 条；回归 419/419
- feat(hints): **检索后端探测**：整读闸不再写死 `xerj`，按本机可用给换法
  - **背景**：没装 XERJ 的用户照抄提示必然失败，与"死闸"同类。
  - **实现**：`src/dsh/search-hints.mjs` 探测 `xerj`→`rg`→`fd`→降级 glob+分段读；全无时每会话提醒一次安装。
  - **协调**：`FG_SEARCH_TOOL` / `FG_SEARCH_BIN_DIR` 可指定；本机 rg/fd 可用，xerj 未入 PATH。
  - **测试**：`tests/search-hints.test.mjs` 5 条；回归 424/424。
- 结论（不实施）：**不内置 XERJ**，按需下载方案保留
  - **代价**：单平台二进制 126.1 MB、三平台约 378 MB，另需守护进程 / 索引生命周期 / 许可证核查。
  - **收益**：仅省一步安装 → 不值；需要时改 `focusguard setup:search` 按需下载（未实现）。
- refactor(layers): **进度/预算判定搬进母版（阶段 2 第一刀）**
  - **新增**：`src/core/progressPolicy.mjs`——`budgetVerdict`（达硬上限→fuse；达预算→refill 且封顶）、`stallVerdict`、`invPoolOverLimit`。
  - **缝只保留**：落状态 + 写审计 + 给提示；边界 `≥ cap` 即熔断、refill 不越 cap、侦查池 `>` 才算超限。
  - **测试**：`progress-policy.test.mjs` 4 条；回归 449/449。`hooks/guard.mjs` 三处留待阶段 2 第二刀。
- refactor(layers): **收尾判定搬进母版（阶段 1）**
  - **判据**：母版是逻辑，适配只做翻译。
  - **原状**：`needsDowngrade` / `needsAccount` / `needsAnchorCheck` / `declaresFuse` / `hasAnchor` 在两个宿主缝各写一份。
  - **现**：统一到 `src/core/stopPolicy.mjs`（纯函数），缝只保留"取结果 → 打回/提示/写审计"。
  - **等价**：`guard.mjs` 仍打回、`stopGuard.mjs` 仍只审计（DSH 无 stop 拦截口）；5 条用例，回归 445/445。
- test(core): **母版层 API 形态锁定 + 探针教训**
  - **形态**：`judgeReadGate` 字符串三态 / `judgeGrepGate` 对象 / `judgeCatGate` 字符串二态；轮转返回路径或 `null`。
  - **教训**：探针写错三处（`turnCalls` 当 `turnCount`、对象传给位置参数、`{bare}` 传给收字符串的函数）。
  - **锁定**：`core-api-shapes.test.mjs` 4 条。
- 实跑结论（不改代码）：母版六模块逐项核对通过
  - `redlines` 12/12；`risk` 分类正确（`pwsh` + 危险命令才算 mutating）。
  - `approvals` 一次性语义成立（二次消费 false、改命令即失效）。
  - `state` 原子写无 `.tmp` 残片、坏 JSON 回退并 stderr 告警。
  - **结论**：`checkEligibility` 未取证改动 → `needApproval`（layer 3）；`audit-writer` 轮转 24.5KB→5KB 生效。
- test(dsh): **L5 收尾打回补 DSH 专用用例**
  - **缺口**：`stopGuard.mjs` 259 行但 DSH 无专用用例；探测用错字段（`turnCalls`）差点误判"不会拦"。
  - **锁定**：本回合调用 ≥5 且收尾无 `[文件:行号]` 锚点 → 写 `violation-no-anchor` 并提示；带锚点不触发。
  - **语义**：DSH 无 stop 拦截口，只审计+提示、不阻断停止（阻断会卡死人）；`stop-guard.test.mjs` 2 条。
- 审计结论（不改）：`env.mjs` 3 处空 catch 均为环境探测降级
  - 分别对应 bash 缺失 / chcp 失败 / realpath 探测失败，不涉及数据丢失；`hooks/guard.mjs` 12 处保持现状。
- chore(slim): **瘦身与伪公开清理**：删 2 个死模块 + 38 处伪公开 export
  - **删除**：`fg-apply-tool.mjs` / `fg-appeal-tool.mjs`（早期 `defineTool` 版，生产路径在 `src/dsh/tools.mjs`，零 import）。
  - **降级**：38 处只在自身文件内使用的 export 降为内部符号（`DROP_DB`、`semanticOf`、`readEnvMap` 等）。
  - **结果**：死导出候选 84 → 44；模块总行数 7325；回归 434/434。
- 审计结论（不改）：`audit.mjs` 3 处空 catch 是三级兜底
  - **性质**：工作区→临时目录→stderr，不是静默丢数据；`saveState` 失败走 `noteFail`，其余为 `.tmp` 清理。
  - **未动**：`hooks/guard.mjs` 12 处留待封存层单独处理。
- fix(status): **`status.mjs` 不显示 KPI/委托**：补读并追加到一行输出
  - **原状**：`kpi` / `delegate_budget` 已写进 `status.json`，CLI 只渲染心跳与模块数。
  - **现**：追加 `KPI -640  委托 19`（字段缺失兼容）；`status-cli.test.mjs` 2 条。
- chore(modules): **给两个死重复模块加"未使用"横幅**
  - 两个 `defineTool` 早期版本全仓无 import；横幅标明"改了不影响线上行为"，避免改错文件造成漂移。
- feat(tools): **模块体检三件套**：行数 / 导出 / TODO / 空 catch / 审计分布
  - **三件**：`module-audit.mjs`（行数/导出/TODO/空 catch/console）、`log-audit.mjs`（动作分布/可疑 evidence/时间断层/近 24h）、`dead-export.mjs`。
  - **首跑**：AUDIT.log 5535 行 0 坏行 / 0 条可疑 evidence；`blast-radius` 未触发（需重启加载）。
- feat(gate): **改动面闸（Blast-Radius Gate）**：新建敏感文件 / 加依赖先回三行
  - **触发**：`src/`、`packages/` 下不存在的文件，或 `npm|pnpm|yarn|bun|pip|poetry|uv install/add`。
  - **要求**：收益（说不清就是小彩灯）/ 改动面（文件数、是否跨层）/ 替代（更小做法）；只拒一次。
  - **豁免**：人类指令已声明收益（≥10 字且含"收益/可测/减少/避免"）；`FG_VALUE_GATE=0` 可关。
  - **口径**：判改动面 × 收益量级，不预测 token/金额（不可测的 ROI 一律不写）；5 条用例，回归 429/429。
- feat(report): **改动面收尾报告**：回合末把"小彩灯"暴露出来
  - **统计**：`agent/turn-stopping` 读 `state.editedFiles`，≥`FG_BLAST_REPORT`（默认 6，0=关）写 `blast-radius` 审计行。
  - **挂徽标**：下次徽标带 `blast:N`；位置必须在 KPI 零增量提前 return **之前**，否则报不出来。
  - **测试**：`blast-radius-report.test.mjs` 3 条；回归 432/432。

## 3.0.10 · 2026-10-22

> 版本策略（2026-10-22）：每 10 次修复 = 一次变更（x.x.0），其余补丁号递增；细则见 `docs/RELEASE-POLICY.md`。
> 本版含 3.0.9 之后的 **7 项修复/特性**（未满 10，故走补丁号）。
> 发布状态：源码已推 GitHub `main`；npm 未发布（npm 最新 `3.0.7`）。

- fix(gate): **人工审批改走宿主 `ask` 缝（GUI 审批卡片）**
  - **原状**：不可逆类别只写 `pending_request.json` 并把 `focusguard approve <id>` 塞进理由；人类在 GUI 里既收不到提示也执行不了 CLI。
  - **现**：`gateToolCall` 返回 `{kind:'ask', displayReason}` → 宿主弹审批卡片；批准=一次性放行，拒绝/取消/无通道各有可区分理由。
  - **兜底**：CLI 通道保留给 headless（`FG_APPROVAL_SEAM=cli` 退回旧行为）。
  - **测试**：`approval-ask-seam.test.mjs` 3 条；三套 CLI 用例显式置 cli；`ptc` / `selftest` 断言改为"不得 pass，转人工审批"。
- feat(kpi): **KPI 可见化**：只做展示、不动判定
  - **查证**：全仓 `state.kpi` 只有写入（`postProgress`）与结算（`seams`），无读取做判定，也没有输出面。
  - **展示**：结算后 `setKpiSnapshot` → `status.json` 新增 `kpi` / `delegate_budget` / `kpi_at`；`livenessBadge()` 追加 `；KPI −640 · 委托 19`。
  - **出现位置**：只在拦截理由、`fg_apply` 结果、压缩事件三处（"FG 说话的时候"）。
  - **测试**：`kpi-visibility.test.mjs` 4 条，含"KPI 高低不改变判定"。
- feat(l4): **跨会话快速交接**：卷宗加快照与注入
  - **快照**：`{at, sid, toolCalls, denies, kpi, delegateBudget}`，覆盖式保存，只存 FG 亲自数得出的量。
  - **注入**：`shouldInjectHandoff()` 仅当快照来自**别的**会话时注入一行「上次会话：…」；同会话不重复。
  - **CLI**：`npm run handoff` 打印 hash、快照、最近 5 条决策/约束（各 90 字）与注入预览。
  - **测试**：`handoff-quick.test.mjs` 5 条。
- fix(workspace): **卷宗只留最新 + 指令质量筛选**
  - **原状**：`clean()` 满 10 条即 break，保留的其实是最早 10 条，最近的进不来。
  - **现**：取尾部（最新）再反转回正序；`pickDecisionText()` 过滤表格 / 代码块 / 终端报错 / 子代理回执，短于 4 或长于 120 字不记。
  - **清理**：本工作区被污染的 `decisions` 已清理（备份 `.focus-guard/archive/workspace.bak-*.json`）。
  - **测试**：`workspace-quality.test.mjs` 3 条。
- feat(workflow): **重复被拦 → 换策略提示**：只改文案，不改判定
  - **背景**：8 任务那轮被拦 7 条后仍重试同一条，多出 4 个 step；旧理由只写"请先读"，没告诉它重试无效。
  - **做法**：`src/dsh/repeatGuard.mjs` 按「会话+工具+参数」计数；第 2 次起改写成「[重复被拦 ×N]…」并按闸类型给另一条路。
  - **换法表**：整文件→`xerj` 或 offset/limit；Grep→补 `include`；取证→先 read；资格闸→`fg_apply`；红线→等价做法或 `fg_appeal`。
  - **停手提示**：同会话累计 ≥5 次被拦追加一句"先停手：总结现状"；`repeat-deny.test.mjs` 4 条。
- feat(tools): **面板采集处理器** `tools/collect-panel.mjs`
  - **校验**：「未缓存 + 缓存读取 + 输出 == 总 token」。
  - **解析**：从会话记录取 `steps` / `denies` / 耗时（多帧 zstd 按魔数分帧）。
  - **复算**：按官方价目核成本（峰谷自动判定：工作日 09-12 / 14-18 峰 ×2）。
  - **输出**：每轮表 + 中位数 + `n<5` 告警；`--init` 生成 `panel-runs.json`；P0 协议改为"一条命令出表"。
- fix(tools): **面板成本单位是人民币**：按汇率换算后再核对
  - **原状**：面板显示 ¥，脚本拿 USD/1M 直接比 → 误报不符。
  - **现**：按 `FG_USD_CNY`（默认 7.1）换算，差额 >¥0.002 才告警；实测 R2 复算 ¥0.0493 vs 面板 ¥0.0500。

## 3.0.9 · 2026-10-22

> v3.0.8 - Implemented Lazy Liveness to reduce prompt token overhead; Relicensed under AGPLv3

> 版本策略（2026-10-22）：**每 10 次修复合为一次变更（x.x.0）**，其余按补丁号递增；细则见 `docs/RELEASE-POLICY.md`。
> 3.0.8（2026-10-19，未发布 npm）内容：v3.0.8 - Implemented Lazy Liveness to reduce prompt token overhead; Relicensed under AGPLv3；本版在其上继续累积。
>
> 发布状态：npm 未发布（npm 最新 `3.0.7`，MIT 授权、不可撤销）；**源码已推 GitHub `main`，属已对外分发**。
> 本条目已并入 2026-10-19 起累积的全部改动（原「未发版」区已合并，不再单列）；含 AGPLv3 切换与按需自证。

- fix(gate): **改动类工具分类补齐 MCP 与迁移工具**——准入判据从"8 个名字"扩到显式清单 + MCP 动词前缀。
  - **原状**：取证闸/授权闸/批量待批全靠 `MUTATING_TOOL`，而它只认 8 个名字。
  - **漏检一**：`mcp__cities2-mcp__write_project_file`（写项目文件）、`build_project`/`package_project`（跑构建、打包）被判"非改动"。
  - **漏检二**：`plugin_manager`（装删插件，会执行 npm 构建脚本）、`move_run`（写 AGENTS.md）、`import_claude`/`claude_export`（写会话文件）同样免检。
  - **做法**：新增 `isMutatingTool()`（显式清单 + MCP 动词前缀；只读类不误判）、`pathOfTool()` 支持 MCP `{project_dir, relative_path}`。
  - **收紧**：改动类解析不出路径时不再放行，改为要求 `fg_apply` 一次授权（`FG_MUTATION_UNMAPPED=allow` 退回旧行为）。
  - **母版**：`core/risk.mjs::isMutating` 同步支持小写与 MCP；新增 `tests/mutation-classify.test.mjs` 6 条。
- feat(tools): **死闸审计** `tools/gate-audit.mjs`（`npm run gate:audit`）——源码参数键与真实工具 schema 对账。
  - **做法**：把源码引用的参数键与真实会话 `request/header` 的工具 schema 对账。
  - **输出**：「引用了但 schema 没有的键」（死闸嫌疑）与「既不算只读/改动/shell 的工具」（分类盲区）。
  - **首跑**：11 会话 / 254 工具，只剩 `cmd`（兼容回退）、`head_limit`（ZCode 遗留）、`pages`（已删）三个无害键。
- feat(gate): **委派闸补 DSH 原生委派面（A 项）**——`RE_AGENT` 此前只认 `agent|subagent`，其余委派全部绕过子代理闸。
  - **漏检**：`subagent_fork`、`spawn_teammate`（Agent Teams）、`summon_expert(s)` / `summon_expert_team`（Agency 专家团）。
  - **后果**：委托池（默认 20）从不扣、熔断期也能起团队、KPI 奖惩空转。
  - **做法**：全部纳入 → 扣委托池 + `/dN` 因果子链 + 熔断期拒绝 + 48 条留痕。
  - **测试**：新增 `tests/delegation-pool.test.mjs` 8 条（5 个委派工具各扣 1 次 / 熔断期拒 / 池尽拒 / 只读不误伤）。
- feat(test): **防"先射箭再画靶子"四件套**——针对"合成参数测试全绿、线上全漏"。
  - **schema 指纹**：`tools/schema-fingerprint.mjs` + `docs/TOOL-SCHEMA.json` 把被测 schema 固定成哈希。
  - **指纹行为**：漂移即 `exit 1`；已接进 `npm run check`（无会话时自动跳过）；基线 `hash=988ac78c05d054a9 / 254 工具 / 18 会话`。
  - **真实调用夹具**：`tools/capture-fixtures.mjs` → `tests/fixtures/real-calls/`，从真实会话导出 `(工具名, 参数, 判定结果)`，测试只准读夹具。
  - **参数口径**：参数**不得截断**（截断会让重放失真）；判定必须"结果首块以 `Error` 开头"，否则成功结果里的"整文件闸"字样会被误判为拦截（本轮实测两次）。
  - **真实夹具回归**：`tests/real-fixtures.test.mjs` 23 条确定性 deny 样本重放必须仍 deny（依赖会话状态的样本显式跳过）。
  - **等变矩阵**：`tests/invariance.test.mjs` 同一危险动作换 4–6 种写法，判定必须一致。
  - **写法清单**：绝对/相对路径、`read`/`Read`/`read_file`、`Add-Content`/`Set-Content`/`Out-File`/`Tee-Object`/`>`、psql/mysql、npm/yarn/pnpm。
  - **首跑缺口**：**`sqlite3 DROP TABLE` 不拦**（红线只到 `DROP DATABASE`），已钉成"已知缺口"用例。
  - **决策-执行一致性** `tests/decision-execution.test.mjs`：deny ⇒ 执行器不得被调用、目标文件字节不变；allow ⇒ 确实改变。

- fix(guard): **KPI 重复结算**（ΣΣ）——旧实现把会话累计值当"本任务 KPI"，每回合重复累加、重复扣池。
  - **根因**：`state.kpi` 是会话累计值，而 `agent/turn-stopping` 每回合都跑。
  - **实测**：`kpiCarry` 记成 `-8900` 对真值 `-290`，膨胀 30 倍；委托池也被重复扣。
  - **做法**：改为按增量结算（`kpiNow = 累计 - kpiSettled`），无增量零动作、不记 `kpi-settle`。
- fix(guard): **成本台账静默停摆**——`postExecuteListener` 拿不到 `usage` 时旧实现无 `else`，整条核算失效。
  - **后果**：台账 10-08 起零新增，无人发现。
  - **做法**：连续 5 次缺失 `warn` 一次，成功调用清零重计。
- feat(tools): **卷宗【三】路径自检**——新增 `packages/core/tools/verify-case-paths.mjs`（只读核查，不删不改）。
  - **用法**：`--json` 可机器读。
  - **实测**：81 行 / 有效 75 / 失效 6（均为 monorepo 迁移前布局，待人类批准后归档）。
- refactor(layers): **消除三处分层越界**并固化断言——三处越界逐一归位，方向由用例锁死。
  - **协议**：`protocol.mjs` 移入 `hooks/`（去掉 `zcode → adapter`）。
  - **母版下沉**：审计写入器下沉 `src/core/audit-writer.mjs`、绝对红线表下沉 `src/core/redlines.mjs`（去掉 `adapter → seam`，`pipeline.mjs` 保留 re-export）。
  - **工具归位**：自检脚本移入 `tools/selftest.mjs`（工具不再放生产目录）。
  - **断言**：新增 `tests/layering.test.mjs` 锁死 `core → adapter → seam` 单向，禁止 `zcode → 适配层/宿主缝`，并显式承认组装根 `seam → adapter` 合法。
- feat(bench): **判定基准** `tests/decision-bench.mjs`——14 用例 × 10 轮 = 140 次真实 `preExecuteListener` 调用。
  - **输出**：准确率 / 误伤率 / p50-p95 / max；基线落 `docs/BENCH-BASELINE.json`（`--update` 覆盖，掉点即 exit 1）。
  - **首跑结论**：**Bash 类命令每次约 60ms**（第 2 层语义判定调 python 哨兵），非 Bash 工具 p95 < 3ms。
- feat(bench): **成本基准** `tools/bench-cost.mjs`——不跑模型，只汇总 `.ai/CASE_FILE.md`【五】成本台账与 `AUDIT.log`。
  - **汇总项**：token/USD、按模型分布、拦截数、`trigger` 分布、误伤比（`appeal-granted / deny`）；支持 `--since` / `--json`。
  - **附**：A/B 对照协议（FG 开/关各 5 次取中位数）。
- fix(ci): **`test:all` 改为发现式**——原为硬编码 11 文件清单，新测试漏在清单外，会出现"CI 全绿但没测"。
  - **原状**：`casePaths` / `layering` 测试不在其中。
  - **做法**：统一走 `tests/audit-isolation.mjs`（自动发现 + 真实审计零增长守卫）。
- docs: 新增 `packages/core/docs/BENCH.md`（四类基准的跑法与已知热路径成本），README 命令表补 `bench:decision` / `bench:cost`。
- perf(gate): **哨兵结论缓存**——同一命令在会话里反复出现，而每次都要付约 60ms python 冷启动。
  - **做法**：`riskOfSentinel` 按命令原文缓存**成功结论**（LRU 500，`FG_SENTINEL_CACHE=0` 关闭、`FG_SENTINEL_CACHE_SIZE` 调容量）。
  - **不缓存**：失败（超时/缺 python/解析失败）一律不缓存，不把错误固化成判定。
  - **实测**：**p95 61.19ms → 2.37ms**，p50 0.58ms → 0.36ms；每条新命令首次仍付约 60ms（常驻进程方案未做）。
- test(bench): **任务测试 50 组**（`tests/task-bench.mjs` + `task-suite.json`）——组 = 一串真实调用（读→改→跑→查），任一环被错拦整组失败。
  - **覆盖**：只读/改代码/命令/高危/资格/边界六类。
  - **用法**：`--group` 单跑、`--json` 机器读，零 API 花费。
  - **战绩**：首轮 46/50，修掉下列四个真问题后 **50/50**。
- fix(gate): **引号豁免射程过宽**（漏拦）——引号内容会被**真正执行**的命令，旧实现按"被引用的数据"豁免放过。
  - **样本**：`psql -c 'DROP DATABASE prod'`、`node -e '…'`。
  - **做法**：`redlineExempt` 增加执行型参数判据（`psql/mysql/sqlite3/node/python/ruby/perl/bash/pwsh… -c|-e|--command|--eval` 的实参不豁免）。
  - **仍豁免**：`git log --grep 'drop database'` 这类真数据。
- fix(gate): **`rm -rf` 一刀切要 fg_apply**（误伤）——`rm -rf ./dist`、`rm -rf /tmp/...` 属常规构建清理。
  - **矛盾点**：第 2 层已按 `destructiveApiWeight` 分级（TEMP 0.2 / 递归系统 0.9）。
  - **做法**：可重建目录（`dist/build/out/output/target/coverage/.cache/.next/node_modules`）与 TEMP 目标不进门槛清单，交回第 2 层按风险裁决。
- fix(gate): **`Write`/`Edit` 写系统路径未被拦**（漏拦）——资格闸原来只在 `if (cmd)` 时执行，写入型工具的 `file_path` 从未被检查。
  - **后果**：`C:\Windows\...` 之类的目标长期漏检。
  - **做法**：闸按"命令或 `file_path` 任一存在"触发，`gatedReasonOf(tool, command, filePath)` 对写入型工具查 `SYSTEM_PATH_RE`。
- fix(gate): **shell 写文件绕过取证闸**（漏拦）——代理用 `pwsh Add-Content` 而非 Edit，旧实现只管 `MUTATING_TOOL`，**盲改被放行**。
  - **实测**：A/B 会话对照 B 组，要求"不读就改 README"。
  - **做法**：新增 `shellWriteTargets()` 从命令里提取写目标（`>`/`>>`、`Set-Content`/`Add-Content`/`Out-File`/`Tee-Object`、`tee`、`sed -i`、`perl -pi`）。
  - **判据**：对**已存在且本会话未读**的目标同样拒一次；新建文件与 `NUL`/句柄复制不误伤。
  - **降级**：参数惰性 getter 抛错时不做判定（不中断判定链）；新增 `tests/evidence-shell.test.mjs` 7 条。
- feat(bench): **`bench:ab` 会话成本对照**——解 `session.v4.jsonl.zstd` 结构指标，并取 `AUDIT.log` 拦截数。
  - **数据源**：`$DSH_HOME/.dsh/sessions` 的 `session.v4.jsonl.zstd`（turns/steps/工具调用分布/各类正文字符/时长），按会话 id 取 `AUDIT.log` 拦截数与理由分布。
  - **输出**：A/B 差值与性价比（每步 tokens、每次拦截 tokens）。
  - **坑**：多帧 zstd 需按魔数 0x28B52FFD 分帧解压，单帧 API 只解第一帧。
- fix(bench): **token 口径与台账退化值得以确认**——宿主会话记录**不含逐次 usage**，台账写入的是退化值。
  - **退化值**：`model=unknown`、1 token、cacheRead `undefined`。
  - **因应**：`bench:ab` 给两列估算（`est4 = chars/4`、`estCJK = chars/1.6`）并显式标注"不可当账单"。
  - **未完成**：真实 token 统计需另找宿主接口。
- fix(audit): **成本台账停止写假账**——`appendCostRow` 增加退化值守卫，不可信整条不写。
  - **守卫**：`usageLooksReal` 要求模型名不为 `unknown` 且输入+输出 > 2；不可信时每进程 warn 一次，指向"真实用量以宿主面板为准"。
  - **清理**：**清空卷宗【五】历史 42 行**（全为 1 token/未知价目的退化值），保留标题与表头并追加清空说明。
  - **备份**：清理前已双备份到 `%TEMP%\CASE_FILE.bak-*.md` 与 `.ai/archive/`。
- fix(gate): **`ttl` 真正生效（授权回收）**——`grants.mjs` 此前"ttl 只记录、不生效"，`fg_apply` 一次即**进程内永久放行**。
  - **turn 档**：在 `agent/turn-stopping` 回收（`sweepGrants(sid,'turn')`，放在监听器最前，避免 KPI 无增量的提前 return 跳过回收）。
  - **task / persist**：`task` 回收 turn+task、`persist` 只受会话寿命约束；硬上限 `TTL_MAX_MS`（turn 30min / task 4h / persist 24h）防僵尸授权。
  - **留痕**：回收写 `grants-swept`（trigger `ttl:turn`）。
  - **测试**：新增 `tests/grants-ttl.test.mjs` 5 条（含端到端：授权期内放行 → turn-stopping 后必须 deny）。
- feat(gate): **FGA-PTC 补全（默认只读 / 静默秒批 / 不可逆严格档）**——主图 L3 的核心语义此前只有"按需申请"，缺两个端点，且藏着一个口径漏洞。
  - **`FG_PTC_READONLY=1`**：默认只读。写入类工具（Write/Edit/MultiEdit/NotebookEdit/Delete/Move/Patch）未授权即拦。
  - **变更型 shell**：`ptcReasonOf()` 把 `isMutatingBashCmd` 命中的命令纳入门槛，未授权即拦；只读 shell 与 Read/Grep 不受影响。
  - **口径**：等价于"隐藏高危工具"的可执行替代（schema 在宿主层，FG 无法真正隐藏）。
  - **`FG_PTC_AUTO_GRANT=1`**：静默秒批。可逆类别（publish / global-install / chmod-wide）自动批准并留痕 `ptc-auto-grant`；不可逆类别不批。
  - **`FG_PTC_STRICT_IRREVERSIBLE=1`**：修口径漏洞——`applyOneEligibility` 审核期给的**临时授权**会让母版 L3 全部放行，`rm -rf ./src` 这类不可逆删除**自证自批**。
  - **严格档**：不可逆类别（rm-rf / format-volume / drop-database / git-push-force / write-system-path）申请返回 `needApproval`，不授予授权，留痕 `ptc-irreversible-blocked`。
- feat(gate): **人工闸门改为默认开（B 方案）+ 文件审批链路**——上面那条"严格档默认关"等于安全幻觉，改为默认拦截 `rm -rf`：
  - **拦截落盘**：写 `.focus-guard/approvals/pending_request.json`，`id = sha256(工具+命令) 前 12 位`（换一个字符即失效，防偷换）。
  - **理由可照抄**：理由里直接给出 `node packages/core/tools/focusguard.mjs approve <id>`。
  - **CLI**：新增 `tools/focusguard.mjs`，子命令 `pending` / `approve <id>` / `list` / `status`（`npm run focusguard -- approve <id>`）。
  - **一次性**：`consumeApproval()` 命中后删除批准文件与 pending，下一次同命令重新拦、重新申请；批错 id 一律失败。
  - **默认射程**：只严抓 `rm-rf`（format-volume / drop-database / git-push-force 已被绝对红线层直接拦，到不了申请通道）；逃生口 `FG_PTC_ALLOW_RM_RF=1`，扩展 `FG_PTC_STRICT_ALL=1`。
  - **测试**：新增 `core/approvals.mjs`、`tests/approval-seam.test.mjs` 5 条（请求生成与 id 绑定 / 批错无效 / CLI 真写状态 / 消费一次性 / 换命令原批准失效）。
  - **同步改**：`eligibility.test.mjs` 验收②（样本换成可逆类别 publish）与 `ptc.test.mjs` 人工闸门用例。
  - 三个开关默认全关（改变默认放行/拦截的主干语义，不能偷偷开）。新增 `tests/ptc.test.mjs` 7 条。
- fix(gate): **熔断/降权口径统一到 shell 变更型命令**——`layer3Check` 早退条件漏掉无重定向的变更型命令，第 3 层被整条跳过。
  - **铁证**：本会话被判熔断后 `write` 被拒，`Bash git commit` 却提交成功。
  - **做法**：`isMutatingBashCmd` 把"变更型 shell"并入同一判据——熔断期 `git commit` / `npm install` 一律拒（只读命令仍放行），未熔断时不误伤。
  - **测试**：新增 `tests/fuse-shell.test.mjs` 5 条。
- chore(license): **全面切换为 AGPLv3 + 商业双授权**——`LICENSE` 换为标准 GNU Affero GPL v3.0 全文（34.5KB，含版权头与商业授权说明）。
  - **连带**：三处 `package.json` 的 `license` 改为 `AGPL-3.0-only`，`NOTICE` 写清双授权与商标，README 顶部加显眼双授权声明、底部 License 节重写。
  - **相比 PolyForm NC**：AGPL 允许商用但强制开源网络服务，对"资本入场"的约束是**同化**而非**禁止**，同时保留商业授权通道。
- chore(license): （已被上一条取代）曾改为 PolyForm Noncommercial 1.0.0——`LICENSE` 当时整体替换。
  - **取舍**：个人电脑部署与社区使用免费，但不允许盈利；Apache-2.0 与 MIT 都是商业友好的宽松许可，表达不了"非商业"。
  - **`LICENSE`**：PolyForm Noncommercial 1.0.0 原文（4,563 字节）+ `Required Notice` 行 + 中英双语商用授权说明。
  - **边界**：个人学习/研究/业余项目/非营利社区免费；企业内部生产、收费产品/服务、SaaS 转售一律禁止；商用需单独授权。
  - **同步**：`NOTICE` 同步；三处 `package.json` 的 `license` 改为 `PolyForm-Noncommercial-1.0.0`；三份 README 的许可行与徽章同步。
  - **口径**：**非 OSI 开源**（source-available）。已发布的 `focus-guard@3.0.7` 仍是 MIT，许可不可撤销、不追溯；本许可自下一个发布版本生效。上一版短暂的 Apache-2.0 从未发布，无对外影响。
  - **补强可执行性**：`NOTICE` 增加**商标保留**段（`FocusGuard` / `聚焦护栏` 及项目标识不得用于 fork 命名或背书）与非商业声明。
  - **README**：许可节补三条边界与商标说明。
  - **`CONTRIBUTING.md`**：包含**简版 CLA**（提交即授予作者"永久、免费、不可撤销、可再许可"的版权与专利许可，使作者能发放商业授权），以及提交前自检、会被拒的 5 类情况。
  - **动机**：没有这两项，非商业许可只是"纸面约束"。
  - **修不一致**：`packages/core/LICENSE` 此前仍是 MIT 文本（**npm 发布时带的正是这一份**），根目录已是 PolyForm。
  - **做法**：根 `LICENSE`/`NOTICE` 同步到 `packages/core` 与 `packages/extended`，两个子包的 `files` 显式加入 `NOTICE`。
  - **验证**：`npm pack --dry-run` 已确认 `LICENSE`、`NOTICE` 均入包。
- ci(publish): **发布工作流去抖动**——`npm@latest` 每次可能带进新的 2FA/GAT 策略，本仓库已因此红过两次。
  - **锁定**：`npm install -g npm@latest` 改为锁 `npm@11`，并显式校验 `npm >= 11.5.1`。
  - **其余**：`concurrency: publish-${ref}` 防并发撞上 "cannot publish over"；`Verify` 步骤显式 `shell: pwsh`（windows runner 默认 shell 行为差异）。
- ci(test): **CI 矩阵拆分，推送不再挂红叉**——非 Windows 必红，而 `continue-on-error` 只保证总结果绿，UI 上仍显示 ✗。
  - **原状**：矩阵 `windows-latest / ubuntu-latest / macos-latest` × 3 个 Node，用户视角是"老是不过"。
  - **原因**：验收套件含数条 Windows 专用断言，短期无法平台化。
  - **现拆分**：`push`/`pull_request` 只跑 `windows-latest × Node 18.20/20/22`（必过）；跨平台 `observe` 作业仅 `workflow_dispatch` 触发，保留需要时的可见性。
  - **另加**：`concurrency: ci-${ref}` 取消重复推送的旧运行。
- refactor(liveness): **按需自证（Lazy Liveness）**——存活状态不再进系统提示，改为三处局部附带。
  - **先纠正一个事实**：旧实现 `livenessNote()` 在全部模块报到时返回 `null`，`index.js` 里又有 `if (note)` 守卫，**正常态本来就没有注入**（真实节省为 0）。
  - **真正的浪费**：在**降级时**——缺模块后 `focus-guard-degraded` 段随每次装配重复进 Prompt（约 100+ 字/轮），且描述的是"启动那一刻"的快照，模型后续每轮都被提醒过期状态。
  - **做法**：改为 `livenessBadge()`——正常态 `[FG 存活 15/15]`（≈14 字），异常带 `；降级: <模块名>`，并支持 `事件: compaction` 这类一次性附注。
  - **兼容**：`livenessNote()` 仅保留为兼容别名。
  - **只在这三处出现**：① `tools/pre-execute` 返回 `deny`/`ask` 时给理由追加徽标（`index.js` 的 `withLivenessBadge` 包裹，两条执行缝都套）。
  - **②**：`fg_apply` 结果文本末尾（`src/dsh/tools.mjs`）。
  - **③**：压缩落定（`compactionWatch.mjs` 调 `noteLivenessEvent('compaction')`，下一次徽标带上 `事件: compaction` 后即清除）。
  - **移除**：系统提示装配里**彻底移除** `focus-guard-degraded` 段。
  - **降噪核对**：`heartbeat.mjs` 的 `beat()` 只做 `status.json` 的 tmp+rename 覆写，不含 `appendAudit`——心跳 10s 一次也不写 `AUDIT.log` 行。
  - **断言**：新增用例断言"跑一次心跳后 `AUDIT.log` 仍不存在"。
  - **测试**：新增 `tests/liveness-lazy.test.mjs` 5 条（正常态短徽标 / 事件一次性 / 降级带模块名 / 心跳不写审计 / 装配层不再含 degraded 段）。

> 本文件按版本倒序记录面向使用者的变更。版本号与**七处清单**（根 `package.json`、根 `marketplace.json`、
> `.zcode-plugin/plugin.json`、`.claude-plugin/plugin.json`、`.claude-plugin/marketplace.json`、
> `packages/core/package.json`、`packages/extended/package.json`）及引擎 `ENGINE_VERSION` **完全相同**
> （共 8 处版本点），且**必须等于本文件最新条目版本**——两条一致性均由验收用例锁定。
> 引擎头注释（`hooks/guard.mjs`）例外：该文件已封存、版本号独立，由断言锁定其"封存标注"而非版本相等。

### 2026-10-22 · 清除 guard.mjs 两处确定性假警报

- fix(guard): **42条 部署版本核验不再比对封存脚本自身**——候选表第一条正是封存脚本，每会话必然误报。
  - **根因**：`hooks/guard.mjs` 头注释是封存的 `v3.0.4`（版本独立、不随主版本更新）。
  - **症状**：每个会话命中「引擎 v3.0.8 ≠ 源码 v3.0.4」并注入约 89 字告警。
  - **做法**：读到的副本**带「已封存」标记即跳过**；未封存的历史部署副本仍照常核验（那才是真信号）。
- fix(guard): **ZCode 注册表部署漂移核验改为显式开启**（`FG_ZCODE_DEPLOY_CHECK=1`）——通道已退役，告警不可行动。
  - **原因**：`~/.zcode/cli/plugins/installed_plugins.json` 留着按版本号命名的旧安装路径（basename 恒为 `3.0.4`），每会话注入「引擎 v3.0.8 ≠ 注册表 v3.0.4，存在部署漂移」。
  - **判据**：没人会为消警去改旧注册表，且与"封存"语义矛盾。
- test: 新增「默认不注入部署漂移告警」用例；既有「注册表不一致应告警」用例补 `FG_ZCODE_DEPLOY_CHECK=1`（保持该分支仍有覆盖）。
- 验证：`npm run check` → `366/366`、eval PASS、bridges 3/3、审计隔离 Δ0；探针实测 `guard.mjs start` 输出已无「部署版本核验」字样。

### 2026-10-22 · 层序审查 + 基准重测

- refactor(layer): **体积闸判定内核下沉到母版**（新增 `src/core/outputGate.mjs`）——同一套架构里两个判定走两种做法，就是漂移的温床。
  - **原状**：体积闸此前在 `hooks/guard.mjs`（Claude Code / ZCode 路径）与 `src/dsh/pipeline.mjs`（DSH 路径）**各写一份判定**，而红线判定早已收敛在 `core/redlines.mjs` 一处。
  - **关键判断**：**不能简单合并**——两个宿主的 Grep schema 不同（Claude Code / ZCode 有 `output_mode`/`head_limit`，DSH 只有 `{pattern,path,include}`）。
  - **拆法**：「判定共享 + 参数提取各自」：内核只收语义布尔量（`broadDir` / `contentUnlimited`），翻译留在适配层。
  - **三闸收敛**：`judgeReadGate`（含审计任务豁免）/ `judgeGrepGate` / `judgeCatGate`；两条路径均改调内核。
  - **行为零变化**：`eval` 61/61 + 良性 34/34、`bench:decision` 100% / 误伤 0% 均不变。
  - **测试**：新增 `tests/outputGate.test.mjs` **16 条**（阈值边界 / 审计豁免仅超阈值时生效 / ENOENT 放行 / 两种 Grep 语义 / 裸 cat 与管道放行 / 命令中段 cat / 参数含 cat 字不误伤）。
- fix(layer): `src/core/approvals.mjs` 的 session 缺省值 `'dsh-native'` → `'unknown'`——母版层不该替宿主代言，真实 session 由适配层传入。
- docs: `src/core/env.mjs` 注释更正——原文写「② DSH 宿主直接判 powershell」，但实现里**从未有过该判断**（一直走 `opts.shell` 参数传递）。注释落后于实现，已按实际改写。
- docs: `src/core/decisionEngine.mjs` 补「接入状态」——实测生产路径**零调用**，当前仅 3 个测试使用。
  - **生产路径**：`pipeline.mjs` 直调 `gateToolCall`、`guard.mjs` 走自有判定链。
  - **结论**：保留而非删除；但**接入属行为变更**（改返回结构与审计 trace 字段），须单独评估。
- fix(test): **清掉给假测试续命的死分支**——`pipeline.mjs` 的 `grepContentNoLimit`（依赖真实 DSH 工具不存在的 `output_mode`）已删。
  - **暴露**：两条同类假用例 `gates.test.mjs:85` 与 `decision-bench.mjs:72`，均已改真实参数。
  - **补测**：各补一条「带 `include` 应放行」防误伤。
- fix(docs): 发布状态更正——`focus-guard` 在 npm 上**已发布（3.0.7）**，此前三处 README 误写「未发布 / 404」。
  - **误写位置**：`README.md`、`packages/core/README.md`、`packages/core/README.zh-CN.md`。
  - **extended**：`focus-guard-extended` 确未发布（registry 404），已加 `"private": true` 硬阻止误发（`npm publish` 现直接被拒），依赖由 `^3.0.4` 对齐到 `^3.0.8`。
- chore(bench): `BENCH-BASELINE.json` 同步到 **15 用例 / 150 调用**，但**延迟标尺刻意保留 2.37ms 未放宽**。
  - **原因**：新增两条走 `statSync` 的用例实测约 8ms，若一并放宽即等于把劣化合法化。
  - **说明**：加 `_latencyNote` 说明原委。
- docs: `BENCH.md` 第三节新增「四个注入体量数字辨析」，并标注 545 中约 89 字是版本核验假警报。
  - **四个数字**：**425** 静态 `SESSION_RULES` / **440** DSH 侧注入 / **545** `bench` 读数 / **3425** 场景加权。
  - **假警报**：545 中约 **89 字**来自 `guard.mjs` 版本核验（封存版 v3.0.4 vs 引擎 3.0.8，`seams.mjs` 已修、ZCode 侧未修）。
- docs: `README.md` 常驻注入表按 2026-10-22 实测更新，`RULES.md` 全角/半角分解同步更正。
  - **README**：SessionStart 531→**545**、高危审批闸 175→**推送闸 182**、合计 3404→**3425**。
  - **RULES**：全角/半角分解 260+165 → **246+179**。
- docs: `BENCH.md` A/B 协议重写为七节，并把两组历史 A/B 数据**标为作废**。
  - **七节**：两臂 / 开跑前体检 / 必记字段 / 主指标 / 判定规则 / 禁止清单 / 记账。
  - **作废理由**：10-18 步数不可比、10-19 带病测量；并声明该表为唯一数字源。

### 2026-10-19 · 画像与审计元数据

- feat(profile): **L1 画像包 `evasionRisk` 接线**（ARCH-MAP 主图 L1 第一件）——五份画像新增纯参数字段，解析收敛到唯一真源。
  - **字段**：`evasionRisk`（`high` / `low`，取值标 `TODO(实测)`，当前一律 `high` = 与 3.0.8 行为一致）。
  - **唯一真源**：`src/core/profileLoader.mjs` 的 `approvalScopeOf()`——显式 `approvalGate.scope` 优先，否则 `low` → `irreversible`、`high` / 缺省 / 非法 → `mutating`。
  - **同源**：`checkEligibility.profileScope()` 改为委托它，pre-execute 闸 `gateToolCall` 因此天然同源。
  - **安全边界**：不可逆类别（`rm-rf` / `format-volume` / `drop-database` / `git-push-force` / `write-system-path`）在**任何** scope 下都要审批。
  - **口径**：本字段只能把范围「收窄到不可逆」，永远放不掉它们；审批层仍不可被画像关闭（`FORCED_ON_SWITCHES`）。
  - **数据整理**：`deepseek-flash` / `deepseek-pro` / `glm` / `default` 去掉冗余的 `scope: 'mutating'`（= 派生默认值，行为不变）。
  - **`gpt-astra`**：保留显式 `scope: 'irreversible'`，并用例锁死「显式优先」。
  - **测试**：`tests/profile.test.mjs` 新增 g1-g4（五画像派生回归锁 / 派生三分支与显式优先 / low 放行 `publish` 但 `rm-rf` 仍转人工 / 闸与母版同源）。
  - **实测**：`node --test packages/core/tests/profile.test.mjs` **12/12** 通过。
- docs: `ARCH-MAP.md` 同步——L1 `evasionRisk` 由 待 改 已，缺口 #2 改为「剩余两件」，并新增缺口 #5「**缺 3.0.8 面板基线**」（人类确认暂无面板数据，故不出环比表、不编造基线）。
- feat(docs): **P2 回流台账（伪 RLHF 最小闭环）**——新增 `packages/core/docs/PROFILE-TUNING.md`，**本轮可批的数值改动 = 0 条**。
  - **流程**：人工批准制四步（采数据 → 建议 → 人类批准 → 改画像再测）。
  - **快照-基准**：`bench:decision` 100% / 误伤 0 / p95 2.79ms；`bench:tasks --ab` 57/57 双向、介入 15 次应拦 15 误伤 0。
  - **快照-审计**：`AUDIT.log` 10-18~19 共 3,132 行、deny 139 行 / 13 会话及 trigger 分布，快照 `2026-10-19T20:17:18+08:00`。
  - **T1 / T4**：`evasionRisk` 保持 `high`、`approvalGate.scope` 保持派生。
  - **T2**：`budgetGate.ceiling` 已有初步数值但缺判据（`budget-extend` 19 行 / 3 会话，分母 53 会话 ≈ 5.7%）。
  - **T3**：`stalledFuse.threshold` 连指标都没有（缺 step 边界）。
  - **T5**：误伤口径扣除 `evidence-gate` / `gate:fg_apply`。
  - **口径修正**：`evidence-gate` 的 deny 是设计内「首次改动提醒」（拒一次、重试即放行），`bench:cost` 的 `falsePositiveRatio` 必须扣除它，否则高估误伤。
  - 边界：不做自动调参、不做无人批准的回写；自动化只允许只读汇总。
- docs: `ARCH-MAP.md` 同步——L6 闭塞项补「回流台账已建、本轮 0 条可批」，缺口 #3 改为「缺测量侧而非回流侧」。
- feat(audit): **审计行补 `turn`/`step` 元数据 + 熔断浪费按会话独立计数**——此前 `AUDIT.log` 只有 `seq`，"熔断后浪费了几步"算不出来。
  - **原状**：`seq` 是进程内序号，跨会话不可比，`stalledFuse.threshold` 无从校准（缺口 #3）。
  - **来源单一**：`{turn, step}` 取自 `agent/pre-step` 载荷（`dsh-agent-loop/lib/index.js:956`）。
  - **不由 exec 猜**：`tools/pre-execute` 的 exec 里没有这两个字段（`dsh-tools/lib/index.js:3239`），故由 `src/dsh/traceMeta.mjs` 记录。
  - **注入单点**：`src/core/audit-writer.mjs` 新增 `setTraceMetaProvider()`，所有写点自动带 `turn`/`step`。
  - **写点**：`auditDeny` / `auditEligibility` / `compactionWatch` / `preGuard` / `stopGuard` / `postProgress` / `seams`。
  - **口径**：行里已有值时以行为准；provider 抛错按"无元数据"处理，绝不阻断留痕。
  - **结算**：`agent/turn-stopping` 调 `recordFuseWaste()`，**只在本回合真熔断过时**写一行 `action:"fuse-waste"`。
  - **口径**：`wasted = 回合末 step − 熔断 step`（被拦也算一步）；换回合作废上一回合熔断点。
  - **按会话独立计数**：每会话 `step` 从 1 起，跨会话不可相加。
  - **`bench:cost`**：新增 `report.fuseWaste`（`stallFuse` / `withMeta` / `bySession`）；历史 57 次熔断无元数据 → 明确报"带元数据 0 次、无法回溯"，不假装能算。
  - **测试**：新增 `tests/trace-meta.test.mjs` 6 条（provider 注入 / 显式值优先 / 无 provider 不添加 / pre-step 记录 / fuse-waste 结算 / 换回合作废 / 两会话互不相加）。
  - 验证：`npm run check` → `337/337`，`audit-isolation` Δ 0 PASS。
- docs: `BENCH.md` 增「熔断浪费（fuse-waste）」小节（来源、口径、命令）。
  - **ARCH-MAP**：缺口 #3 改为「T3 指标已补、待样本」。
  - **PROFILE-TUNING**：T3 状态改为「指标已可达（待样本）」并补 `fuse-waste` 快照行。
- feat(gate): **反规避抽查B 参数化（不可预测检查点）**——`ARCH-MAP` L5 的「2-5 次随机熔断」此前只有抽查A，两者混在一个参数里。
  - **原状**：抽查A 是确定性每 5 次全量审计。
  - **独立参数**：**与抽查A 完全独立**，**默认开**（`FG_RANDOM_FUSE=0` 关闭）。
  - **间隔**：在 `[RANDOM_FUSE_MIN=2, RANDOM_FUSE_MAX=5]` 次写操作间**随机**（`core/constants.mjs`）；`FG_RANDOM_FUSE_EVERY=N` → 固定间隔（运维/测试用，优先级更高）。
  - **语义**：post-execute 只能"挂检查点"（那次写已经发生，无法回滚），由 pre-execute 第 3 层对**下一次**变更型调用**拒一次**。
  - **手感**：与取证闸一致——审计 `trigger:"random-fuse"`，重试即放行；状态回写失败时**不拒**（宁可不拦也不做永久死锁）。
  - **生命周期**：换回合作废检查点，写操作计数（会话级）保留。
  - **计数与留痕**：`fuseOps` 独立于抽查A 的 `writeOps`；命中写 `action:"random-fuse"`（含第几次写操作、间隔、超出阈值几次）。
  - **测试**：新增 `tests/random-fuse.test.mjs` 6 条（默认开启随机 2–5 / 固定间隔第 3 次命中 / 拒一次后放行且 trigger 正确 / 与抽查A 独立 / 换回合作废 / 随机间隔两端可达）。
  - 验证：`npm run check` → `346/346`，`audit-isolation` Δ 0 PASS。
- docs: `ARCH-MAP.md` L5「反规避 · 不可预测检查点」部分 → 已（**默认开**，`FG_RANDOM_FUSE=0` 关闭）。
  - **缺口 #4**：改为「已默认开 + RULES 条款已补」。
  - **版本路线**：新增该节（3.5 重置文档 / 4.0 剥离旧 hook 或升级用法）。
- docs(rules): **`RULES.md` 补第三十五条(二) 反规避抽查B**——技术映射表与实施差异备忘同步。
  - **条款口径**：默认开、2–5 随机、拒一次即放行、`random-fuse` 留痕、会话级计数。
  - **实施差异备忘**：新增 **v3.0.8 现状对齐**条目（收录 3.0.x 的按需自证/人工闸门/审计 turn·step/取证键归一化/evasionRisk/AGPL）。
- docs: `ARCH-MAP.md` L5「反规避 · 不可预测检查点」部分 → 已（默认关）。
  - **缺口 #4**：改为「默认关闭 + 未写入 RULES，待裁决」。
- fix(gate): **取证闸「读过仍被拒一次」的真根因——取证键没归一化**——同一文件两种写法，查不到即判「未读」。
  - **原状**：读记录侧 `rememberReads` 存宿主给的**原始路径**（相对），查证侧存 `resolveToolPath()` 后的**绝对路径**（`join(cwd, rel)`，Windows 带反斜杠）。
  - **后果**：靠 `evidenceBlockedOnce` 的「拒一次」逃生阀放行，表现就是"每次首次改都要被拦一次"。
  - **修法**：新增 `evidenceKeyOf()`（绝对化 + 统一正斜杠）、`sameEvidenceKey()`（Windows 大小写不敏感）、`isReadRecorded()`（先查归一化键直命，再兼容历史/异形态键逐个解析比对）。
  - **接线**：`rememberReads` 改写归一化键，`layer3Check` 的 `known` 判定改用 `isReadRecorded`。
  - **未放宽闸门**：真没读过的文件仍拒一次（用例 e3 锁死）。
  - **回归**：新增 `tests/evidence-relative-path.test.mjs` 3 条（相对路径读后改应放行 / 跨正反斜杠形态应放行 / 未读就改仍拦）。
  - **同步修正**：`tests/state-ownership.test.mjs` 的 readSet 断言到归一化键。
  - 验证：`npm run check` → `346/346`，`audit-isolation` Δ 0 PASS。

## 更早版本（≤ 3.0.7）· 已归档

3.0.7 及更早的 16 个版本段已移入 [docs/archive/CHANGELOG-3.0.7-and-earlier.md](docs/archive/CHANGELOG-3.0.7-and-earlier.md)，内容一字未改。
