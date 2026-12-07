// @layer 内核 · 母版
// FocusGuard 画像 · deepseek-pro
//
// 纪律：本文件**只放参数**，禁止任何函数、分支或 import 逻辑。
//      治理层与 checkEligibility 各层的映射见 core/profileLoader.mjs。
// 参数标 TODO 者为未实测值；实测后回填，勿凭印象填写。

export default {
  id: 'deepseek-pro',
  displayName: 'DeepSeek V4.1 Pro',

  // —— 规避风险（L1 画像包）——
  // 决定审批 scope 的派生默认（见 core/profileLoader.mjs 的 approvalScopeOf）：
  //   low → 只收不可逆类别；high / 缺省 → 全部高危类别需审批。不可逆类别永远要审批。
  evasionRisk: 'high', // TODO(实测)：未校准，'high' = 与 3.0.8 行为一致

  // —— 治理层开关（每个维度独立）——
  // 相对 flash：推理更强、可容忍更长停滞与更高预算，其余治理层不放松。
  // 2026-11-29：pro 在本机无真实流量（会话记录里 model 全为 deepseek-flash），以下为按 flash
  // 实测基线外推的保守值，标注「待实测」；一旦出现 pro 流量，用同一套行为统计回填。
  stalledFuse: { enabled: true, threshold: 6 }, // 待实测：flash 5 + 1
  budgetGate: { enabled: true, ceiling: 150 }, // 待实测：flash 100 ×1.5
  reasoningWatch: { enabled: true, maxSeconds: 180 }, // 引擎未实现，已排期 3.6.8；判据改「模型侧时长」，现值待批（无 pro 流量）
  evidenceGate: { enabled: true }, // L4 未取证
  approvalGate: { enabled: true }, // L3 高危资格（scope 派生自 evasionRisk，显式 scope 优先）
  redlineGate: { enabled: true }, // L2 绝对红线

  // —— 已下架封存（2026-11-29）：不读取、不报告、不执行 ——
  // 原因：治理层写不出判据（情绪不是一次工具调用的属性），人格层未立项（VERSION-PLAN §4.5.2 档 3）。
  // 字段保留只为画像维度齐全；恢复条件三条见 core/profileLoader.mjs 的 RETIRED_SWITCHES。
  emotionFilter: { enabled: true },
}
