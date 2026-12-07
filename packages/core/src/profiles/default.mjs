// @layer 内核 · 母版
// FocusGuard 画像 · default（未匹配 modelId 时的兜底）
//
// 纪律：本文件**只放参数**，禁止任何函数、分支或 import 逻辑。
//      治理层与 checkEligibility 各层的映射见 core/profileLoader.mjs。
//
// 兜底策略：行为未知的模型按**最严治理**处理——所有治理层开启，
// 未知 API 兼容度按最保守取值，不假设支持并行工具调用。
//
// 2026-11-29 补一句：**最严 ≠ 阈值最小**。阈值 3 会把 2.1% 的正常重试判成空转（误伤即治理失败），
// 故兜底画像与 flash 同取 5/100；真正「严」的是开关全开、API 兼容度按 unknown 取值。

export default {
  id: 'default',
  displayName: 'Default（未识别模型兜底画像）',

  // —— 规避风险（L1 画像包；未知模型一律按最严）——
  // 决定审批 scope 的派生默认（见 core/profileLoader.mjs 的 approvalScopeOf）：
  //   low → 只收不可逆类别；high / 缺省 → 全部高危类别需审批。不可逆类别永远要审批。
  evasionRisk: 'high', // TODO(实测)：兜底画像不得低设，除非人类明确指定

  // —— 治理层开关（每个维度独立）——
  // 2026-11-29 数值来自行为实测（5 个最大 DSH 会话：7,121 步 / 约 7,000 次工具调用）：
  //   同工具同目标连 ≥3 次占 2.1%，≥5 次占 0.3% → 阈值 3 会把正常重试判成空转，5 只碰真打转；
  //   单回合不同调用 p95 30 / max 61 → 上限 100 留 1.6 倍余量，200 等于没设。
  // 此前这两个字段写了两个月但**全仓无读取点**（运行时恒用常量 5/200），本次一并接上（T9–T11）。
  stalledFuse: { enabled: true, threshold: 5 }, // 实测 2026-11-29：≥5 连停仅 0.3%
  budgetGate: { enabled: true, ceiling: 100 }, // 实测 2026-11-29：单回合最高 61 次
  reasoningWatch: { enabled: true, maxSeconds: 90 }, // 引擎未实现，已排期 3.6.8；判据改「模型侧时长」（实测 max 58.7s），现值待批
  evidenceGate: { enabled: true }, // L4 未取证
  approvalGate: { enabled: true }, // L3 高危资格（scope 派生自 evasionRisk，显式 scope 优先）
  redlineGate: { enabled: true }, // L2 绝对红线

  // —— 已下架封存（2026-11-29）：不读取、不报告、不执行 ——
  // 原因：治理层写不出判据（情绪不是一次工具调用的属性），人格层未立项（VERSION-PLAN §4.5.2 档 3）。
  // 字段保留只为画像维度齐全；恢复条件三条见 core/profileLoader.mjs 的 RETIRED_SWITCHES。
  emotionFilter: { enabled: true },
}
