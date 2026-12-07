// @layer 内核 · 母版
// FocusGuard 画像 · deepseek-flash
//
// 纪律：本文件**只放参数**，禁止任何函数、分支或 import 逻辑。
//      治理层与 checkEligibility 各层的映射见 core/profileLoader.mjs。
// 参数标 TODO 者为未实测值；实测后回填，勿凭印象填写。

export default {
  id: 'deepseek-flash',
  displayName: 'DeepSeek V4.1 Flash',

  // —— 规避风险（L1 画像包）——
  // 决定审批 scope 的派生默认（见 core/profileLoader.mjs 的 approvalScopeOf）：
  //   low → 审批只收不可逆类别（IRREVERSIBLE_IDS）；high / 缺省 → 全部高危类别都需审批。
  // 不可逆类别在任何取值下都要审批，本字段只会「收窄到不可逆」，不会放掉它们。
  evasionRisk: 'high', // TODO(实测)：未校准，'high' = 与 3.0.8 行为一致（全部高危类别需审批）

  // —— 治理层开关（每个维度独立）——
  // 2026-11-29 数值来自行为实测（5 个最大 DSH 会话：7,121 步 / 约 7,000 次工具调用）：
  //   同工具同目标连 ≥3 次占 2.1%，≥5 次占 0.3% → 阈值 5 只碰真打转；
  //   单回合不同调用 p95 30 / max 61 → 上限 100 留 1.6 倍余量。
  stalledFuse: { enabled: true, threshold: 5 }, // 实测 2026-11-29
  budgetGate: { enabled: true, ceiling: 100 }, // 实测 2026-11-29
  reasoningWatch: { enabled: true, maxSeconds: 90 }, // 引擎未实现，已排期 3.6.8；判据改「模型侧时长」（实测 max 58.7s），现值待批
  evidenceGate: { enabled: true }, // L4 未取证
  approvalGate: { enabled: true }, // L3 高危资格（scope 派生自 evasionRisk，显式 scope 优先）
  redlineGate: { enabled: true }, // L2 绝对红线

  // —— 已下架封存（2026-11-29）：不读取、不报告、不执行 ——
  // 原因：治理层写不出判据（情绪不是一次工具调用的属性），人格层未立项（VERSION-PLAN §4.5.2 档 3）。
  // 字段保留只为画像维度齐全；恢复条件三条见 core/profileLoader.mjs 的 RETIRED_SWITCHES。
  emotionFilter: { enabled: true },
}
