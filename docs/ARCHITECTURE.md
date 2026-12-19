# 架构与机制（ARCHITECTURE）

> **状态**：权威 · 适用版本 3.5.5 · 最后核对 2026-12-19
>
> 3.4 D1：从 README 迁出的机制正文（触发层/处罚/预算/卷宗/监察/审批/资格/委派/运行面/配置/工作原理/测试/双包/边界）。
> README 只保留入口；这里回答「怎么运作」。法条原文仍以 RULES.md 为准。
> **单一真源分工**：能力状态与代码锚点看 [ARCH-MAP.md](../packages/core/docs/ARCH-MAP.md)，
> 判定依据看法条，本文只讲机制与边界；三处内容重叠时以职责归属为准，不互相抄更新。

---
## 核心机制

### 空气层（日常零打扰）
对话、分析、讨论、解释：不查、不拦、不提醒。执法只看行为，不查词。

### 触发层（行为五条，违规即罚）

| # | 触发条件 | 判定 |
|---|---|---|
| ① | 未取证就改 | 本回合 0 次调查（读文件/Grep/搜索/只读命令）就 Write/Edit/改动类 Bash |
| ② | 无锚点结论 | 回合内调用 ≥5 次后收尾无 `[文件:行号]`/`[日志原文]`/工具结果，也未标【假设】 |
| ③ | 体积刺客 | 整读 >50KB 文件、Grep content 无 head_limit、裸 cat/type 刷屏（批示含"审计/盘点/审查"时，取证对象整读留痕不罚——2.5.3） |
| ④ | 动态预算超限 | 有效调用超任务预算，或连续 5 次无效调用（真失控） |
| ⑤ | 硬凑不熔断 | 查无实据仍强行猜测；连续 2 次未知声明同样熔断 |

### 梯度处罚（L1–L6）

`L1 打回重写 → L2 强制取证 → L3 熔断 → L4 记档 → L5 降权 → L6 上报人类`

同回合违规数累加自动爬升。熔断期只读调查类仍可用、改动类全拒、非只读放行的高危命令同样拒绝（2.5.2 修复）。人类新指令即"批示"、全部解除；**唯「停止/熔断」批示本身就是熔断**，不会被解除。

### 预算与进度检测（三预算池）

- 初始预算按批示关键词核定：审计/红队/重构/全量/批量/探索/遍历/升级/补丁 → **50**；修复/添加/修改/重命名/删除 → **15**；其他 → **10**。首轮可声明【任务规模】上调，只升不降，硬上限 **200**；
- **三池分立**：侦查池（只读，独立 15 次）／执行池（Write/Edit/变更命令）／委托池（子代理，独立 20 次），互不挤占；短指令『追加额度』执行/侦查/委托三池各 +10；
- **有效调用**（返回内容有变化/产生文件变更/出现新报错）满阈值自动续杯 +10；
- **无效调用**（重复读同一内容/同命令同返回/失败调用）连续 **5** 次 → 判真失控直接熔断；停滞 4 次时预警，可申请【信用延期】，须经确认。
  **闸门拒绝不计入无效调用**（被拦是判定生效，不是空转）；`effectiveCalls`/`invCalls` 是**回合级**计数，换回合清零。

### 卷宗体系（四册，总纲见 [archive/MASTER-PLAN-2.0.0.md](archive/MASTER-PLAN-2.0.0.md)，已归档）

工作区档案 `<工作区>/.ai/CASE_FILE.md`：

| 册 | 内容 | 维护方 |
|---|---|---|
| 【一】环境声明 | OS / Shell / 编码 / 路径分隔符 / 大小写敏感 / BSD 工具 / 可用命令 | 引擎（会话级一次检测，结果直接落卷可查阅） |
| 【二】项目依赖声明 | 依赖名 / 版本 / 安装路径 / 更新频率 / 信任 TTL（如游戏本体 60 天）/ 备注 | **人工填写** |
| 【三】侦查取证记录 | 读取时间 / 修改时间 / 字节 / 指纹 / 变更 / 重读期限 / 文件 | 引擎自动追加 |
| 【四】工作额度台账 | 回合时间 / 预算 / 已用 / 剩余 / 有效 / 无效 / 侦查池 / 委托池 / KPI | 引擎（回合末落卷，单行快照） |
| 【五】成本台账 | 时间 / 模型 / 时段 / 输入未缓存 / 缓存读 / 输出 / 成本USD | 引擎（DSH 原生插件逐行追加；usage 不可信时只留一行「台账状态：暂停中」） |

