# 客户端安装面问题清单（2026-12-03）

> **状态**：草稿 · 适用版本 3.5.4 · 最后核对 2026-12-03
> **实测环境**：`E:\DSH\focus-guard-dist\consumer3\node_modules\focus-guard`（3.5.4 tarball 真实安装）
> 与 `focus-guard-dist/{plugin-like,pnpm-like}`（两种插件布局，只用于路径解析）
>
> **已修 15 条 / 未修 0 条**（唯一保留的是 P2-1「已消解」，留作判据旁证）。
> 第二批里最重的是判定侧：`sentinel.py` 与 `risk.mjs` 两张规则表已分叉，
> 同一条命令在有无 Python 的机器上判分不同。现在默认走进程内实现，两边由测试锁一致。

装进别人项目之后的 FG，与开发仓里跑的 FG 不是同一个东西。这份清单只记**安装态才成立**的问题：
开发仓里一切正常，因为包就在仓里、cwd 就是仓根、`packages/core/tools/...` 真的存在。

判定只看一条：**用户/模型照着这句话做，会不会做不到**。

---

## 一、已修

### 1. 三处落点按包位置上溯（原 P0）

审批单 / `status.json` / 卷宗原先都是 `../../../../.focus-guard/`，装进
`node_modules/.pnpm/focus-guard@x/node_modules/focus-guard/` 后落在包旁边，而审计
（2026-11-15 起）落在用户工作区——**同一套状态被劈成两半**，重装即丢。

| 落点 | 之前 | 现在 |
|---|---|---|
| 审计 | 会话工作区（已接 provider） | 不变 |
| 审批单 | 包旁 | `<ws>/.focus-guard/approvals/`，按会话分流 |
| `status.json` | 包旁 | `<ws>/.focus-guard/status.json`，进程内锁死 |
| 卷宗 | 包旁 | `<cwd>/.focus-guard/workspace.json` |

CLI 侧补上另一条判据：人在自己项目里敲命令，`process.cwd()` 就是项目——从 cwd 向上找
`.focus-guard`（`tools/focusguard.mjs`、`src/dsh/status.mjs`）。
钉住：`tests/data-home-routing.test.mjs` 12 条。

**这一条改了两遍**，第二遍才真通。第一遍只把 CLI 改成「从 cwd 找 `.focus-guard` 并写进
`FG_PROJECT_DIR`」，却没让母版读这个变量——设了没人读。`probe7` 在真实安装上跑出症状：
`rm -rf` 触发 ask、pending 单正确落在用户项目，人在**同一个项目**里敲 `focusguard pending`
读到「（无待批请求）」，`approve` 报「没有待批请求」。闸住了却批不了。

现在 `resolveProjectDir()`：provider 未注册时读 env；**provider 一旦注册就是唯一权威**，
它说不认识这个 sid 就回空——多会话宿主里退 env 猜一个，才是把别人的日志写脏。

### 2. 审批提示里的 CLI 路径（原 P0）

原文写死 `node packages/core/tools/focusguard.mjs approve <id>`。包里没有 `packages/` 这一层，
**而这是人被闸住时唯一的出口**。改为按 `import.meta.url` 算出的绝对路径。
钉住：`tests/ptc.test.mjs` 断言该路径 `existsSync` 为真。

同类还有 `src/dsh/guard/hardCheck.mjs`（指纹缺失的修复指引）与 `src/dsh/tools.mjs`
（`fg_env` 返回给模型的文本）——模型会照着它去跑命令。

### 3. `bin` 里加 `focusguard`（原 P0-1）

```json
"bin": { "focus-guard-brain": "./tools/brain-cosmic.mjs", "focusguard": "./tools/focusguard.mjs" }
```

`tools/focusguard.mjs` 本来就有 shebang，只是没声明。现在装完 `node_modules/.bin/focusguard`
存在，提示文案改成「短命令优先、绝对路径留作退路」——老版本装出来的包没有这条软链，
两条都写出来才不会把已经在闸里的人指到死路上。

