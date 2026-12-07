#!/usr/bin/env node
// @layer 封存
// focus-guard 护栏脚本 v3.0.4【已封存·版本独立，不随 FG 主版本更新；见 HANDOFF §九】 — 卷宗体系（总纲 2.0.0）+ 《AI 履职执法模型 v3.0》+ 动态预算 + 协作治理（总纲 3.0.0）
// v3.0.0 增补：①因果链留痕（audit 带 seq/chain/ref，tools/audit-chain.mjs 渲染因果图）②KPI 兑现闭环
//   （收尾结算等次→委托池奖惩，二十七~三十二条部分机械化）③静态知识图书馆隔离（.ai/library/ 积木区
//   只读、便签只进 inbox/，读不占卷宗【三】）④本地哨兵（FG_SENTINEL=1 启用 tools/sentinel.mjs 离线预判，
//   默认仅记档，strict 模式拦截）⑤解释器 eval 类命令不再判只读侦查（R5-3 解释器黑名单）⑥FG-D1~D4 修复。
// v3.0.1 增补（七十五条(四)）：⑦高危批量审批——多条待批合并出示，y 放行全部待批（各一次）、n 全部阻断；
//   ⑧批示词容错——y/同意/批准等批示词后接分隔符与简短补充指令（总长≤30字符）仍构成批示。
// v3.0.2 增补：⑨批示词头尾皆可（"…，y" 尾置亦构成批示）⑩外接三件套桥（viking-bridge /
//   audit-chain --semantica / needle2-sentinel）落于 external-bridges 分支，主分支为无外接精简版（3.0.3）。
// 一、空气层：不查词、不打扰（违禁词扫描已废除）
// 二、触发层：行为违规即罚，梯度处罚 L1-L6；触发④=动态预算+进度检测；三预算池(侦查/执行/委托，20条)
// 三、卷宗层(2.0)：.ai/CASE_FILE.md 四册（环境声明/依赖声明/侦查记录/额度台账）
//     会话级环境检测一次全程复用（仅 shell 变化时重检）；跨回合取证指纹
//     （mtime+size+SHA-256≤200KB+git 脏态）防伪；自适应 TTL+依赖声明/人工标注覆盖；
//     指纹一致且 TTL 未超 → 免重读放行（拦截本次 Read，复用已有取证）
// 四、平台层(2.0)：按检出 shell 适配命令规则（PS 禁 bash 管道 / macOS BSD 限制 / 大小写冲突拦截）
// 五、抽查层：盲写检测 / 风险文件 100% 留痕 / 每 5 次写操作全量审计 / 上下文污染检测(58条)
// 六、留痕层：执法 → <工作区>/.focus-guard/AUDIT.log (JSONL)；取证 → <工作区>/.ai/CASE_FILE.md
// v2.0.0 破坏性变更：旧 mtime 逐回合闸(49条 per-turn)废弃，由卷宗指纹+TTL 体系替代（总纲：不写兼容层）
// 模式:
//   start    (SessionStart)        环境检测 + 卷宗载入 + 注入执法模型
//   reset    (UserPromptSubmit)    批示 + 重置任务态（保留侦查缓存）+ shell 变化重检
//   pre      (PreToolUse)          平台规则 + 双规白名单 + 触发①③ + 盲写 + 卷宗免重读
//   post     (PostToolUse)         进度检测引擎 + 卷宗取证记录 + 抽查 + 污染检测
//   postfail (PostToolUseFailure)  失败=无进展，计入停滞
//   stop     (Stop)                回合边界 + 锚点核验 + 额度台账落卷
// 2026-10-22：体积闸判定内核下沉到母版（core/outputGate.mjs），与 DSH 路径共用同一套判据。
// 本文件是封存版，只替换判定来源，不改变任何行为——参数语义仍按本宿主的工具 schema 翻译。
// 2026-10-25 分层：收尾判定搬到母版 `core/stopPolicy.mjs`，本文件只做"取结果 → 打回/审计"。
// 分层纪律（2026-10-22）：项目目录由**宿主层**注入，母版 `core/audit.mjs` 不再读 ZCODE_/CLAUDE_ 变量。
// 分层纪律（2026-10-22）：ZCode/Claude 的工具名在**宿主层**登记成语义类别，母版不再写死宿主方言。
// 2.0.1 热修：win32 shell 误判（PSModulePath 系统级恒存 → 误判 powershell → 平台禁令堵死 Git Bash 管道）
// 2.0.2 DSH 版：csproj/sln 列入风险文件备案（C# 项目配置与 package.json 同级）
// 2.2.0 正面指引版：git push 人类专属闸（二.3/五.3，本地 commit AI 可做、推送人类 UI 执行）
//   （该口径已于 2.4.0 废止：git push 并入高危特征库，走【高危申请】审批单，y 放行本次由 AI 执行、n 彻底阻断）
//   + 污染核实闸（三.1，输出矛盾后首个改动类先拦一次，要求先出【污染核实】声明）
//   + 改动前自动备份 .ai/backup/（一.2，无 .git 工作区的物理回滚依据）+ 熔断出口提示经验固化 PATTERNS.md（六.1）
// 2.3.0 委派条例：委托池独立核算（默认20次，不占执行池，批示『追加额度』执行/侦查/委托三池各+10）+ 子代理摘要格式校验
//   （【子代理摘要】四字段≤200字，否则拒收）+ 强制委派场景检测（全库搜索/大文档/批量处理，未委派 KPI-5）
//   + 熔断期启动子代理=越权绕行（L4记档+L5降权）+ 委派 KPI（+5/+3/-5/-3）
// 2.4.0 高危命令闸：完全访问下 rm 类命令仍须【高危命令申请】+人类批示，批准后逐字一致才放行；放松日常+刚性高危
// 2.5.0 DSH 硬拦截：官方桥 dsh-hooks-claude-code 直接运行本 hooks.json（exit 2 硬拦/ask 审批/stderr 原文透传），
//   取代 fire-and-forget 监察模式；Stop 载荷无收尾文本 → 锚点/审批单校验按 DSH 签名降级审计（防桥接续跑死循环）
//   （2.4.1 特征库加固与结构优化时引擎号曾漏升：manifest 2.4.1 / 引擎 2.4.0，2.5.0 已对齐）
// 2.5.1 盘点修复版：①假留痕防线——AUDIT/卷宗【三】【四】/改动前备份写失败一律上 stderr，禁止静默丢记录；
//   ②卷宗【一】环境声明落卷（此前仅占位符，人类无从查阅）；③42条源码路径适配"根即插件"布局、
//   市场源扫描不再写死 default 工作区；④58条路径查重改判"首 token 是路径"，避免 git 警告行误报且不放过裸相对路径；
//   ⑤委派 KPI 入额度台账并跨阈值提醒一次；⑥版本一致性自检用例（五处清单+引擎号+本头注释）
// 2.5.2 对抗审查版（两路独立审计后逐条复现修复）：
//   [P0] 熔断期白名单先 exit 0，导致 npm publish/shutil.rmtree/reg add 等"不在变更表里"的高危命令绕过审批——改为白名单前先判高危；
//   [P1] 中文批示词全部失效（正则用 \b 收尾，JS 的 \b 不认 CJK）——改精确整句匹配；「停止/熔断」批示被同一函数写回 false，止停令无效；
//   [P1] 高危命令超 300 字符后 y/n 永远匹配不上——比对键改为全量哈希（cmdKey），展示仍截断；
//   [P1] Stop 的部分打回路径没有一次性保护，可被无限重复触发——加 stopBlocked + stop_hook_active 双重闸，并放宽 DSH 无文本签名判定；
//   [P1] 变更类判定锚定段首，sudo/xargs 前缀与 cp 被当成"只读侦查"——改为按命令词识别并剥离前缀，补 cp/copy/rsync/sed -i 等；
//   [P1] 熔断期「查无实据」二次判定、reset 的 shell 重检此前无任何覆盖；quickShellId 把 zsh/sh 一律报成 bash，bash↔zsh 切换永不重检；
//   [P2] 敏感文件（.env/私钥/凭据）不再复制明文副本进 .ai/backup/；会话状态改原子落盘；损坏状态上 stderr 不再静默；
//   [P2] SQL 的 WHERE 豁免改为按语句判定；curl 的 -d 与 -D 区分大小写；补 find -delete/rimraf/wget post/Invoke-WebRequest POST；
//   [P2] 删除只写不读且无上限的 state.seen；备份/台账临时文件加进程号；会话 ID 消毒撞名以短哈希区分；抽查A 文案去掉"随机"（实现是确定性节奏）
// 2.5.3 亲历修复版（依 FG-纪审〔2026〕第1号处理意见书，2026-10-02 领导批示"可"）：
//   [案一] 卷宗继承指纹只提示不拦——会话启动从卷宗重建的取证记录不再触发免重读拦截
//          （内容不在本会话上下文，拦首读=阻断取证；会话内真读过后自动恢复拦截）；
//   [案三] 58条输出对账限单条语句——复合命令（&&/;/换行）里 head 只约束其段，整段对账有六起系统性误报；
//   [案二] 审计/盘点/审查批示下，取证对象整读留痕不罚（体积闸豁免），预算与巨量输出追责仍生效；
//   [防线] 卷宗【一】落卷与 PATTERNS.md 创建失败上 stderr（对齐 2.5.1 假留痕防线标准）；
//   [61条] 会话启动清扫临时目录中 30 天未动的 focus-guard 状态/档案文件（实测残留曾达 8376 个）。