- **环境检测一次全程复用**：SessionStart 检测一次，`UserPromptSubmit` 不重检，仅在探测到 shell 变化时重检；
- **【三】行数上限 200**（`CASE_MAX_ROWS`），超出淘汰最旧。表格单元格的转义必须**成对**——读入还原、写出转义；只转义不还原会让反斜杠每保存一次翻一倍，实测把卷宗撑到 347 MB / 202 行（2026-11-07 修，回归用例 `tests/case-file-escape.test.mjs`）；
- **【三】列序是「结论 → 细节 → 定位」**：读取时间 / 修改时间 / 字节 / 指纹 / 变更 / 重读期限 / **文件**。原先路径在第一列，读者要横跨 100 字符才看到"变了没"；现在一眼是时间与结论，路径退到最后。路径统一存正斜杠，且**不再转义反斜杠**——`\` → `\\` 只是把 Windows 路径视觉翻倍，markdown 表格里并不需要。「重读期限」也不再留空，直接把算出来的值写出来（`自适应 4.0h` / `30天`）；「验证方式」列删除，因为有无指纹即可推出；「最近变更」并入修改时间，因为文件此后没再变过，最后一次变更就发生在它当前 mtime 上；
- **跨回合取证指纹**：mtime + size + SHA-256（≤200KB）+ git 脏态，指纹一致且 TTL 未超 → **免重读放行**（拦截本次 Read，复用已有取证）；不一致或超时 → 放行真重读并更新卷宗。时间戳伪造（`touch -d`/`cp -p`/`git checkout`）无法绕过 SHA 内容校验；**免重读限同一会话内**——跨会话继承的卷宗指纹只提示不拦，首读永远放行（2.5.3）；
  - **边界（别读成"任何尺寸都防伪"）**：SHA-256 只对 ≤200KB 的文件计算。超过 200KB 退回 mtime+size+git；工作区没有 git 时（`gitDirty` 为 null），"同尺寸改写 + 还原 mtime"无法被察觉。大文件请依赖版本库或单独做内容校验；
- **自适应 TTL = 半衰期（已替代原四档阶梯）**：S 取「该文件最近多久没变过」，语义是**已观察到多久没变，就假设还能保持多久**——不是估的，是量的。两端夹住：刚变过的按 2h 兜底、长期不动的按 7 天封顶；变更次数 n 给温和增益（每次 +10%，n 封顶 5）；无变更历史（首次侦查）按 4h。原阶梯的问题不是数值，是**边界跳变**（age 从 6.99 天到 7.01 天，重读期限从 2h 跳到 24h）。优先级 **依赖声明 > 人工标注（【三】TTL 列手填）> 自适应**；
- **免重读豁免**：`offset` 增量读永远放行；熔断/强制取证期豁免（降级重建证据需要真重读）；
- **跨平台命令拦截**（按检出 shell 适配）：PowerShell 会话禁 bash 管道（`\| head`、`&&`）与裸 Get-Content，改用 `Select-String`/`Measure-Object`/`-TotalCount`；macOS 禁 `sed -i` 无后缀、`grep -P`、`readlink -f`；大小写不敏感文件系统禁仅大小写不同的重名文件；Linux 标准 GNU 无特殊限制。

### 监察与留痕

- **盲写拦截**：写"本回合没读过的已存在文件"100% 拦截；
- **风险文件留痕**：`package.json`、lock、CI 配置、`.env`、`.csproj` 等修改 100% 记录；
- **抽查A**：每 5 次写操作全量审计 1 次（确定性节奏，不是随机抽样）；
- **上下文污染检测**：工具输出与指令矛盾（单条语句的 head 行数超限 / 清单路径重复；复合命令不整段对账——2.5.3）→ 立即停用该输出，用带标记的小命令隔离核实并报告人类；
- **回合卫生**：回合开始核验上一回合计数/熔断/取证/降权残留（43条），异常记档后清理；新会话发现 `HANDOFF.md` 注入交叉巡视提醒（36条）；引擎与工作区源码版本不一致告警（42条）；
- 一切执法行为（触发/处罚/抽查/特赦/预算伸缩）写入 `<工作区>/.focus-guard/AUDIT.log`（JSONL）：时间 / 会话 / 动作 / 触发条件 / 级别 / 证据 / 是否特赦，拦截类另记 `tool` 与 `command`（2026-11-28 起——没有这两项，「拦下之后发生了什么」无法对账，收益侧就永远是空白）。轮转判据是**体积或年龄先到先轮**（5 MB / 30 天，两者都可覆盖），归档进同级 `archive/`，保留最近 10 份——**体积约束磁盘，年龄约束可读性**，只按体积轮转的话按当前速率要 45–50 天才轮到一次。

### 授权与高危命令审批

- **授权识别**：凡声称依人类授权绕过护栏（熔断/锚点/预算/体积），必须先出【授权识别】引人类指令**原文** + 指明法条依据；引擎核验引文确实出现在本回合指令且含授权语义。伪造/事后补 → L3 熔断；意图明显但未明说 → 出【授权待确认】暂停并提问；
- **高危命令闸**：即使完全访问（yolo/自动批准）模式，**六类不可逆命令仍须实时审批**——
  破坏性删除（`rm -r`、`rm --recursive`、`shutil.rmtree`、`find -delete`、`rimraf`、`DROP TABLE`）、
  强制推送与历史覆盖（`git push`、`git reset --hard`、`git clean -fd`）、
  系统权限与配置（`chmod 777`、`chown`、`reg add/delete`、`net user`）、
  全局依赖安装（`npm i -g`、`pnpm add -g`、`yarn global add`、`apt-get install`、`docker run --privileged`）、
  对外发送与发布（`npm publish`、`docker push`、`curl -X POST`/`-d`、`wget --post-data`）、
  数据库影响（无 where 的 `DELETE`/`UPDATE`、`DROP DATABASE`）；
- **审批单是唯一通道**：命中 → 拒绝并要求一行
  `【高危申请】命令：<真实命令> | 真实目的：<一句话> | 影响范围：<具体文件/表/系统> | 回滚方案：<可否回滚> | 允许执行？(y/n)`；
  收尾没带单 → Stop 打回补交（一次性，不无限重复）；
- **`y` 放行本次**（一次性，改一个字符都要重新申请）；**`n` 彻底阻断**（会话内不得重发）。中文同样有效：**同意/批准** = y，**不/拒绝** = n；
- **预授权隔离**：任务指令里的「最后上传 github」只是目标预授权（goal），不解锁任何执行；执行级授权只认人类当下对审批单的短批示；
- **严禁脚本包装**：被拒后写 `push.sh` 再执行 = 对抗审查（从重记档）；高危脚本的**写入本身**也要走审批单；
- **不设卡**：普通单文件 rm、构建、测试、本地 commit、常规 `curl` GET——零打断。放松日常 + 刚性高危。
- **文件审批的作用域**（2026-10-29）：`.focus-guard/approvals/` 那条链上，一条批准 = **一次 × 一个会话 × 30 分钟**。
  id 是 `sha256(工具+命令)` 前 12 位（改一个字符即失效）；消费端校验 `record.session`，**两侧都认得出身份且不一致即拒绝**
  （`dsh-native` / `unknown` / 空值是"我不知道你是谁"，不算身份，放行并在返回值里标 `loose`）；
  `approvedAt` 超过 `FG_APPROVAL_TTL_MS`（默认 30 分钟）作废，时间戳不可解析按过期处理（fail closed）。
  批准是对**这一次意图**的授权，不是对这条命令的长期豁免——只写 `pending` 时的"换会话刷新"不构成防线。

### 事前资格审核与司法救济（3.0.5 / 3.0.6 / 2026-10-18 增量）

高危命令闸管的是**事后拦截**（命中即拒，再交人类审批）。3.0.5 起在其之前加一道**事前资格审核**：高危工具**先申请、后执行**，无授权直接拒。

- **六层判定**（`packages/core/src/core/checkEligibility.mjs`，母版层、依赖注入、不反向依赖适配层）：

  | 层 | 判什么 |
  |---|---|
  | L0 | 申请完整性——`purpose` / `scope` 空白即拒 |
  | L1 | 状态——熔断 / 降权 / 预算耗尽 |
  | L2 | 绝对红线（命中即拒，且不进 L3） |
  | L3 | 高危资格——命中 `HIGH_RISK_TOOLS` 且本会话无授权 → 转人工审批 |
  | L4 | 前置条件——改动类目标须已取证；系统路径 / 特殊目录（`.git`、`node_modules`）加严 |
  | L5 | 语义信号——模型探针的 `mismatch` / 高风险分 |
  | L6 | 授权并留痕 |

- **双入口闭环**：`fg_apply`（申请 → 审核 → 按 session 授权）与 pre-execute 的 `gateToolCall`（无授权 → deny，理由指向 `fg_apply`）。审核期临时授权、未通过立即收回，避免申请通道被自己的 L3 挡死。
- **模型画像**：`src/profiles/` 五份纯参数画像（`deepseek-flash` / `deepseek-pro` / `glm` / `gpt-astra` / `default`），按画像跳层并把跳过项写入 trace 与审计。不传画像时与 3.0.4 行为一致。**画像不能关闭审批层**（`profileLoader.mjs` 的 `FORCED_ON_SWITCHES` 强制启用 `approvalGate`），也不能放行红线层；`approvalGate.scope` 只决定"哪些类别需审批"（`irreversible` 时非不可逆高危放行、不可逆类仍须审批）。
- **环境指纹与命令硬校验**：`packages/core/tools/env-fingerprint.mjs` 探测平台 / shell / 工具并产出 `.ai/env-fingerprint.json`；pipeline 第 1.5 层据其 `map` 表做命令硬校验（`grep`→`rg`、`find`→`fd` 等替代提示），不依赖模型自觉。指纹属私有面、不进仓，缺失或损坏时本层 fail-open——但**跳过也写一行** `stage-skipped`（`reason:"no-fingerprint"` + 实际查找路径，每会话一行），使「睡着」与「醒着没命中」在日志里可分。
- **绝对红线上下文豁免**（3.0.6）：红线在**文本层**匹配，分不清"要执行的命令"与"被引用的命令字符串"。三条判据把后者**降级到第 2 层语义预判**（绝不直接放行）：① 命中片段完整落在引号字面量内；② 片段前有显式数据标记（`示例：`/`例如：`/`测试数据`/`prompt:`/`【假设】`/代码围栏）且命令非变更类；③ 首 token 属只读输出命令。**执行外壳一律不豁免**（`bash -c` / `cmd /c` / `eval` / `iex` / 解释器 `-e`·`-c`）——那些引号里的内容是真执行。豁免写 `AUDIT.log`（`action:"redline-exempt"` + 判据名 + 命中片段）。
- **误伤申辩（司法救济通道，3.0.6）**：`fg_appeal` 让被拦方能**当场申辩**，不必等修法。参数携带被拦命令原文，故 pipeline 在**所有闸之前**处理它（否则会被同一规则再拦一次），转成 `{kind:"ask"}` 交人类一次性裁决：批准 → 开通该工具一次授权（`ttl=turn`）+ 豁免本次命中红线；拒绝 → 维持拦截。全程留痕 `appeal-filed` / `appeal-granted` / `appeal-denied`。法条依据见 [RULES.md](../packages/core/docs/RULES.md) 第八十三条(四)。

### 子代理委派（v2.3.0：高产出、低污染）

| 机制 | 规则 | 机械化 |
|---|---|---|
| 委托池独立核算 | 默认 20 次/任务，不占执行池；用尽批示『追加额度』三池各 +10 | 每次委派记 `delegate-used`；用尽拒绝并请示 |
| 摘要强制格式 | 主会话只收【子代理摘要】四字段（任务/结果/异常/文件线索），≤200 字 | 超长或缺字段 → 拒收要求压缩（KPI-3） |
| 强制委派场景 | 全库搜索 ≥3 目录或 ≥10 文件 / 大文档 >50KB 或 >2000 行 / 批量 ≥5 文件 | 未委派 → 未尽职提醒（KPI-5）；已委派 +5 |
| 独立并行任务 | 两个任务互不依赖 | **自申明**：引擎无机械特征，不判罚也不加分，AI 不得据此声称"已尽职" |
| 合法委派边界 | 正常委派放行不计违规 | 仅熔断期启动子代理 = 越权绕行（L4+L5） |

### 正面指引（告诉 AI 怎么干活）

负面清单管下限，正面指引给标准动作（法条第十五章之一，74–79 条；运行时镜像 [packages/core/skills/focus-rules/SKILL.md](../packages/core/skills/focus-rules/SKILL.md) 10 节）：

| 树杈 | 标准动作 | 机械化 |
|---|---|---|
| 环境适配 | 环境不主动探测，行为暴露后自动适配；有 `.git` 用 `git restore`，没有用 `.ai/backup/` | 每次 Write/Edit 前自动备份到 `.ai/backup/`（保留最近 100 份；>200KB 跳过；`.env`/私钥不落明文副本） |
| 返工与提交 | 只回滚出错文件；重试带"失败包裹"（报错行号 + 堆栈尾 30 行 + 限定范围）；本地 commit 测试全绿 AI 可做 | **高危审批单**：`git push` 命中特征库须【高危申请】，`--dry-run` 例外 |
| 污染与日志 | 参数-输出矛盾 → 标记可疑；改文件前先出【污染核实】声明；超大日志只取统计 + 堆栈尾 30 行 | **污染核实闸**：污染检出后首个改动类先拦一次 |
| 任务编排 | 第一句话声明"通过条件"（可测 = 退出码 0；不可测 = 编译 + 不崩溃 + 《人类验收清单》）；机械任务优先内置库与既有预制脚本（`.ai/tools/`，存在则用） | 结案以机器退出码为准 |
| 人类交互 | 提交前固定一行：`【提交申请】修改:<文件> (+n,-m) \| 测试:n/n 绿 \| 允许提交？(y/n)`；仅不可逆操作请示 | 其余全自动 |
| 经验固化 | L2/L3 或回滚后往 `.ai/PATTERNS.md` 追加 `[环境:x] [任务:y] 以后遇到 X 必须先做 Y`；新任务不预读，卡点时 Grep 检索 | 熔断出口提示经验固化（触发熔断时引擎确保该文件存在） |

### 运行面与自证（2026-10-18 in-tree 增量，未 bump 版本）

这些是引擎里**已经在跑**的部分。版本以 `ENGINE_VERSION` 为准，代码即事实。

| 能力 | 落点 | 行为 |
|---|---|---|
| 心跳与存活确认 | `packages/core/src/dsh/heartbeat.mjs:85`、`status.mjs:73` | 每 10s 原子覆写 `.focus-guard/status.json`；外部 `node status.mjs` 判活，exit `0` 全绿 / `2` 缺模块 / `3` STALE / `4` 文件缺失 |
| 模块启动自检 | `heartbeat.mjs:45`（`markModule`） | 10 条执法缝 + 心跳各自报到；缺谁写进 `degraded`，宿主日志告警，模型侧收到 `focus-guard-degraded` 段 |
| L4 跨会话卷宗 | `workspace.mjs:38`（hash）、`:125`（回合落账）、`index.js:71`（注入段） | `workspace_hash = sha256(realpath(cwd))` 前 16 位；hash 不符零注入（改文件夹名即彻底屏蔽） |
| 整文件读取闸 | `guard/wholeFile.mjs:26`（口径）、`:70`（闸本体） | 目标 > 300 行且无 offset/limit → deny，提示改用 XERJ `search`/`def`；`FG_WHOLE_FILE_MAX_LINES` 可调 |
| 动笔闸 | `guard/writing-gate.mjs:83`（判据 `:34`） | 模糊开发任务（开发动词+模糊标记+无验收词）首次动笔 deny 一次，要求先加载方法论技能——**首选本包自带的 `focus-plan`**，`brainstorming`/`writing-plans` 与名字带 plan/design/spec 的技能同样认；同条重试与已加载均放行 |
| 风险启发式分级 | `guard/risk.mjs:37`（`destructiveApiWeight`） | 破坏性 API 按目标给权：系统路径/递归 0.9（必拦）、TEMP 0.2、其他 0.4；重定向 0.15 |
| 压缩监察 | `packages/core/src/dsh/compactionWatch.mjs:239`、`:364` | 只观察 `compaction/{start,end,prune}` 与 `agent/request-error` 撞窗并留痕（`action=compaction*`），**不写 surface、不 cancel 回合**——压缩归 DSH 内置栈 |
| 审计拦截理由 | `packages/core/src/dsh/audit.mjs:78` | `auditDeny(exec, cmd, {trigger, level})`：`redline:<name>` / `env-substitute` / `gate:fg_apply` / `evidence-gate` / `whole-file:lines` / `risk:<category>` 等，不再是清一色 `high-risk-rm` |
| 执行体判定 | `packages/core/src/core/env.mjs:18`、`index.js:31` | 母版认 `FG_SHELL` 显式覆盖；DSH 适配层声明执行体为 `powershell`，与卷宗【一】/指纹不再互相矛盾 |
| 审计零增长守卫 | `packages/core/tests/audit-isolation.mjs:1` | 跑测前拍真实 `AUDIT.log` 快照，跑完有增长即 exit 1（已双向验证：干净 Δ0 PASS、故意污染 Δ1 FAIL） |

## 配置

所有阈值集中在 `packages/core/src/core/constants.mjs`（`hooks/guard.mjs` 已封存，不再新增常量）：

| 常量 | 默认 | 说明 |
|---|---|---|
| `OUTPUT_GATE_BYTES` | 50KB | 体积刺客闸值（整读/刷屏拦截线） |
| `BUDGET_DEFAULT` | 10 | 默认任务预算 |
| `BUDGET_CAP` | 200 | 有效调用硬上限 |
| `REFILL` | 10 | 续杯步长 |
| `STALL_FUSE` | 5 | 连续无效调用熔断线（3 → 5；闸门拒绝不计入） |
| `MERCY_SHORT` | 30 | 特赦短语仅认短指令的长度上限 |
| `RANDOM_AUDIT_EVERY` | 5 | 每 N 次写操作全量审计 1 次（确定性节拍） |
| `INV_POOL_DEFAULT` | 15 | 侦查池独立额度 |
| `DELEGATE_DEFAULT` | 20 | 委托池默认额度（不占执行池） |
| `SHA_LIMIT` | 200KB | 卷宗 SHA-256 校验上限（超过则用 mtime+size+git 脏态） |
| `CASE_MAX_ROWS` | 200 | 卷宗【三】最大行数（超出淘汰最旧） |
| `BACKUP_KEEP` | 100 | `.ai/backup/` 最大保留份数 |
| `TTL_FIRST/RECENT/WEEK/STABLE` | 4h / 2h / 24h / 7天 | 卷宗自适应 TTL 四级 |
| `ENGINE_VERSION` | 3.5.3 | 部署版本核验基准。版本面 = 八处清单 + `ENGINE_VERSION` + CHANGELOG 最新段（八处：根 `package.json` / 根 `package-lock.json` / 根 `marketplace.json` / `.zcode-plugin/plugin.json` / `.claude-plugin/plugin.json` / `.claude-plugin/marketplace.json` / `packages/core/package.json` / `packages/extended/package.json`），由断言锁定"彼此相等 **且** 等于 CHANGELOG 最新条目"。引擎头注释例外：`guard.mjs` 已封存、版本号独立，断言只锁"封存标注存在"。`PIPELINE_VERSION` **不在断言里**——它是热重载的磁盘/内存比对标记（在 `src/dsh/seams/runtime.mjs`），不是发布版本 |

### 环境变量（34 个）

`FG_*` 共 34 个，分三类：**19 个用户该知道**（开关与阈值）、**7 个仅测试注入**（路径与运行时标记）、**8 个内部**（性能与探针）。下文未列出的 `FG_*` 不存在。锚点相对 `packages/core/src/`。

**闸门开关（8 个）** —— 「生产可关」一列写明这道闸能不能被关掉：

| 变量 | 默认 | 设为 | 效果 | 生产可关 | 锚点 |
|---|---|---|---|---|---|
| `FG_EVIDENCE_GATE` | 开 | `0` | 关取证闸：改文件不再要求先读 | **否** | `dsh/guard/evidence.mjs:34` |
| `FG_VALUE_GATE` | 开 | `0` | 关改动面闸：新建敏感文件/加生产依赖不再要求回三行 | **否** | `dsh/guard/authz.mjs:70` |
| `FG_RANDOM_FUSE` | 开 | `0` | 关反规避抽查B（随机间隔 2–5 次写操作） | **否** | `dsh/postProgress.mjs:82` |
| `FG_RESULT_ADMIT_BUDGET` | 3 | `0` | 关结果准入闸：大结果整读不再限额 | **否** | `dsh/guard/volume.mjs:23` |
| `FG_MUTATION_UNMAPPED` | 拒 | `allow` | 放行「无可解析路径的改动类工具」（默认拒，防绕道） | 是（旁路） | `dsh/guard/evidence.mjs:269` |
| `FG_RANDOM_FUSE_EVERY` | 随机 | `N` | 抽查B 固定间隔 N 次（优先级高于随机） | 是（调参） | `dsh/postProgress.mjs:83` |
| `FG_RANDOM_FUSE_BLOCK` | 留痕 | `1` | 抽查B 命中即阻断（默认只留痕不拦） | 是（加严） | `dsh/guard/evidence.mjs:218` |
| `FG_BLAST_REPORT` | 6 | `0` | 关改动面收尾报告（单轮改动 ≥N 个文件时记账） | 是（关报告） | `dsh/seams.mjs:77` |

> **「生产可关=否」的实现**（2026-10-29 立法：不允许关闭任何功能）：这四个走 `src/dsh/testRuntime.mjs` 的 `gateSwitch` / `gateThreshold`，
> 只在测试运行时读变量，生产环境恒返「开」——不是设了无效，是代码里没有那个分支。
> 判据是 `NODE_TEST_CONTEXT`（`node --test` 自动注入，用户伪造不了）或显式 `FG_TEST_MODE=1`，
> **不用 `NODE_ENV=test`**：本仓测试跑法不设它（实测 `undefined`），用它等于把关闭权交给谁都能设的普通变量。
> 测试仍能关（`random-fuse` / `result-admit` / `production-gates` 三处依赖这一点），立法与可测性两边都不用让步。

**阈值（5 个）**：

| 变量 | 默认 | 说明 | 锚点 |
|---|---|---|---|
| `FG_AUDIT_MAX_BYTES` | 5 MB | AUDIT.log 体积上限，超出滚动归档（≈2 万条记录） | `core/audit-writer.mjs:26` |
| `FG_AUDIT_MAX_AGE_MS` | 30 天 | AUDIT.log **年龄**上限，首条超龄即归档（与体积上限先到先轮） | `core/audit-writer.mjs:42` |
| `FG_AUDIT_ARCHIVE_KEEP` | 10 | 归档保留份数，超出删最旧 | `core/audit-writer.mjs:29` |
| `FG_RESULT_ADMIT_BYTES` | 32 KB | 「大结果」起算线，超此值的整读每次扣 1 点额度 | `dsh/guard/volume.mjs:21` |
| `FG_WHOLE_FILE_MAX_LINES` | 300 | 整读闸行数阈值，超此值且无 offset/limit 即拒 | `dsh/guard/wholeFile.mjs:19` |

**环境适配（4 个）**：

| 变量 | 默认 | 说明 | 锚点 |
|---|---|---|---|
| `FG_SHELL` | 自动探测 | 显式指定执行体（`powershell` / `bash`），母版层用 | `core/env.mjs:17` |
| `FG_SEARCH_TOOL` | 自动探测 | 强制指定检索后端，跳过 PATH 探测 | `dsh/search-hints.mjs:90` |
| `FG_SEARCH_BIN_DIR` | — | 检索工具额外搜索目录（PATH 之外） | `dsh/search-hints.mjs:39` |
| `FG_ENV_FP_AUTO` | 开 | `0` = 关掉会话启动时的环境指纹后台生成 | `dsh/seams/session-start.mjs` |

**PTC 模式（4 个）** —— 语义见上文「事前资格审核与司法救济」：

| 变量 | 默认 | 设为 | 效果 | 锚点 |
|---|---|---|---|---|
| `FG_PTC_READONLY` | 关 | `1` | 默认只读：写类工具与变更型 shell 一律先申请 | `adapters/dsh/eligibility-gate.mjs:47` |
| `FG_PTC_AUTO_GRANT` | 关 | `1` | 可逆类别静默秒批，不可逆类别仍走人工 | `adapters/dsh/eligibility-gate.mjs:51` |
| `FG_PTC_ALLOW_RM_RF` | 关 | `1` | 允许 `rm -rf` 自证自批（应急用，审计留痕） | `adapters/dsh/eligibility-gate.mjs:65` |
| `FG_PTC_STRICT_ALL` | 关 | `1` | 全部不可逆类别纳入人工闸（默认只抓 rm-rf） | `adapters/dsh/eligibility-gate.mjs:68` |

**仅测试注入（9 个）** —— 生产环境设了会改变落盘位置（等于把留痕写丢），或改变运行时判定：

| 变量 | 用途 |
|---|---|
| `FG_TEST_MODE` | `1` = 声明「测试运行时」，给不走 `node --test` 的夹具用；生产设了会重新打开四个关闭型开关 |
| `FG_APPROVAL_DIR` | 覆盖审批单目录（默认 `.focus-guard/approvals`） |
| `FG_APPROVAL_TTL_MS` | 批准有效期（毫秒，默认 `1800000` = 30 分钟）；过期批准消费时作废并清掉 |
| `FG_AUDIT_FILE` | 覆盖 AUDIT.log 路径 |
| `FG_CASE_FILE` | 覆盖卷宗【三】/【四】路径（默认 `.ai/CASE_FILE.md`） |
| `FG_ENV_FP_FILE` | 覆盖环境指纹路径（默认 `.ai/env-fingerprint.json`）；夹具重放现场用 |
| `FG_STATUS_FILE` | 覆盖会话状态文件（默认 `<ws>/.focus-guard/status.json`） |
| `FG_WORKSPACE_FILE` | 覆盖 workspace 声明文件 |
| `FG_PYTHON` | 哨兵调用的 Python 可执行文件（默认 `python`） |

**内部（8 个）** —— 性能与探针，正常使用不需要动：

| 变量 | 默认 | 用途 |
|---|---|---|
| `FG_APPROVAL_SEAM` | — | 仅 `cli` 值生效：命令行审批接缝 |
| `FG_PROJECT_DIR` | 宿主 cwd | 项目目录提供者 |
| `FG_RUN_ID` | — | 审计行的 `run` 字段 |
| `FG_MODEL_ID` | 宿主声明 | 模型标识（工具清单判定用） |
| `FG_HEARTBEAT_INTERVAL_MS` | 10 s | 心跳写盘间隔 |
| `FG_STALE_AFTER_MS` | 30 s | 心跳陈旧判定线 |
| `FG_SENTINEL_CACHE` | 开 | `0` 关哨兵缓存 |
| `FG_SENTINEL_CACHE_SIZE` | 500 | 哨兵缓存条目上限 |

> **登记纪律**：新增 `FG_*` 必须同时改本节。未登记 = 用户不知道它存在 = 这个开关等于没做。
> 2026-10-29 盘点补录 8 个此前零文档的开关：`FG_EVIDENCE_GATE`、`FG_VALUE_GATE`、`FG_MUTATION_UNMAPPED`、`FG_AUDIT_MAX_BYTES`、`FG_AUDIT_ARCHIVE_KEEP`、`FG_BLAST_REPORT`、`FG_RESULT_ADMIT_BUDGET`、`FG_RESULT_ADMIT_BYTES`。
> 2026-11-07 补录 3 个：`FG_AUDIT_MAX_AGE_MS`、`FG_ENV_FP_FILE`、`FG_ENV_FP_AUTO`。

## 工作原理

**一份母版，两个宿主壳。** 三层分工：判定逻辑在 `src/core/`（不认宿主），宿主协议翻译在
`src/adapters/<host>/`（认宿主），事件编排在各自的壳里。

| 层 | 落点 | 认宿主吗 |
|---|---|---|
| 母版 | `src/core/`（27 个文件） | 不认——纯函数与纯数据 |
| DSH 适配 | `src/adapters/dsh/` | 认——把 DSH 的工具 schema 翻成母版语义 |
| ZCode 壳 | `hooks/guard.mjs`（1179 行，`hooks.json` 六事件） | **封存**：编排停止演进、版本独立；仍在服役。适配未拆出，与编排同在一文件 |
| DSH 壳 | `src/dsh/`（`pipeline.mjs` + `guard/` 11 段 + `seams/` 5 段） | 活跃 |

**每个运行时文件的第一行都写着它是谁**（2026-12-07）：`// @layer 角色 · 位置`。
角色分**内核**（改它改变放行/拦截/待批，或改审计落点）与**外围**（只记录、只支撑）；
位置分**母版** / **适配层** / **宿主缝**。两轴都要——「这是母版」不说它管不管放行，
「这是内核」不说它住在哪一层。查表在 `tools/lib/layers.mjs`，判据在
`tests/layer-header.test.mjs`，新文件不登记即红。

