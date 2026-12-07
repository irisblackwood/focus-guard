// @layer 内核 · 母版
// FocusGuard 母版层 · 审计 action 词汇表（v3.5.4；2026-11-29）
//
// 为什么需要这张表：AUDIT.log 是 FG 唯一的对外事实层——面板读它、KPI 算它、复盘靠它，
// 而它的 action 一直是**自由字符串**。2026-11-29 实测：`audit()` / `penalize()` 的字面量 83 种，
// 真实日志里只出现 36 种，没人能回答「到底有哪些」「新写的名字登记过没有」。
// 做面板时更是没有地方写「哪些不该进图表」——白名单只能靠 grep 日志反推。
//
// 三个写入口共用这一张表，它们此前各写各的：
//   ① `src/core/audit.mjs` 的 `audit(sid, trigger, opts)`
//   ② `src/core/audit-writer.mjs` 的 `buildAuditRow(session, action, opts)`（DSH 侧与 auditEligibility 走它）
//   ③ `.githooks/pre-push` 手搓 printf（唯一一个连 row 构造器都不走的，因此缺 seq/chain/ref）
// 表只统一「叫什么」，不统一「怎么写」——写入口的收敛是另一件事，不混进这一批。
//
// ── 组的意义 ──────────────────────────────────────────────────────────
// 组名回答的是「这条记录属于面板的哪一栏」，不是「技术分类」：
//   heartbeat  节律：每回合/每会话固定写。**是日志体积的主要来源，不进任何图表**
//   verdict    判定：拦了、放了、为什么。面板「拦截账」那一栏
//   ledger     账目：预算、池、KPI、特赦。面板「余额与账」那一栏
//   approval   授权：申请、批准、过期、申诉。面板「待办」那一栏
//   lifecycle  生命周期：会话起止、子代理、副本清理、环境重检
//   probe      自检：随机抽查、随机熔断演练
//   ci         仓库外写入（pre-push 钩子）；不属运行时
//
// ── level 的归属（此前靠约定，现在写死）──────────────────────────────
// `level` 在实测里承载了**两个**语义，此前没有任何地方记载，所以每次看日志都得重新推断：
//   · 违规累计级（penalize 写）：达到 2 取证、3 熔断、5 降权；
//   · 判定层级（DSH 侧 eligibility-gate 写）：命中第几层闸。
// 两者值域都是 1–6、字段同名。哪些 action 会带 level，见下方 `LEVELED_ACTIONS`。

/** @type {Readonly<Record<string, GroupName>>} */
export const AUDIT_ACTIONS = Object.freeze({
  // ── heartbeat：节律，不进图表 ──
  "reset-fired": "heartbeat", // 每回合开轮
  "residue-check": "heartbeat", // 每回合残留自检
  "rules-registered": "heartbeat", // 会话启动注入法典
  "handover-inspect": "heartbeat", // 会话启动巡视交接单
  "stop-fired": "heartbeat", // 回合收尾
  "dsh-stop-observe": "heartbeat", // 收尾观测（DSH 侧）
  "env-redetect": "heartbeat", // 环境指纹变化后重检

  // ── verdict：判定与拦截 ──
  deny: "verdict",
  "deny-L2-forced": "verdict",
  "deny-L5-probation": "verdict",
  "deny-shuanggui": "verdict",
  "deny-shuanggui-highrisk": "verdict",
  "platform-deny": "verdict",
  "sentinel-deny": "verdict",
  "sentinel-flag": "verdict",
  "library-write-deny": "verdict",
  "pollution-gate": "verdict",
  "ctx-pollution": "verdict",
  "L2-cleared": "verdict", // 取证完成，解除 L2
  "audit-read-allow": "verdict", // 读体积超限但已取证
  "risk-audit": "verdict",
  "scold-dump": "verdict",
  "turn-cut-short": "verdict",
  "stall-fuse": "verdict",
  "stall-warning": "verdict",
  "reject-no-account": "verdict",
  "reject-no-downgrade": "verdict",
  "reject-no-form": "verdict",
  "violation-bash-gate": "verdict",
  "violation-blind-write": "verdict",
  "violation-grep-gate": "verdict",
  "violation-no-anchor": "verdict",
  "violation-no-investigation": "verdict",
  "violation-read-gate": "verdict",
  "violation-subagent-usurp": "verdict",
  "violation-usurp-pardon": "verdict",
  "violation-wrap-bypass": "verdict",
  "high-risk-approved": "verdict",
  "high-risk-executed": "verdict",
  "high-risk-rejected": "verdict",
  "high-risk-request": "verdict",
  "redline-exempt": "verdict", // 红线命中但属豁免类（判据名与片段另记）
  "stage-skipped": "verdict", // 段没判就过了（trigger=段名，reason=为什么），与「判过但没命中」区分
  "risk-observed": "verdict", // 判为高危但按观察模式**放行**（KERNEL-DEFECTS C7）；不是 deny、也不是安全

  // ── ledger：账与预算 ──
  "kpi-delegated": "ledger",
  "kpi-low": "ledger",
  "kpi-not-delegated": "ledger",
  "kpi-settle": "ledger",
  "kpi-summary-good": "ledger",
  "budget-extend": "ledger",
  "inv-pool-exceeded": "ledger",
  "delegate-exhausted": "ledger",
  "delegate-summary-pollution": "ledger",
  "delegate-used": "ledger",
  "credit-request": "ledger",
  "goal-preauth": "ledger",
  "mercy-granted": "ledger",
  "pardon-interpreted": "ledger",
  "pardon-pending": "ledger",
  "casefile-hit": "ledger",
  "casefile-inherit": "ledger",
  "fuse-waste": "ledger", // 熔断浪费的步数结算

  // ── approval：授权链 ──
  "appeal-denied": "approval",
  "appeal-filed": "approval",
  "appeal-granted": "approval",
  "approval-asked": "approval",
  "approval-consumed": "approval",
  "approval-expired": "approval",
  "approval-requested": "approval",
  "approval-session-mismatch": "approval",
  "grants-swept": "approval",
  "ptc-auto-grant": "approval",
  "ptc-irreversible-blocked": "approval",
  "needApproval": "approval", // 需人工批准（与 deny 并列的另一种结局）
  "shuanggui-declared": "approval", // 双规声明（高危申请已出示）

  // ── lifecycle：会话与维护 ──
  "subagent-spawn": "lifecycle",
  "stale-cleaned": "lifecycle",
  "stale-clean-failed": "lifecycle",
  "note-fail": "lifecycle",
  "backup-skip-link": "lifecycle",
  "backup-skip-secret": "lifecycle",
  "backup-skip-unlisted": "lifecycle",
  "deploy-mismatch": "lifecycle",
  "version-check": "lifecycle",
  "prompt-prefix-shift": "lifecycle", // FG 段前缀变了（前缀稳定性）
  "prompt-prefix-host": "lifecycle", // 宿主段漂移，每会话最多一次；与上面一条分开是刻意的

  // ── probe：自检与演练 ──
  "random-audit": "probe",
  "random-fuse": "probe",

  // ── ci：仓库外写入 ──
  "ci-pre-push": "ci",
  // 客户版打包（2026-12-05）：记的是「哪一次交付、指纹是多少」。
  // 与 ci-pre-push 同组——都是「本地闸门/交付动作」，不是模型行为。
  "client-pack": "ci",
});