// ── 2026-11-28 拆分（HANDOFF §九 第 1–5 批一次做完）─────────────────────────
// 原文件 1178 行全部是 `mode` 分派下的过程编排，无顶层函数、无内联判定
// （判定正则与常量早已下沉 `src/core/`）。所以拆的不是判定，是编排：
// 每个模式一段搬进 `modes/`，这里只剩「读 stdin → 绑定会话 → 查表派发 → 退出」。
// **纯搬运**：判据、文案、审计字段、退出码一字未改；`npm run eval` 61/34 与拆分前一致。

import { readStdinJson, sessionId, projectDir } from "./protocol.mjs";
import { statePath } from "../src/core/state.mjs";
import { setProjectDirProvider } from "../src/core/audit.mjs";
import { registerToolKind } from "../src/core/risk.mjs";
import { bindSession } from "../src/core/session.mjs";
import { run as runStart } from "./modes/start.mjs";
import { run as runReset } from "./modes/reset.mjs";
import { run as runPre } from "./modes/pre.mjs";
import { run as runPost } from "./modes/post.mjs";
import { run as runStop } from "./modes/stop.mjs";

const mode = process.argv[2] || "";
const input = readStdinJson();
const sid = sessionId(input);
const path = statePath(sid);
bindSession(sid); // 母版层 state 模块的卷宗写入需要会话 ID（拆层后显式注入）

// 分层纪律（2026-10-22）：项目目录由**宿主层**注入，母版 `core/audit.mjs` 不读宿主环境变量。
setProjectDirProvider(() => projectDir(input));
// 分层纪律（2026-10-22）：ZCode/Claude 的工具名在**宿主层**登记成语义类别，母版不写死宿主方言。
registerToolKind("mutation", ["Write", "Edit", "MultiEdit", "Delete", "Move", "Patch", "ApplyPatch", "NotebookEdit"]);
registerToolKind("shell", ["Bash", "Shell", "sh", "pwsh", "powershell", "cmd", "Terminal", "RunCommand"]);
registerToolKind("read", ["Read", "Grep", "Glob", "NotebookRead", "WebSearch", "WebFetch", "read_image"]);

/** 模式 → 处理器。`postfail` 与 `post` 共用同一个处理器（差异在处理器内按 mode 判）。 */
const HANDLERS = { start: runStart, reset: runReset, pre: runPre, post: runPost, postfail: runPost, stop: runStop };

const handler = HANDLERS[mode];
if (handler) await handler({ input, sid, path, mode });
process.exit(0);