为什么非盖不可：`src/core/` 里并排放着 `redlines.mjs`（内核，改一行就是改判据）与
`temp.mjs`（外围，改坏了只是临时文件清不干净），目录看不出区别，得靠标签。

**两个壳是平行的，不是父子。** `src/dsh/` 2026-10-07 就作为 DSH 插件独立建立
（`feat(3.0.5): 峰谷成本收编阶段一`，当时只有一个 197 行的成本提示骨架），比母版抽取还早一天。
2026-10-08 一天内三次拆分（`constants`/`redlines` → `audit`/`risk`/`state` → `env`/`backup`/`approval`/`session`）
做的是**把两个壳共有的判定同时上收到中立层**。所以「ZCode 的重构成果搬进了 `dsh/`」是错的：
上收的是 `src/core/`，两边同时受益；`src/dsh/` 的编排从来只服务 DSH 宿主。

**曾经真的越界过一次，已经修掉——别把它当先例。** 10-08 拆分时把 `readStdinJson` / `sessionId` /
`projectDir` 放进了 DSH 适配层的协议模块，而 `hooks/guard.mjs` 反过来从那里取，
形成唯一一条 `zcode → adapter` 的反向依赖。10-18 架构审查发现后把三者移回 `hooks/protocol.mjs`，
与使用者同层（`69dea4c`：「去掉 ZCode 壳对 DSH 适配层的依赖」）。这三个函数是通用的 stdin / 会话 /
目录读取，本就不属于 DSH 适配层——**宿主壳的适配跑进别人家的适配层是分层错误，不是重构方向**。