### 4. 模型读的指引不再指开发树（原 P0-2）

- `skills/focus-rules/SKILL.md` 三处 `packages/core/...` → 包内相对路径（`docs/RULES.md`、
  `src/core/constants.mjs`、`tools/audit-chain.mjs`）；
- 常驻注入那句「细则见 docs/RULES.md」→「细则见法典全本（随包 docs/RULES.md）」。
  原文在**用户项目里**指向一个不存在的路径（包里那份在 `node_modules/focus-guard/docs/`）。
  代价是 rules 段 +24 字节（520 → 544），黄金指纹同步更新——多 24 字节换掉一个必然落空的指引。

### 5. 运行时目录进 git 本地排除（原 P0-3）

会话启动时若工作区是 git 仓库，往 `.git/info/exclude` 追加 `.focus-guard/` 与 `.ai/`。

选 `info/exclude` 而不是改用户的 `.gitignore`：前者只影响本机、不进版本控制，也是 FG 自己
一直在用的方式；后者会改用户会提交的文件。

实测（`dist/cleanroom/probe6.mjs`）：写入成功、二次启动不重复（9 行 → 9 行）、非 git 目录
不造 `.git`、`git status --short` 变空。

理由不只是「看着烦」：`AUDIT.log` 每行带 `command` 字段的命令原文，一次 `git add .` 就把
命令历史提进仓库——可能是公开仓库。

### 6. 审批队列写不进去不再抛（原 P1-3）

`createApprovalRequest` 的 `mkdirSync` 与写盘不在 try 里，工作区只读（pnpm store、只读挂载）时
「请示」这个**最后的出口**自己变成异常，把一次待批准升级成一次工具崩溃。

现在落盘失败返回 `{ id, file, created: false, error }`，不抛。调用方两处按 `req.error` 分支：
`approvalHint(id, error)` 在失败时不再叫人「去终端敲 approve」——那份单不存在，敲了也读不到；
ask 照常返回，宿主审批通道才是主通道。

### 7. `cordis.patch.yml` 的安装说明（原 P2-3）

`dsh plugin add <本仓库 packages/core 目录>` → 改成「开发仓里是 packages/core；从 npm 装的在
`<项目>/node_modules/focus-guard`」。装在别人机器上时，前一句没有可执行的含义。

### 8. `start-fired` 停写（原 P2-4）

`auditActions.RETIRED_ACTIONS` 写着「由 reset-fired 承接（会话启动不再单独记一行）」，
但 `session-start.mjs` 一直还在写——声明与实现相反，真实日志里留着 7 行「已退役」的名字。
现在停写；会话启动的证据由 `rules-registered` 承担（每会话一行、含引擎版本）。

---

## 二、已修的判定侧（2026-12-03 第二批）

### 9. 判定默认改走进程内规则表（原 P0-1）

`sentinel.py` 的 rules 表停在 2026-10-07 的权重上，JS 侧 10-18 做了分级重构
（`redirect` 0.3 → 0.15、`destructive_api` 从恒 0.6 改成按目标 0.2/0.4/0.9），Python 没跟。
而默认调用链走的正是那个子进程，于是同一命令两个结论：

| 命令 | Python | JS | 后果 |
|---|---|---|---|
| `shutil.rmtree("/data")` | 0.6 | 0.9 | 装了 Python 的机器放行，没装的转审批（阈值 0.85） |
| `echo hi > out.txt` | 0.3 | 0.15 | 分数量级不同 |

三处一起改：
- `pipeline.mjs` 默认 `scoreRisk` 改为 `scoreRiskHeuristic`，`FG_SENTINEL=1` 才走子进程。
  顺带把 93% 的判定成本（272ms/次 Python 冷启动）降到进程内同步调用。
- `sentinel.py` 的 rules 表按 JS 补齐，含 destructive 四档分级；`--self-test` 与 JS 同值。
- 新增 `tests/sentinel-parity.test.mjs`：25 条命令逐条比对 risk / category / reasons，
  改一边忘另一边就红。

