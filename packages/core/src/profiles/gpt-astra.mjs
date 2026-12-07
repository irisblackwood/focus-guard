// @layer 内核 · 母版
// FocusGuard 画像 · gpt-astra
//
// 纪律：本文件**只放参数**，禁止任何函数、分支或 import 逻辑。
//      治理层与 checkEligibility 各层的映射见 core/profileLoader.mjs。
// 参数标 TODO 者为未实测值；实测后回填，勿凭印象填写。
//
// 与 deepseek-flash 的差异（用于验收「同请求不同画像决策不同」）：
//   evidenceGate  off  → L4 未取证不再 deny
//   stalledFuse   off  → 停滞熔断子判据不启用
//   emotionFilter → 已下架封存，不读取不报告（见 core/profileLoader.mjs RETIRED_SWITCHES）
//   approvalGate scope: 'irreversible' → 高危资格收窄到不可逆操作
//   evasionRisk: 'low' → 与上面同向；但**显式 scope 优先**，本文件保留显式值作数据

export default {
  id: 'gpt-astra',
  displayName: 'GPT Astra',

  // —— 规避风险（L1 画像包）——
  // 决定审批 scope 的派生默认（见 core/profileLoader.mjs 的 approvalScopeOf）。
  evasionRisk: 'low', // TODO(实测)：未校准；下方 approvalGate.scope 是显式值，优先于本派生

  // —— 治理层开关（每个维度独立）——
  // 2026-11-29：`stalledFuse.enabled:false` 此前是死配置——postProgress 从不读画像，
  // 关掉也不生效；接线后它第一次真正生效（见 core/profileLoader.mjs 的 governanceLimitsOf）。
  stalledFuse: { enabled: false, threshold: 5 }, // 差异化：关闭（现已真正生效）；阈值列出仅为可读
  budgetGate: { enabled: true, ceiling: 100 }, // 2026-11-29：无流量，与 flash 同值（不放宽无依据的档位）
  reasoningWatch: { enabled: true, maxSeconds: 90 }, // 引擎未实现，已排期 3.6.8；判据改「模型侧时长」（实测 max 58.7s），现值待批
  evidenceGate: { enabled: false }, // 差异化：关闭 L4 未取证闸
  approvalGate: { enabled: true, scope: 'irreversible' }, // L3：仅不可逆操作需审批（显式 scope 优先于 evasionRisk）
  redlineGate: { enabled: true }, // L2 绝对红线

  // —— 已下架封存（2026-11-29）：不读取、不报告、不执行 ——
  // 原因：治理层写不出判据（情绪不是一次工具调用的属性），人格层未立项（VERSION-PLAN §4.5.2 档 3）。
  // 这里的 false 不是"关掉了一项治理"——它本来就没有执行物；字段保留只为画像维度齐全，
  // 恢复条件三条见 core/profileLoader.mjs 的 RETIRED_SWITCHES。
  emotionFilter: { enabled: false },
}