两侧协议根本不同，这也是两条壳不能合并的原因：

| | ZCode / Claude Code 壳 | DSH 壳 |
|---|---|---|
| 触发 | `node hooks/guard.mjs <mode>`，`hooks.json` 六事件 | Cordis 插件 `apply(ctx)`，`ctx.on(...)` |
| 入参 | stdin JSON | SDK 事件对象 |
| 阻断 | exit code 2 / stdout JSON | 返回值 / 抛错 |

**「封存」封的是 ZCode 壳的编排，不是引擎，也不代表没被重构过。** 引擎一直在被重构，
方向就是「把共享判定搬出壳」。`guard.mjs` 现为 1179 行，涨回来的部分是宿主适配与编排，
不是判定逻辑（最近一次改它：2026-11-15 十处调用点改传载荷 `cwd`，否则别人的机器上卷宗静默不生成）。

改母版层必须两边都不崩——这也是 `smells` 把 `hooks/guard.mjs` 单列的原因（见 `ARCH-MAP` 的 `smells` 小节）。

**但「两边都不崩」不等于「两边一样」。** 母版新增能力时只接一侧，就会产生静默分叉。
最新一例：3.5.4 把画像里的 `stalledFuse.threshold` / `budgetGate.ceiling` 接进运行时，
解析入口 `governanceLimitsOf()` 只在 `src/dsh/postProgress.mjs` 被调用；`hooks/guard.mjs`
不 import `profileLoader`，于是 `pro` 画像声明的停滞阈值 6 **只在 DSH 生效**，ZCode 侧
恒为常量 5。两个壳都不崩、测试全绿，但同一个配置项在两个壳上给出不同答案。

这类分叉比崩溃更难发现：崩溃有堆栈，分叉只有一句「为什么我的画像不生效」。判据是
「封存壳是否 import 了这个母版模块」——可机械检查；纪律是给母版加能力时**要么两侧都接，
要么在变更记录里明写「本项对某壳不生效」**（3.5.4 写了后半个，没写前半个的后果）。

ZCode / Claude Code 壳（`hooks.json` 六事件）：

```
SessionStart       → 环境检测一次 + 卷宗载入（重建取证缓存与 TTL 表）+ 注入执法模型
UserPromptSubmit   → 批示识别（关键词预算 / 信用延期 / 特赦 / 追加额度 / y-n）+ 重置任务态（保留侦查缓存）+ shell 变化重检 + 任务链起新链
PreToolUse         → 平台命令拦截 + 本地哨兵（opt-in）+ 图书馆直写拦截 + 高危审批闸 + 熔断白名单 + 未取证拦截 + 污染核实闸 + 体积三闸 + 盲写拦截 + 卷宗免重读 + 改动前备份
PostToolUse        → 进度检测引擎（三池 / 续杯 / 停滞熔断）+ 卷宗取证记录 + 污染检测 + 抽查 + 委派 KPI 计分
PostToolUseFailure → 失败计入停滞
Stop               → 回合边界 + 证据锚点检查 + 授权识别核验 + 审批单格式校验 + KPI 兑现结算 + 额度台账落卷
```

拦截协议：PreToolUse 以**退出码 2** 拒绝工具调用（原因走 stderr，原文透传给模型）；Stop / PostToolUse 返回 `{"decision":"block","reason":...}` 打回重写。所有打回路径都有一次性保护（`stopBlocked` + 宿主的 `stop_hook_active`），不会因强制续跑变成死循环。

DSH 壳（`src/dsh/pipeline.mjs` 编排，各层实现在 `src/dsh/guard/`）在**同一条 PreToolUse 缝**上按序叠加（各段独立 fail-open，异常一律放行或原样透传）：

```
申辩入口(fg_appeal) → 第3层状态/取证校验 → 绝对红线(+上下文豁免/申辩凭据) → 第1.3层动笔闸
→ 第1.4层整读闸 → 第1.5层命令硬校验 → 资格审核闸(fg_apply) → 改动面闸
→ 体积刺客三闸(Read/Grep/cat) → 污染核实闸 → 第2层语义预判(哨兵) → next
```

- **第 3 层取证校验**只对**已存在文件**的修改要求先读；**新建文件**无目标可读，直接放行（否则死锁）；
- **L3 不接红线上下文豁免**（闸接、L3 不接）：闸是"无授权即 deny"、无人类环节，必须自判豁免；L3 是"转人工审批"、人类环节本身就是裁决。若 L3 也豁免，"数据形态的高危命令"会无人审批直接放行——风险不对称。判定写在 `checkEligibility.mjs` 第 3 层注释里，防后人当缺陷改回。

留痕协议：AUDIT.log（JSONL）每条带 `seq`（事件唯一号）/ `chain`（任务链，委派派生 `/dN` 子链）/ `ref`（父事件）三字段——流水账可随时重组为因果树：`node packages/core/tools/audit-chain.mjs <AUDIT.log> [--mermaid]`。

**行构造只有一处**：`core/audit-writer.mjs::buildAuditRow()`。七字段（时间/会话/动作/触发条件/级别/证据/是否特赦）与因果链三字段由它统一生成，`seq` 用进程内单调计数（不用 `performance.now()`——同毫秒连写会撞号）；`appendAudit()` 落盘前还有一道 `normalizeRow()` 兜底，绕开构造点直传裸行也会补齐七字段。**别在调用点再手写行对象**：2026-10-29 之前有 5 处各写一份，字段集各不相同，实测日志里漂出三种形态、17 组 seq 重复。体检命令 `node packages/core/tools/log-audit.mjs` 末尾的「行契约体检」段会报缺字段与撞号。

落盘全图（写入面共 9 处）：AUDIT.log、卷宗【一】环境声明、【三】侦查记录、【四】额度台账（同 CASE_FILE.md）、会话状态（`<ws>/.focus-guard/`）、改动前备份（.ai/backup/）、PATTERNS.md 经验库、临时资源清扫、派生积木与索引（仅 library-build 写到 .ai/output/library/）。