/** 组名全集。加组必须同时想清楚「面板哪一栏」，所以这里是白名单而不是自由字符串。 */
export const AUDIT_GROUPS = Object.freeze([
  "heartbeat",
  "verdict",
  "ledger",
  "approval",
  "lifecycle",
  "probe",
  "ci",
]);

/**
 * 不进图表的 action。
 *
 * 判据不是「重不重要」，是**它有没有分母**：`reset-fired` 每回合一行、36 个会话 853 行，
 * 画成柱状图就是全场最高的一根，而那根柱子只说明「跑了 853 个回合」。
 * 这类记录的正确去处是折线图的横轴密度，不是分类统计。
 *
 * 实测依据（2026-11-29，2118 行）：`reset-fired` 853 + `residue-check` 776 = **77%**。
 * 只有这两条占到这个量级，其余各 action 均不足 100 行，都有可比性。
 */
export const HEARTBEAT_ACTIONS = Object.freeze(
  Object.keys(AUDIT_ACTIONS).filter((a) => AUDIT_ACTIONS[a] === "heartbeat"),
);

/**
 * 允许携带 `level` 的 action。
 *
 * 这里原本想按前缀判（`violation-` / `deny-L`），实测不成立：`deny` 的 level 取值是 **2 或 3**，
 * 不是违规累计级，而是**判定层级**。也就是说同一个 `level` 字段承载了两个语义：
 *
 *   ① 违规累计级 1–6：由 `risk.mjs::penalize()` 写，达到 2 取证、3 熔断、5 降权。
 *      对应 `violation-*` 与 `deny-L*-*`。
 *   ② 判定层级 1–6：由 DSH 侧 `eligibility-gate` 写，表示命中第几层闸。
 *      对应 `deny` / `deny-shuanggui` / `shuanggui-declared` / `reject-no-downgrade`。
 *
 * 两者值域相同、字段同名，只能靠 action 区分。要彻底解决得拆成两个字段，那会改审计协议，
 * 属另一批事；这一批只把「哪些 action 会带 level」写成明表，新增就红。
 */
export const LEVELED_ACTIONS = Object.freeze([
  // ① 违规累计级
  "violation-bash-gate",
  "violation-blind-write",
  "violation-grep-gate",
  "violation-no-anchor",
  "violation-no-investigation",
  "violation-read-gate",
  "violation-subagent-usurp",
  "violation-usurp-pardon",
  "violation-wrap-bypass",
  "deny-L2-forced",
  "deny-L5-probation",
  // ② 判定层级
  "deny",
  "deny-shuanggui",
  "shuanggui-declared",
  "reject-no-downgrade",
  "risk-observed", // 观察模式放行也带 level=2（判在第 2 层），否则与"没判"同形
]);

/**
 * 已退役的 action 名。
 *
 * 表只收**现行**的名字。这份名单的存在是为了解释历史日志——`AUDIT.log` 里还有这些名字写的
 * 旧行，测试不该因此变红（日志是只追加的证据，不能因为代码改名就去改历史）。
 * 新增退役名时必须写明「被谁取代」，否则下次看到会以为是漏登记。
 */
export const RETIRED_ACTIONS = Object.freeze({
  "start-fired": "由 rules-registered 承接（会话启动不单独记一行）",
  "subagent-start": "由 subagent-spawn 取代",
  "compaction-watch-ready": "压缩观测已并入 stop 阶段，不再单独记",
});

/** @returns {boolean} 名字是否登记过（含已退役） */
export function isKnownAction(name) {
  return Object.hasOwn(AUDIT_ACTIONS, name) || Object.hasOwn(RETIRED_ACTIONS, name);
}

/** 是否该进图表。未登记的名字一律**不进**——宁可漏画，不可把噪音画进去。 */
export function isChartable(name) {
  return Object.hasOwn(AUDIT_ACTIONS, name) && AUDIT_ACTIONS[name] !== "heartbeat";
}