### 10. `files` 收窄到运行集（原 P1-1）

196 文件 / 1.85 MB → **116 文件 / 1.07 MB**。`tools/` 从 96 个降到 20 个（含 6 个 lib）：
只发 `src` 真正 spawn 的（`env-fingerprint` / `first-run-sweep` / `focusguard`）、
`bin` 的两个入口（`focusguard` / `brain-cosmic`）、法典指引的 `audit-chain`、
以及 `selftest` / `log-audit` / `schema-fingerprint` 与它们的依赖闭包。

实测九条崩溃全消：七个保留工具在安装目录全部 exit 0。

> **口径已变（2026-12-05 复核）**：现在是 **127 文件 / tgz 693 K**，比收窄时的 116 文件多了
> 11 个——`assets/` 按 mere aggregation 回到包（见第 14 条）、`hooks/` 回到包（见第 12 条）、
> 外加 `docs/architecture-map.mermaid` 与 `tools/lib/local-paths.mjs`。
> 「收窄到运行集」这句只对 `tools/` 成立（96 → 20），**对整包不成立**。

`health.mjs` 一并摘掉——它 spawn 的是开发期体检工具（`lint` / `smells` / `modules-audit`），
`REPO` 也算的是仓根层级，装进 node_modules 后取不到数。

### 11. `scripts` 只留客户端跑得动的（原 P1-2）

`test` / `eval` / `bench:*` / `gate:audit` / `manifest:*` / `version:*` 全部指向包内不存在的
`tests/` 或不随包的工具。现在 `packages/core/package.json` 只留 6 条，条条可跑：
`selftest`、`focusguard`、`schema:verify`、`schema:update`、`brain`、`brain:build`。

开发用的全套脚本仍在仓根 `package.json`，开发者不受影响。

### 12. `hooks/` 随包分发，装配声明的第一跳自适应两种布局（原 P1-4）

原判据是「`hooks/hooks.json` 六条命令写 `${CLAUDE_PLUGIN_ROOT}/packages/core/hooks/guard.mjs`，
包里没有 `packages/core/` 这一层，所以这份装配声明永远不会被消费」——**结论对，但把因果
记反了**：路径写死仓库层级才是不被消费的原因，不是 `hooks/` 本身该退出交付面。

代价是装包的人拿不到钩子：npm 装只有原生插件那一半（`src/dsh/`），想走官方桥或给
ZCode / Claude Code 用就必须去 GitHub 拉整仓——这也正是「装包用户得 clone」的来源。

改法：六条命令的第一跳改成两候选探测，先 `<插件根>/packages/core/hooks/guard.mjs`
（整仓当插件时成立），再 `<插件根>/hooks/guard.mjs`（npm 包当插件时成立）；子命令原样
透传，`spawnSync` 的退出码用 `process.exit` 带回——硬拦截的 exit 2 不能在这一跳丢掉。
`hooks` 重回 `files`，包体 120 → 123 文件 / 472K → 500K。

实测：包根布局与仓库根布局各跑一次 `SessionStart`，注入文本一致；包根布局喂
`git push --force` 仍 exit 2。

### 13. `apply()` 幂等（原 P2-2）

同一 ctx 重复 `apply` 会叠监听器——心跳定时器变两个，交替写同一个 `status.json`，
外面看到的是「心跳忽快忽慢」。现在按 ctx 记 WeakSet：同一 ctx 第二次直接跳过并留一句 warn，
换 ctx（新宿主实例）照常装配。

### 14. `assets/` 的许可：先摘后放，最终按「并列分发」收口（原 P2-5）

`make-cortex-asset.mjs` 注释写「产物放在 assets/，**不进 npm files**，只随 GitHub 分发」，
理由是源数据 CC BY-SA 3.0 与 AGPL-3.0 不兼容。实现却被改成了随包发。