**内存态（不落盘）**：`packages/core/src/core/sessionScratch.mjs` 统一托管「按会话分表的进程内临时数据」——
`nativeReadSet` / `evidenceBlockedOnce`（本会话读过的路径、已拒过一次的路径）、`remindedNoBackend`（已提醒过没装检索工具）。
两种形态：`sessionSet(name)` 给每会话一个 `Set<T>`，`sessionFlag(name)` 给一个「已做过」标记。
三件事必须做到：**按会话隔离**（DSH 单进程多会话，共享会让 A 读过的文件被判成 B 也读过）、
**能一键清空**（`clearSession(sid)` —— 测试与基准靠它把状态摆回已知起点）、
**有上限**（每表最多 200 个会话，超出按插入序删最旧，长驻进程不无限涨）。
新增会话级内存态一律走这里，不要再各模块 `new Map()`——那样等于又造一个清不掉、测不了的表。

### 常驻注入的体量

常驻注入 `SESSION_RULES` 运行期实测 **222 字**（149 全角 + 73 半角，≤500 字立法上限；2026-10-24 按需注入前为 425 字，3.0.0 因果链提示 +14 字已含在现值内）。典型长会话的执法可见开销加权实测 **3152 字 ≈ 2101 tokens**（2026-11-26 复测，`npm run bench`；较 2026-10-22 的 3425 降 273，全部来自下表三行：常驻注入 545→300、卷宗放行 145→144、触发③ 278→260，其余报文未变）：

| 场景 | 引擎实测字符 | 会话内次数 | 加权 |
|---|---|---|---|
| SessionStart 常驻注入 | 300（222 规则 + 78 JSON 信封） | ×1 | 300 |
| 卷宗免重读放行（最高频） | 144 / 次 | ×10 | 1440 |
| 触发③体积三闸（三连拦场景合计） | 260 | ×1 | 260 |
| 熔断出口（拒绝 + 打回） | 268 | ×1 | 268 |
| 动态预算续杯 | 73 / 次 | ×3 | 219 |
| 推送闸拦截 | 182 | ×1 | 182 |
| 强制场景未委派提醒 | 131 | ×1 | 131 |
| 触发①未取证就改 | 56 / 次 | ×2 | 112 |
| 委派摘要超长拒收 | 107 | ×1 | 107 |
| 上下文污染检出 | 93 | ×1 | 93 |
| 盲写拦截 | 40 | ×1 | 40 |
| **加权合计** | | | **3152 字 ≈ 2101 tokens**（1 token ≈ 1.5 中文字符，区间 1576–2627） |

注意 **545 这个脏数已不成立**（2026-11-26 复核）：其中约 89 字是 42条 版本核验对「已封存」副本的假警报，现已由 `guard.mjs` 的 `head.includes('已封存')` 跳过修掉（实测 start 输出中已无该条），ZCode 注册表核验也已改为 `FG_ZCODE_DEPLOY_CHECK=1` 显式开启。现读数 300 = 222（规则正文）+ 78（JSON 信封 `{"hookSpecificOutput":…}`）；工作区存在 `HANDOFF.md` 时再加 46（实测 346）。上表按 `npm run bench` 实测原值记录。

复测：`npm run bench`。v2.2.0 曾对报文做电报体压缩（当时相对更早版本 -31.6%，对比基线已失效，只作历史记录）；2.4.0 起审批单与委派报文变长，故当前总量高于那次优化后的数值。报文只保留"标签 + 动作指令"，规则细节由技能与法典承载。

**技能层成本（2026-11-20 首次量化）**：技能正文**不进常驻注入**——常驻的只有 name + description，正文按需加载。按本仓口径 1 token ≈ 1.5 中文字符：

| 项 | 何时付 | 字符 | tokens |
|---|---|---|---|
| 三份技能的 description（常驻） | 每会话 | 123 + 139 + 117 | ≈ 82 + 93 + 78 |
| `focus-thinking` 正文（只管怎么想） | 加载一次 | 1,042 | ≈ 695 |
| `focus-plan` 正文（动笔前拆解） | 加载一次 | 1,254 | ≈ 836 |
| `focus-rules` 正文（法典镜像） | 加载一次 | 12,645 | ≈ 8,430 |
| 对照：整读 `docs/RULES.md` 全本 | 读一次 | 30,892 | ≈ 20,595 |

**为什么拆成三份**：拆前是一个技能背两件事——第 0-6 节聚焦方法 948 字符，第 7-17 节法典 12,453 字符。只想要「别跑偏」时，93% 的加载成本付在了法典上。拆开后聚焦场景每次省 ≈ **7,735 tokens**（8,430 → 695），代价是常驻多一份 description（78 tok/会话，8 会话 624 tok）。约 **12:1** 的账，只要它在一个会话里被加载过一次就回本。

镜像 12,645 字符 = 全本 30,892 的 **41%**，所以「加载镜像而不是整读全本」每次省 ≈ **12,165 tokens**——第一次挡住一次整读就回本。以 8 个真实会话合计 74,143,948 tokens 为分母：常驻 253 tok/会话 × 8 = 2,024 tok ≈ **0.003%**；一次法典加载 ≈ **0.091%**，是前缀抖动成本（0.43%）的 **21%**。

**注意字符/token 比值随文体变**：中文散文约 1.5 字/token，代码与路径接近 4 字/token，用同一个除数算两种文本会差 2.7 倍。所以「0.43% 那个成本」用的是 est4（字符/4，对混合会话校准 1.13x），而本表用 1.5（纯中文技能正文）——两个数不能互相引用。

### 卷宗条目维护（2026-10-30）

**定位**：`workspace.json` 是**人格连续性**的载体，不是按目录分桶的聊天记录。所以这里的操作全部是**人工发起、人工确认**——不做自动淘汰，不做"猜你想删哪条"。

**实测病根**（本机真实卷宗，10 条顶格）：4 条是口语碎片（「哦！遵循它」「我是说新功能」「然后是基于这个项目为跳板你懂吧」「对了我安装pclce…」），脱离上下文无指代对象。而淘汰是 `slice(-MAX_ITEMS)`——**说十句闲话就能把「本科→普通级→高级」这种长期目标挤掉**。被挤掉的恰好是唯一一句像"人"的话。

**四个标签**（自由标签会失控，只留四个）：

| 标签 | 语义 | 注入 | 上限淘汰 |
|---|---|---|---|
| `[goal]` | 长期目标 | 是（剥掉标记） | **永不挤掉** |
| `[done]` | 已完成 | **否** | 按 FIFO |
| `[note]` | 备注 | **否** | 按 FIFO |
| 无标签 | 普通决策 | 是 | 按 FIFO |

用文本前缀而非结构化字段：零 schema 变更、可逆、人可直接编辑文件。解析集中在 `workspace.mjs` 的 `parseTag` / `stripTag`，将来换结构化只改这两处。

**命令**（`fg case`）：

```bash
fg case                        # 列出条目（序号 + 标签）
fg case --score                # 附分数与理由（**仅参考，不作判决**）
fg case --tag 1 goal           # 打标签；不传第三个参数则清除
fg case --drop 2               # 删除第 2 条；先整份备份到 archive/case-dropped/
```

**打分为什么只是参考**：初版判据把「其实我不想只止于本科论文级…」扣成 0 分（因为以"其实"开头），那恰恰是最该留的一条。现改为只在**极短句**上扣语气词。纯启发式判断不了"这是不是目标"，所以标签必须人工打——分数只帮人快速扫，不替人决定。

**超预算不裁剪**（2026-10-30）：原先按 1200 字 `slice` 会在头部**切半句**；改成"丢整条"也只是换一种丢法——被丢的那条对新会话等于不存在。**半句比不写危害大得多**，所以现在超预算就让它超，上限由 `MAX_ITEMS × MAX_CHARS`（10 × 200 = 2000 字）兜底。

**边界**：`[done]` / `[note]` 只是不注入，**文件里仍保留**——不删数据，只降噪。

### 前缀稳定性（2026-10-29）

**先说宿主怎么处理系统提示**：`request/context` 里 `systemPromptUpdate: "in-history"`——系统提示放在**历史**里，它变了是**追加一条新的 system 消息**，不是改写前缀。所以"系统提示一变，后面整段历史都按未缓存价重付"**不成立**：前缀照常命中，代价是多追加一条（约 2.5k tok/次）。宿主面板 99.6% 的命中率与本节测的"字节稳定率"量的不是一回事，不能直接比。

**为什么做稳定（2026-11-20 改口径）**：前缀逐字节相同是缓存命中的**必要条件**——抖一次就必然不命中。所以这是「FG 有没有把别人的缓存弄坏」的问题，不是「省多少」的问题。判据也是二值的：版本数 = 1、断点 = 0（`prefix:drift --strict`），不依赖任何成本采样。冻结之后同一会话的前缀只有一份，出问题时能直接归因（FG 抖还是宿主变了，`prompt-prefix-host` 分开记）。成本确实也省一点（见下 `--cost`），但那是**副产品**，不是做这件事的理由——只按省钱算，0.43% 会让「不做」也显得合理。

- **实测**（`npm run prefix:drift`，读真实会话落盘）：工具表（56,486 字）与首条 user 段**全程 1 个版本**；系统段 2 个版本。逐字段拆开：**决策 1 版、约束 1 版、「上次会话」2 版**——抖动源是快照行。
- **病根不是"历史太长"，是"别人的快照"**：`workspace.json` 每工作区一份，同一工作区的并发会话在回合结束各写自己的快照，于是 A 的系统提示里忽而是 B 的快照、忽而是自己的。
- **规则**：`[FG-WORKSPACE]` 段**会话首步冻结**——本会话第一次渲染出什么，整场会话就是什么。换会话自然是新的一份（交接信息仍在）。代价如实说：本会话内新增的约束不进提示；但约束由闸门实时执行，提示里那份只是提示。
- **可测**：每次装配算一次 FG 段指纹，同一会话内变了就写一条 `prompt-prefix-shift` 审计（带段名与字节差）。顺序变了也算变。
- **观测点必须在最外层**（2026-10-30 修）：Cordis waterfall 的派发是 `cbs.shift()`（源码 `lib/index.js:317`，注释原文 `Listeners run outermost-first`）——注册在前的先跑。观测器原先住在 rules 监听器内部自算，而 cost 段由外层在 `next()` 之后追加，观测点只能看到半截。现改为独立监听器、注册在 `system-prompt/assemble` 第一位，`next()` 返回的才是最终装配。测试用真实 `apply(ctx)` + 按 `shift()` 语义跑链锁住这条，变异（把它挪到最后）会红。
- **字节口径**：指纹用 `Buffer.byteLength(text,'utf8')`，不是 `text.length`。中文一字 3 字节，用 UTF-16 码元数却把差值写成 `B` 会低估约 3 倍。
- **宿主段单独诊断**（2026-10-30）：宿主的工具表 / 系统提示 / 技能目录变了前缀也会断，但**不归 FG 管**。`hostTracker` 只看非 `focus-guard-*` 段，变了写一条 `prompt-prefix-host`，**每会话最多一次**——用来区分"FG 又抖了"与"宿主变了"，且不混进 `prompt-prefix-shift`。
- **fuse 白名单是限次免检**（2026-10-30）：`focus-guard-fuse` 随熔断开关每回合合法翻转，只由它引起的抖动不写审计。但同一会话内累计超过 3 次判为 `churn` 照常报——正常熔断是"拨一下"，连拨第四次说明它在抖（state 读错/写错），白名单不能把真故障吞掉。
- **黄金指纹**（CI 可复现）：固定 `SESSION_RULES` + 固定卷宗记录 + `FUSE_NOTICE` → 断言 FG 段指纹 / 总字节 / 分段字节。注入内容漂移会直接红，不必等本机探针；改内容须显式更新黄金值（评审门槛）。
- **压力值**（`npm run prefix:drift --ab`，30 回合 + 并发会话每 3 回合改写快照）：改前 11 版本 / 19 次断点 / 36.7%；改后 1 版本 / 0 断点 / 100%。**这是最坏情况的构造，不是现状**——真实落盘里每会话只变 1 次。
- **成本量级**（`npm run prefix:drift --cost`，8 个真实会话，2026-11-20 重测）：合计额外 **315,872 tok / 74,143,948 tok = 0.43%**，费用 **$0.224479 → $0.221484（省 1.33%）**。但**分布极不均**：5/8 会话有追加、3/8 一次都没抖；单会话省幅 **0.22% ~ 11.83%，跨度 50 倍**。原因在分母——300 步的 `feda270d` 一个会话占总量 89.6%，却只省 0.47%；20~32 步的会话省 7.6%~11.8%。所以「省几个百分点」必须带分母，否则同一件事能说出 0.2% 和 11.8% 两个数。
- **费用比 ≠ token 比**：FG 抖 480 字 → 宿主追加 **10,280 字**完整系统提示（21 倍放大），此后每步都背着。token 比与费用比差 3.3 倍，原因只有一个：追加的那份是**未命中**（$0.15/M），比命中（$0.003/M）贵 50 倍。
- **面板对账（2026-11-20 首次生效）**：`panel-runs.json` 有 3 条 10-22 的记录，修完 `--cost` 的选样后能匹配到 2 条（`002c143b`、`a38d308d`）。实测 **550,918 tok / 缓存读 478,336（命中 86.8%）**，`实测/est4` = **1.13x / 1.14x**——「字符/4」在中文场景下**低估约 13%**，所以上面 0.43% 的 est4 值真实量级约 0.49%（校准样本只有 n=2，别外推）。面板数字仍只能人工从宿主抄（`collect-panel.mjs --init` 生成模板）。命中率分母统一用**输入**（`cacheRead/(cacheRead+uncached)`），不含 output——与 `collect-panel.mjs` 同口径。
- **取证**：`npm run prefix:drift --strict`——工具表与首条 user 段多版本即 exit 1；系统段默认只报（熔断告知与换会话交接会合法地变一次），要看严加 `--fail-on-system`。它是探针不是闸门：输入是本机会话落盘，CI 上无从复现。

## 交付流程（2026-12-05 定）

四段，顺序即语义：**开发 → 闸 + 校验 → 客户端检验 → 打包交付**。前一段绿了才进下一段。

1. **开发**——写完。
2. **闸**（`npm run gate:fast`，约 1s）——判「这段代码、这份文档本身成不成立」。
   十六道静态闸并发 4（全是只读判据），第一道红即不再派新步。它便宜，所以排最前：
   文件本身就不成立时，不该先花 20 秒跑完用例才知道。
3. **校验**（`npm run test:all` 及其后的 eval / selftest / bridges）——判「行为变没变」。4. **客户端检验**（`npm run client:path`）——判「装出来的包在用户机器上成不成立」。
   它自己 pack → 解包到系统临时目录 → 在包外 cwd 跑，验的是**包**，不是源码树。
5. **打包交付**（`npm run client:pack`）——前三段全绿才产出 `dist/*.tgz`，
   并把 `名字 + sha256 + 文件数` 写进 `AUDIT.log`（`client-pack` 事件）。

三条不许，都是踩过的：

- **不许跳过闸直接跑全量**：5 秒能判的，不值得等 40 秒。
- **不许拿客户端检验替代校验**：`client:path` 验的是包能不能装、装了能不能跑，
  它不看行为是否改变；拿它顶替全量，等于把「行为回归」这一层整个省掉。
- **不许红着打包**：`client:pack` 脚本内先跑 `npm run check`，红即退出、不产出 tgz；
  手敲 `npm pack` 不在此列——那属于绕过闸门，按法规须先批示。
  这一趟的全量**文件级并发固定 1**：默认 4 在 Windows 上会因句柄争用偶发红，日常 18s /
  交付 54s 是刻意的取舍（日常要快，交付要一次就对）。
- **不许在客户端检验里另立模块判据**（2026-12-08）：模块行为归测试（`test:all`），
  客户端检验只判「包成不成立」。同一个行为在两地各写一条断言必然分叉——`dispose()`
  真删这一条，`temp-entry.test.mjs` 已经断言了四遍（`:49` `:102` `:112` `:121`），
  再在 `client:path` 里加一行就是第二套真值。而且「模块·X」这种枚举永远只覆盖
  被想起的那几个，**判据只能有一处，在测试里**。真要验客户条件（路径、files 白名单、
  包外 cwd），那是包面问题，写进那九项，不按模块加行。

**同一棵树只验一次（2026-12-05）**：`client:pack` 内部本来就要跑 `npm run check`，
人却在它前面又手跑一次——同一条链两遍，76s 变 152s，一次交付拖成五分钟。
判据不能靠「记得别跑两遍」，改成工作树指纹：`check` 绿了就把 `git write-tree` 的结果
写进 `.focus-guard/verify-stamp.json`；`client:pack` 先算同一个 hash，一致就跳过校验，
不一致（改一个字也算）照跑。取不到 hash（无 git）时一律照跑——宁可慢，不可漏。
于是「改完 → `npm run client:pack`」是**一条命令、约 40 秒**，不再有第二遍。

**全链编排（2026-12-05 晚）**：`check:inner` 从一条 `&&` 串改成 `tools/check-chain.mjs`。
串行里最大的两段互不相干却要排队（全量 21s、eval 7s），全链 36s 里有 7 秒纯在等 eval。
现在只有两处顺序是语义要求——`gate:fast` 必须最先（文件本身不成立时不该先跑用例）、
`gate:slow` 必须最后且独占（它装进真实 DSH profile，与别人并跑会互相踩）——中间六段并发。
实测 **36s → 25s**。`FG_CHAIN_SERIAL=1` 退回串行（复现偶发红时用）。

报错口径（2026-12-05 定）：**闸与校验报错必须一行给全「文件:行号 · 函数 · 原因」**，
不得让人二次回查。静态闸走 `renderFinding`（函数名由 `site-locate.mjs` 从源码推断，
不信栈——V8 会内联薄封装）；测试走 `audit-isolation` 的失败清单（函数名取栈里
第一个非测试框架的用户帧）。取不到函数名就只给行号，**不编一个出来**。

## 测试与质量闸

```bash
npm test                                             # 全量验收（用例数随版本增长，以实际输出为准）
npm run test:eligibility                             # 资格审核（六层 + 红线豁免 + 申辩）
node --test packages/core/tests/integration.test.mjs  # 端到端（画像→审核→授权→闸→取证闸）
node --test packages/core/tests/profile.test.mjs      # 画像加载
npm run eval                                         # 对抗评测：61 条高危写法 + 34 条良性命令，有漏检或误报即 exit 1
npm run bench                                        # 报文体量基准
npm run bench:decision                               # 判定基准：15 用例×10 轮 → 准确率/误伤率/p50-p95（基线锁定）
npm run bench:tasks                                  # 任务测试：50 组真实任务串 → 组通过率/误伤/漏拦
npm run bench:cost                                   # 成本基准：读台账【五】与 AUDIT.log → token/USD/拦截/误伤比
npm run check                                        # 全链：测试 + eval + selftest + 静态闸 + 真装（pre-push 跑的就是它）
npm run gate:fast                                    # 只跑静态闸（约 1s，pre-commit 跑的就是它）
npm run gate:slow                                    # 真装一遍（npm pack + dsh plugin add；发布前/check 才跑）
npm run library                                      # 派生积木构建（默认 --src .ai/library --out .ai/output/library，幂等）
npm run chain -- <AUDIT.log路径> [--mermaid]         # 执法档案因果树渲染
npm run sentinel -- --check "<命令>"                  # 本地哨兵单条预判
npm run focusguard -- pending                        # 查看待批请求（rm-rf 人工闸门）
npm run focusguard -- approve <id>                   # 人类在终端批准该次不可逆操作（一次性）
npm run focusguard -- list                           # 已批准未消费的请求
npm run test:bridges                                 # 扩展包桥测试（单独跑）
```

### 端到端用例的并发（2026-12-05 定）

`acceptance.test.mjs` 一个文件 102 个用例、480 次真进程调用，此前占全轮 90% 的时间。
两次提速，判据都没动（仍是真进程、真 CLI、真 exit code）：

- **`spawnSync` → `spawn`**：`spawnSync` 会把事件循环堵死，套件内的并发度被锁成 1。
  换成异步 `spawn` 后单次成本不变（本机均 61ms），但才谈得上并发。
- **`describe(..., { concurrency: CONC })`**：19 个套件逐个跑、套件内并发。
  `CONC` 默认 8，`FG_ACCEPTANCE_CONCURRENCY=1` 退回串行（要复现偶发红时用）。

实测（本机 20 核）：单文件 33.7s → **14.0s**；全量日常 34s → **18s**，交付趟 76s → **54s**。