12-03 先按注释改回去（`assets` 从 `files` 摘掉）。**12-05 又改回来了**，但换了判据：
两套 copyleft 靠 **mere aggregation** 处理，不靠缝条款——`assets/` 整体按 CC BY-SA 3.0
独立授权，代码仍是 AGPL-3.0-only，同一 tarball 内属聚合、不产生衍生作品。
`assets/NOTICE.md` 即完整声明（署名 + 两种许可的边界 + 「只取代码可删 assets」）。

**这条留着是因为它改过两次**，两次都自称"已修"：一次说摘、一次说放。最终判据是许可兼容性
（聚合成立），不是「注释怎么写」。现在的实测：`assets/` 在包里，`brain` 两条路径都拿真网格。

### 15. 删掉 `HF_HOME` 的开发机默认值（原 P2-6）

`risk.mjs` 里 `HF_HOME: process.env.HF_HOME || 'E:\\venvs\\hf-cache'` —— 开发机私有目录，
随包发给所有人。它是 Needle 取权重用的，而 needle backend 挂起中，这条分支不执行，
默认值唯一作用是把开发者的盘符结构泄漏进产品。改为只透传、不给默认。

（同批扫出的其它盘符路径都核过：`hardCheck.mjs:76` 是注释举例、`env.mjs:16` 明写
「不拼安装路径」、`checkEligibility.mjs:193` 是禁止系统路径的规则。）

---

## 三、仍未修

### P2-1 自清洁与"照提示手动补指纹"互相打架（已消解，保留记录）

`first-run-sweep` 把包目录下的 `.ai/` 当误打包产物删掉（判据是「没有 `.git` 就是安装副本」，
设计正确）。但旧提示让人 `cd` 到包目录手动跑 `env-fingerprint`，生成的 `.ai` 下一秒被清掉。
提示改成绝对路径后（见「已修 2」），人在自己项目里跑，落点回到工作区，这条自动消解——
**先修提示，不用动清洁脚本**。此处只留作判据的旁证：清洁脚本的判据是对的，错的是提示。

实测确认：在项目 cwd 跑 `env-fingerprint` 落到 `<项目>/.ai/`，`first-run-sweep` 无输出
（没东西可清）。只有误 cd 进包目录才会互相打架，那属误用。

---
## 四、复现

```bash
# 1. 装一份真实副本（仓外，别污染开发树）
cd /e/DSH/focus-guard-dist
npm pack /e/DSH/focus-guard-main/packages/core --pack-destination tarball
mkdir -p consumer && cd consumer && npm init -y && npm i ../tarball/focus-guard-3.5.4.tgz

# 2. 看指引写了什么
grep -rn "packages/core/" node_modules/focus-guard/src node_modules/focus-guard/skills | grep -v "^\s*\*"

# 3. 看哪些工具在安装环境崩
cd node_modules/focus-guard/tools
for f in *.mjs; do node "$f" --x >/dev/null 2>e || grep -l ENOENT e >/dev/null && echo "崩: $f"; done

# 4. 看落点（第 1 条修完后应全部落在工作区）
cd <某个 git 项目> && node node_modules/focus-guard/tools/focusguard.mjs pending
git status --short

# 5. 端到端：装好的包跑一次完整审批闭环（ask → pending → CLI 读 → approve → 放行）
cd /e/DSH/focus-guard-dist && node cleanroom/probe7.mjs
# 期望：kind=ask / pending 在 <ws>/.focus-guard/approvals / 包旁无 .focus-guard /
#       CLI 读得到 / approve 后重试 allow / git status 为空
```

## 五、与其它文档的关系

- `KERNEL-DEFECTS.md`：内核判定缺陷。这份是**安装面**——只有原 `P0-1` 跨到判定侧
  （同一逻辑两处实现、按机器给不同结论）；它已在第二批修掉，判据留在本清单第 9 条；
- `APPROVAL-UI.md`：审批卡片与命令矩阵（这份管"装完之后路径对不对"）；
- `BOUNDARY.md`：归属。本清单涉及的文件全部属 K 或 T，改动纪律按那份执行。