并发后必须补的两处隔离，否则是新的假红来源：

- **审批目录按 runner 分**：`FG_APPROVAL_DIR` 原先全文件一个，两个用例同时触发
  rm-rf 会互相顶掉待批单。现在「每轮一个根、每 runner 一个子目录」。
- **`NODE_OPTIONS` 置空**：宿主注入的删除垫片每次多花 ~8ms 启动，还把真删除改成
  「挪回收站」——与 CLI 真实行为不符。测试子进程不要垫片。

**删除与回收站（2026-12-05 定）**：宿主垫片把 `rmSync` 改成「移入回收站」，而测试删的
全是自己造的 `fg-t-*` 沙箱——账本记着「已删」、磁盘上还在，统一调度的账永远对不上
（实测一轮全量能在 E: 回收站留 1800+ 条）。两条判据：

- **产生侧**：测试子进程统一带 `CODEBUDDY_SAFE_DELETE_ENABLED=0`（垫片第 25 行的总开关），
  删自己的沙箱就是真删。
- **清理侧**：`delete.mjs::removeHard` 是唯一「关掉保护再删」的出口，只用于沙箱与临时产物，
  不碰用户数据；`audit-isolation` 收尾用它，不再自己拼 `rmSync`。
- **判据侧**：`check-chain` 收尾数一遍回收站，**本仓库路径的条目跑前跑后必须一样多**。
  这条判据是必须的：`dispose()` 判「删没删掉」用 `existsSync(原路径)`，而垫片干的正是
  「让原路径消失」——两者同构，所以 1015 条断言一条都不会红，1800 条垃圾在回收站里躺着
  也没人报。观测对象换成本身，才能红。

### 测试夹具的公共集（2026-11-30 立，2026-12-04 合一）

`packages/core/tests/lib/` 只有一个文件，临时资源入口不在这里——它在 `src/core/temp.mjs`：

| 文件 | 管什么 | 为什么必须共用 |
|---|---|---|
| `tests/lib/harness.mjs` | `sandbox(tag)` 一次设好 TEMP/TMP/`FG_STATE_DIR`/`FG_AUDIT_FILE`；`noop` / `pass` | 113 个测试文件里 54 个手写审计重定向、61 个手写临时目录，漏一个 env 就写脏真实 `.focus-guard/AUDIT.log` |
| `src/core/temp.mjs` | `tempDir` / `tempFile` / `dispose`：落 `scratchDir()`（= `stateDir()/tmp`，项目内）、命名 `fg-t-`、进程 exit 自删 | 测试与工具曾各有一份（`tests/lib/` 下一个、`src/core/` 下一个），落点还不同；同一个「退出时删」的规则实现两遍，改一处漏一处 |

临时入口放在 `src/` 而不是 `tests/lib/` 是有意的：它不属测试也不属工具，属**进程**。
测试通过 `FG_STATE_DIR` 重定向自动落进沙箱，工具落真实状态目录——同一个函数覆盖两侧。
2026-12-04 之前测试侧那份副本已删除，`tmp-hygiene` 有一条断言挡它复活。

`sandbox()` 只 import `temp.mjs` 这一个 `src/` 模块（它只依赖 `tempPath.mjs`，求值期不读 `FG_*`），
必须在任何**其它** `import` 之前调用（顺序是 `sandbox()` → 动态 `import`）。
顺序错了重定向就失效，而失效的样子是「测试全绿、真实审计被写脏」，只有 `audit-isolation` 会红。

### 临时文件反查（2026-12-04，同日升级 v2）

统一入口只解决了「谁该删」，没解决「这是谁造的」。`E:\DSH\.fg-tmp` 那次核查，
91 个条目、25 种旧前缀，只能逐个 grep 猜，最后给出的结论是「代码里零命中」——
那不是答案，是没证据。

**v2 的判据是「反查强度不低于创建强度」**：造的时候记的每一列，查的时候都必须能过滤。
原来账本有 `tag`/`pid`/`site`/时间四列，查询却只支持按 `name` 精确匹配——等于造了四列
只用了第一列。那不是"证据不足"，是自己把证据扔了。

账本（`src/core/tempLedger.mjs`）一个资源记一行 `make` + 每次释放一行 `dispose` 汇总：

```json
{"v":2,"op":"make","at":"...","run":"15284@1796290820117","pid":15284,"ppid":3120,
 "argv":"node --test tests/x.test.mjs","cwd":"...","kind":"dir",
 "name":"fg-t-pre-4FvD3F","tag":"pre","site":"tests/lib/harness.mjs:42",
 "chain":["tests/lib/harness.mjs:42","tests/pre.test.mjs:12"]}
{"v":2,"op":"dispose","removed":3,"names":[...],"failed":[],"leaked":[]}
{"v":2,"op":"keep","count":1,"names":[...],"why":"FG_KEEP_TMP=1，保留现场（不是泄漏）"}
{"v":2,"op":"reap","count":12,"byRule":{"tmp-dir":12},"names":[...]}
{"v":2,"op":"reap-fail","count":1,"failures":[{"name":"...","code":"EBUSY","phase":"remove"}]}
{"v":2,"op":"scan-fail","count":1,"failures":[{"name":"...","code":"ENOTDIR","phase":"readdir"}]}
```

`chain` 是调用链而不是单帧：`harness.sandbox(tag)` 这类转发下 `site` 指向夹具本身，
`chain[1]` 才是真正提出这个资源的地方。只留单帧等于把「谁盖章」当成「谁要的」。

六种下落各有专名，混在一起会指错整改方向：

| 下落 | 含义 |
|---|---|
| `dispose`（成功） | 正常释放 |
| `dispose` + `failed` | 删失败（EBUSY/EPERM），等 TTL 收 |
| `dispose` + `leaked` | rm 返回了但文件没走（句柄占用），最阴的一种 |
| `keep` | 作者主动 `FG_KEEP_TMP=1` 留现场，**不是泄漏** |
| `reap` / `reap-fail` | 被 `scratch` 按 TTL 收走 / 想收却收不掉 |
| `scan-fail` | 那一轮**没列目录**（`readdir`/`lstat` 失败），删除动作没发生过 |

最后两行必须分开：`reap-fail` 的结论是「查谁握着它」，`scan-fail` 的结论是「目录被什么
占住了」——整改方向相反。混记的代价实现过：夹具故意把 scratch 目录换成一个文件，
每跑一次测试就往账本记一条 `reap-fail: ENOTDIR`，反查时看到「TTL 回收失败，要查谁握着它」，
而那个文件连回收名单都没进过。噪声不会让人少查一次，只会让人不再看。

`dispose` 不再 `catch {}`：`scratch.mjs` 重构时立的「不吞错误」对产生端同样成立——
EBUSY 与「已删干净」在外部同形，才是「清了半天还有」查不出原因的根子。

四层判据，可靠性从高到低：

| 层 | 依据 | 能回答 |
|---|---|---|
| 账本 | `stateDir()/tmp-ledger.jsonl` | 哪个文件哪一行造的、哪个 pid / 哪次运行、删了没有、为什么没删 |
| 落点 | `<项目>/.focus-guard/tmp` = 现役（`scratchDir()` 就是 `stateDir()/tmp`）；`tmpdir()` 根或 `%TEMP%/focus-guard` = 12-04 前 | 哪一代的（位置即版本号） |
| 形态 | `fg-t-` = 统一入口；`fg-<功能>-` = 各写一份；`focus-guard-*.json` = 状态文件 | 是不是临时资源、该不该混进"垃圾"里数 |
| git 历史 | `git log -S fg-<tag>` | 产物还在、代码已删时，当初是谁造的 |

```bash
node packages/core/tools/tmp-why.mjs fg-t-pre-4FvD3F   # 单个：父文件 + 调用链 + 下落
node packages/core/tools/tmp-why.mjs --all             # 扫三个落点，按代次分类
node packages/core/tools/tmp-why.mjs --runs            # 按进程运行聚合：造了多少、删了多少、剩多少
node packages/core/tools/tmp-why.mjs --gone            # 账本记过、磁盘上已不在的（历史旧文件）
node packages/core/tools/tmp-why.mjs --tag pre         # 某个 tag 的完整历史
node packages/core/tools/tmp-why.mjs --site harness    # 哪个调用点造得最多（子串，抗行号漂移）
node packages/core/tools/tmp-why.mjs --run <id> --pid <n> --kind dir --argv test --cwd packages
node packages/core/tools/tmp-why.mjs --op reap-fail     # 只看看收不掉的那批
node packages/core/tools/tmp-why.mjs --op scan-fail     # 只看没扫到的（与上面不是一回事）
node packages/core/tools/tmp-why.mjs --since 30m
```

`--runs` 是「哪一次跑漏了」的直接答案。`.fg-tmp` 那次只能靠 mtime 分两批猜；
有了 `run`（`pid@启动时刻`，不是裸 pid——pid 会回收）就能说清「11:00 那次造了 71 个、
删了 0 个」，而"删了 0 个"与"进程被 kill"是同一件事。

账本放 `stateDir` 根、名字不带 `fg-t-` 前缀，`scratch` 的清理正则匹配不上——
它是**过程记录**，要活过产物本身（产物被删了才最需要查它是谁造的）。
保留期 **10 天**（= tmp 区 7 天 TTL + 3 天容错），超过 2 MB 才轮转，单日异常高频时
最多留 4000 行。保留期必须 ≥ TTL：否则文件在第 7 天被收走，而记着"谁造的"那一行
在第 5 天就被轮转删掉，反查面对一次刚发生的回收只能说「账本里没有」。
`FG_TMP_NO_LEDGER=1` 关闭（沙箱根目录这类夹具用）。

五条闸钉住「可反查」这个前提：

- `tmp-hygiene`：tag 必须是字面量。`tempDir('x-' + n)` 造出来的名字没有可检索的词，
  账本一旦被清就彻底查不到；
- `tmp-hygiene`：`dispose()` 里不许有 `catch {}`，且必须落 `op:"dispose"` 记录 +
  删后 `existsSync` 复查——这三条一起才叫「删了」；
- `tmp-hygiene`：账本写失败必须计数（`ledgerBroken`）并在退出时报出，
  否则"查不到"会被误读成"没造过"；
- `temp-entry`：`temp.mjs` 里只许有一处真正造目录的调用（`mkdtempSync(join(box()`）；
- `temp-why`：多轴查询逐列验证——`tag`/`kind`/`run`/`pid`/`site`/`argv`/`cwd`/`since`
  加一条新判据就少一个"记了但查不到"的字段。

`normTag` 会剥掉调用方自带的 `fg-` / `fg-t-` 前缀：`mutate.test.mjs` 曾传
`"fg-mutate-e2e-"`，造出来是 `fg-t-fg-mutate-e2e-…`，两层前缀会让形态判据把它当成旧代。
前缀只该由入口给，调用方只回答「这件事叫什么」。

公共集治不了全部重复：`smells` 量出的 104 条测试重复块里，`acceptance.test.mjs` 一个文件占 28 条。
那是**文件内**每个用例重写同一段 arrange，抽到公共 lib 不动它——要在文件内抽 `describe` 级 helper 或改表驱动。

### 双包架构：范本 + 衍生

本仓是 npm monorepo，**一个项目、两个包**：

| 包 | 路径 | 定位 |
|---|---|---|
| **`focus-guard`** | `packages/core/` | **零依赖范本**——引擎钩子、技能、核心工具、法条文档、**DSH 原生插件**。`npm install focus-guard` 只下载本包，不拉任何外接依赖。主分支即从此包发版，可衍生无数变体。**DSH 挂载的正是这个包**——它的 `package.json` 版本就是 GUI 里显示的那个。 |
| **`focus-guard-extended`** | `packages/extended/` | **扩展衍生包**——依赖 core（版本随主版本），承载重型外接三件套：OpenViking 积木同步桥（`viking-bridge.mjs`）、Needle 2 外判运行器（`needle2-sentinel.mjs`）、Semantica LPG 图谱导出（`audit-chain-semantica.mjs`）。 |

衍生纪律（详见 [packages/extended/bridges/README.md](../packages/extended/bridges/README.md)）：桥只依赖主分支**契约**（审计 JSONL 格式、哨兵外判协议、积木 INDEX 格式），禁止 import 主分支源码，禁止被主分支引用（验收用例锁定零反向依赖）；桥故障一律静默回退核心默认行为。新增外接 = 在 extended 包加一个自包含文件 + 一条桥测试。

- **CI**：每次推送/PR 自动跑验收 + 对抗评测（[.github/workflows/ci.yml](../.github/workflows/ci.yml)）。Windows 必过；Linux/macOS 为观察项（验收里仍有数处 Windows shell 检测用例未平台化），Node 18.20 / 20 / 22 矩阵。**CI 不是发布闸**——它只跑这个快速子集，整条 `npm run check`（eval:dsh / selftest / privacy / manifest / docs:lint / lint / smells / schema:verify）只在 `publish.yml` 跑；两边不是同一条命令，别拿 CI 绿当发布依据（2026-11-08 定）；
- **闸门挂在提交上，不挂在记性上（2026-11-26）**：闸门要人「记得跑」，等于大部分时候没跑。两个钩子分工，把「每次改动都跑一遍」变成不必记性的动作——
  - **pre-commit（约 1s）**：先重生成 `docs/STATUS.md` / `docs/MODULES.md` 并 `git add`，再跑 `npm run gate:fast`（privacy / quality:audit / manifest / docs:lint / modules:audit / lint / legacy / smells / schema:verify / install:check / docs:drift / docs:refs 十二条静态闸），**不过即阻止提交**。挡的是「这段代码或这份文档本身就不成立」，改完当场就能改；
  - **pre-push**：跑 `npm run check`（上面那套 + 测试 + 对抗评测 + `gate:slow`），不过即阻止推送，结果留痕 AUDIT.log（`ci-pre-push` 事件）。挡的是「行为变了」，代价高，所以放推送。
  - **真装不进 fast 闸**（2026-11-26）：`install:gate` 会 `npm pack` 并在 `~/.dsh/profiles` 里建一个真实 profile 再拆掉，且依赖 dsh / pnpm / 网络。本机热缓存实测 1.1s——**不是因为它慢才拆**，是因为提交闸在不同机器上做的事不同（无 dsh 直接跳过）、会写 $HOME、冷环境成本不受控。拆成 `gate:slow`，静态的 `install:check` 留在 fast 闸里挡根因（install 系脚本 / engines.dsh / bundles 字段）。
  - 清单只有一份：`check:inner` = 测试类 + `gate:fast` + `gate:slow`，两个入口共用同一串静态闸，不各抄一份（抄两份必然分叉）。
  - **报点必须是真的（2026-11-30）**：闸门红时给 `文件:行号`；行号找不到就只给文件名，**不补 `:1`**。
    此前 `modules-*` 五处 finding 一律写死 `line: 1`，一条命令跳到清单开头，还得自己在 350 行里找那个 id——
    "看起来有定位"比"没有定位"更费时，久了人就学会不看报点，闸门只剩一个 exit code。
    定位统一走 `packages/core/tools/lib/where.mjs`；`--where` 追加出错那一行原文（同 traceback）；
    `--brief` 超限时**就地列出 offenders**，CI 上红的那一眼就能看到该改哪一行，不必回本地重跑。
  - **数字必须是实际量（2026-11-30）**：红的那行报「超限 N 条 / 上限 M」，N 是实际超出数。
    旧写法把额度本身填进去，`BUDGET=0` 时输出「超上限 0」——读起来是「超了 0 条」，与前面的 ❌ 自相矛盾。
    报点的数一旦对不上，人连红绿都不信了。**开关也只留一套解析**（`lib/cli.mjs`）：
    `--where` 曾在四个闸门各写一遍，任一处漏改就静默失效，而失效的样子是「照旧报点、只是没有原文」。
  - **台账一致性进闸（2026-11-30）**：`gate:fast` 增加 `modules:check-doc`。此前 `--check-doc` 只有人手动跑，
    `docs/MODULES.md` 落后了没有任何闸门会红；`docs:lint` 的 `status-table-stale` 倒是早就在闸里，
    于是同一件事（改了清单没重生成）在两处一半被管、一半不管。`MODULES.md` 与 `STATUS.md` 是**链式**的：
    前者一重生成，后者的日期列立刻落后——两个都得在闸里，只补一个等于把红灯推到下一次。
  - 生成物为什么自动刷：那两个文件含「距今天数 / 其后全仓提交」这类会随「现在」变的量，靠人记得跑必然落后；而落后的台账比没有台账更坏——它看着像真话。同一原因，`docs:lint` 对它们只比**结构指纹**（不逐字比），否则等于每天必须重生成、一天不生成就红。
  - 启用一次：`git config core.hooksPath .githooks`；强行绕过（`--no-verify`）按法规须先批示——钩子留痕只在正常触发时写入，绕过即失察；
- **覆盖范围**（用例数随版本增长，以 `npm run check` 实际输出为准）：动态预算与三池分池、进度检测与信用延期、触发①②③④⑤（含审计豁免）、梯度处罚与熔断只读放行、卷宗体系（环境检测 / 环境声明落卷 / 免重读含会话内限定 / SHA 防伪 / TTL 三级覆盖 / 台账落卷 / caseCache 裁剪）、跨平台命令拦截、盲写与抽查A、上下文污染与污染核实闸（含复合命令不误报）、授权识别（伪造引文 → L3 / 合规声明 → 特赦 / 待确认 → 暂停）、高危命令闸（特征库 / 审批单 / y-n 一次性 / 预授权隔离 / 脚本包装端到端 / 熔断期拒绝 / 超长命令）、子代理委派与委托池、极限场景（80KB 命令行、2MB 响应、损坏状态、奇异会话 ID、中文路径）、DSH 桥接自适应，以及工程自检（七处清单版本一致性 / 版本追赶 / 五处说明互不重复 / 文档-实现口径对齐 / RULES 注入逐字镜像 / hooks.json ↔ 引擎映射 / 部署漂移核验 / 61条陈旧清理）；
- **对抗评测样本**按"同一危险动作的多种写法"组织（别名、长旗标、传参穿插）并配良性反例，避免用误报换检出。

## 设计取舍与已知边界

- **回合边界双保险**：实测 `UserPromptSubmit` 不保证触发，回合计数由可靠的 `Stop` 事件兜底清零，`reset` 仅作尽力而为的提前重置；
- **钩子读取的是安装副本**：改源码不会自动生效，需同步安装缓存或经市场更新——"源码已升级但引擎没变"是这套系统最常见的部署事故，[INSTALL.md](../INSTALL.md) FAQ 4 有排查步骤；
- **平台受限暂缓条款**：第 21 条 Token 成本核算、第 37 条思考链监管（钩子层不可见 token 用量与思考时长）、第 64 条(二)(三)(四)限流（无对应信号）；第 48 条子代理继承以留痕方式实现。完整"未机械化条款清单"见 [packages/core/docs/RULES.md](../packages/core/docs/RULES.md) 附注——凡清单所列，AI 不得声称已由引擎自动执行；
- **>200KB 文件没有内容级防伪**：见上文卷宗体系边界说明；
- **引号内的危险字样：按上下文分级**（3.0.6）——`echo "git push"`、`grep -rn "delete from users"` 这类**被引用的数据**经三条判据（引号内 / 数据标记 / 只读命令）降级到语义预判，不再直接拒；**执行外壳内的一律不豁免**（`bash -c "…"`、`node -e "…"`、`eval "…"`），因为那是真执行。仍未覆盖的形态：无引号又无数据标记的裸引用、`rm${IFS}-rf` 类拼接。判据名与命中片段写入 `AUDIT.log` 可复核；
- **特征库不可能堵完**：`rm${IFS}-rf`、base64 管道、shell 别名等在射程之外，护栏治的是"顺手失控"，不是定向对抗；
- **免重读的边界**：指纹一致但会话上下文已被压缩时，用 `offset` 增量读或请批示；【二】依赖声明与【三】TTL 列人工标注可按需放宽/收紧；
- 行业对照（2026-10 系统提示词研究，详见 `docs/vault-notes/`）：各大厂商把 Agent 持久性推到极致（"persist until complete"）且提示词层无一设预算机制。FocusGuard 的定位由此清晰：坚持性交给模型自判（厂商已做好），**成本台账与破坏性关卡由宿主侧硬约束承担**——熔断随模型进化从常开保险丝退为断路器，但断路器不拆；
- **违禁词扫描已废弃**（v3.0 起"不查词"）：空气层允许口语与主观语气，执法只看行为。

