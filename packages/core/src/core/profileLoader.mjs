// @layer 内核 · 母版
// FocusGuard 母版层 · 画像加载器（3.0.5）
//
// 职责：① modelId → 画像对象；② 层 → 子开关映射；③ 开关判定；④ 未实现开关登记；
//      ⑤ 审批 scope 解析（显式 `approvalGate.scope` 优先，否则由 L1 的 `evasionRisk` 派生）。
// 纪律：**只做数据查表**，禁止按 modelId 做全等判断的硬编码分支；
//      匹配不到一律回落 default 画像（最严治理）。
// 层→开关的拆分依据：领导 2026-10-09 批复——L1 拆成 stalledFuse 与 budgetGate 两个子判据；
//      reasoningWatch / emotionFilter 只登记、不绑定执行（trace 报 skipped 并注明原因）。

import defaultProfile from '../profiles/default.mjs'
import deepseekFlash from '../profiles/deepseek-flash.mjs'
import deepseekPro from '../profiles/deepseek-pro.mjs'
import glm from '../profiles/glm.mjs'
import gptAstra from '../profiles/gpt-astra.mjs'

/** 画像注册表：画像 id → 画像对象。新增画像 = 加 profiles/ 文件 + 在此登记一行。 */
export const PROFILES = {
  'deepseek-flash': deepseekFlash,
  'deepseek-pro': deepseekPro,
  'glm': glm,
  'gpt-astra': gptAstra,
  'default': defaultProfile,
}

/**
 * 显式别名表：真实模型名 → 画像 id。这是**数据**，不是分支。
 * 已知真实 modelId 时在此登记一行即可，无需改任何逻辑。
 */
const PROFILE_ALIASES = {
  // 本表通常是空的：DSH 载荷里的 model 就是短名（`request/header.config.model = deepseek-flash`），
  // 精确匹配直接命中，不需要别名。
  // **别按界面显示名加**——「DeepSeek V4.1 Flash」是给人看的，不是宿主传的值；
  // 2026-11-29 从 `~/.dsh/sessions/<工作区>/session-*/session.v4.jsonl.zstd` 逐帧解出核对过：
  // 该会话 2,497 处 message.model、36 处 header.config.model 全是 `deepseek-flash`。
}

/**
 * 层 → 子开关名。与 checkEligibility 的六层对齐；null 表示该层不受画像控制、永不跳过。
 * L0 申请完整性 / L5 语义探针（由调用方是否注入 model 决定）/ L6 授权：均无画像开关。
 */
export const LAYER_SWITCHES = {
  '0': null,
  '1-fuse': 'stalledFuse',
  '1-budget': 'budgetGate',
  '2': 'redlineGate',
  '3': 'approvalGate',
  '4': 'evidenceGate',
  '5': null,
  '6': null,
}

/** 已登记但引擎尚未实现的开关：只进 trace 的 skipped 报告，不参与执行。
 *  只剩 `reasoningWatch`——判据存在、缺执行体，已排期 3.6.8（`VERSION-PLAN §1.11`）。
 *  注意判据已被实测改写：**不是**「单步 >90s」（那个口径下 62 个越线的步全是长命令），
 *  而是「模型侧时长」（本次 pre − 上次 post，跨轮首步不计），实测 max 58.7s、p99 16.8s。
 *  故当前画像的 90 / 120 / 180 接上即空转，新阈值待批，不随排期改值。
 */
const UNIMPLEMENTED_SWITCHES = {
  reasoningWatch: 'no engine implementation, TODO',
}

/**
 * 已下架（2026-11-29）：字段仍在画像里，但**不读取、不报告、不执行**。
 *
 * 为什么下架，而不是继续登记成"未实现"：`emotionFilter` 连判据都写不出来——"情绪"不是一次
 * 工具调用的属性，资格审核链上只有风险 / 证据 / 授权三类信号；它也不属于人格层
 * （`VERSION-PLAN §4.5.2` 档 3 归 `src/persona/`，前置「§六 待裁决 D」尚未定案）。
 * 继续挂在 `UNIMPLEMENTED_SWITCHES` 里，等于每次资格审核都写一条"这个维度没实现"的 skip 行——
 * 报告一个根本不成立的维度，申报本身成了噪音。
 *
 * 恢复条件（缺一不可，照 `decisions` 下架的先例）：
 *   ① 判据存在——能写出「给定一次工具调用 → true/false」，且有可测的误伤率；
 *   ② 归属确定——落 persona 层（4.5 裁决 D 定案）或输出侧，**不回资格审核链**：
 *      人格要连续、闸要恒定，方向相反；
 *   ③ 有读者与留痕——接上消费方，且审计能看出它起过作用（不是只改一个 `enabled`）。
 */
export const RETIRED_SWITCHES = {
  emotionFilter: { since: '2026-11-29', restore: ['判据', '归属', '读者'] },
}

/** modelId 归一化：去空白 + 小写。 */
function normalizeModelId(modelId) {
  return String(modelId ?? '').trim().toLowerCase()
}

/**
 * 画像**不可关闭**的开关：审批层（L3）是最后防线。
 * 若允许画像关掉它，则"decide 跳过 L3 + 闸只认授权表"会把审批端到端绕过
 * （HANDOFF §十 安全项，子代理实测）。加载时强制启用并留痕，不静默接受。
 */
const FORCED_ON_SWITCHES = ['approvalGate']

/** 审批范围合法值（与 checkEligibility 的 L3 判定对齐）。 */
const APPROVAL_SCOPES = ['mutating', 'irreversible']

/** 规避风险合法值。 */
export const EVASION_RISKS = ['high', 'low']

/**
 * 画像的规避风险（`evasionRisk`，L1 画像包的纯参数字段）。
 * 缺失、非字符串、非法值一律按最严 `high`（保守优先，不误放行）。
 * 取值尚未实测（各画像标 TODO(实测)），当前一律 `high` = 与 3.0.8 行为一致。
 */
export function evasionRiskOf(profile) {
  const raw = profile && profile.evasionRisk
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return EVASION_RISKS.includes(value) ? value : 'high'
}

/**
 * 画像的**审批范围**——全仓唯一真源（`checkEligibility.profileScope` 委托到这里）。
 *
 * 解析顺序：① 显式 `approvalGate.scope`（合法即用，数据优先）→ ② 由 `evasionRisk` 派生：
 *   low → `irreversible`（只收不可逆类别）；high / 缺省 / 非法 → `mutating`（全部高危类别）。
 *
 * 安全边界：`IRREVERSIBLE_IDS`（rm-rf / format-volume / drop-database / git-push-force /
 * write-system-path）在**任何** scope 下都需要审批——本函数只能把范围收窄到不可逆，永远放不掉它们。
 * 本函数也不决定审批层是否启用：审批层不可被画像关闭（FORCED_ON_SWITCHES）。
 */
export function approvalScopeOf(profile) {
  const entry = profile && profile.approvalGate
  const explicit = entry && typeof entry === 'object' ? entry.scope : undefined
  if (APPROVAL_SCOPES.includes(explicit)) return explicit
  return evasionRiskOf(profile) === 'low' ? 'irreversible' : 'mutating'
}

/**
 * 落地画像：浅拷贝 + 标注来源 + 强制不可关闭的开关保持启用。
 */
function enforcePolicy(base, source) {
  const profile = { ...base, profileSource: source }
  for (const key of FORCED_ON_SWITCHES) {
    const entry = profile[key]
    if (entry && typeof entry === 'object' && entry.enabled === false) {
      console.warn(
        `[focus-guard] 画像「${profile.id}」试图关闭 ${key} → 已强制启用（审批层不可关，见 HANDOFF §十 安全项）`,
      )
      profile[key] = { ...entry, enabled: true, forcedOn: true }
    }
  }
  return profile
}

/**
 * modelId → 画像对象（浅拷贝 + 标注来源，避免调用方改到画像本体）。
 * 匹配顺序：空值 → 显式别名 → 画像 id 精确 → 画像 id 前缀 → default 兜底。
 */
export function loadProfile(modelId) {
  const id = normalizeModelId(modelId)
  if (!id) return enforcePolicy(defaultProfile, 'default:empty-model-id')

  const alias = PROFILE_ALIASES[id]
  if (alias && PROFILES[alias]) return enforcePolicy(PROFILES[alias], `alias:${id}`)

  if (PROFILES[id]) return enforcePolicy(PROFILES[id], `exact:${id}`)

  const prefixed = Object.keys(PROFILES).find((key) => key !== 'default' && id.startsWith(key))
  if (prefixed) return enforcePolicy(PROFILES[prefixed], `prefix:${prefixed}`)

  return enforcePolicy(defaultProfile, `default:unmatched:${id}`)
}

/**
 * 该层是否启用。无开关（null）、画像缺字段、字段非对象 → 一律 true（保守优先，不误跳过）。
 */
export function layerEnabled(profile, layerKey) {
  const switchName = LAYER_SWITCHES[layerKey]
  if (!switchName) return true
  const entry = profile && profile[switchName]
  if (!entry || typeof entry !== 'object') return true
  return entry.enabled !== false
}

// ============ 治理阈值解析（2026-11-29：把写死的参数接上） ============
//
// 病根：`stalledFuse.threshold` / `budgetGate.ceiling` 自 3.0.8 写进画像，但全仓**没有任何读取点**——
// 运行时恒用 `constants.mjs` 的 STALL_FUSE=5 / BUDGET_CAP=200。于是文档里讨论了几个月
// 「flash 阈值 3、pro 4」，真实流量一次都没读过；改画像里的数字不会引起任何行为变化，
// 也不会有测试变红（这正是它藏了两个月的原因）。
//
// 现由本函数统一解析，常量降为**兜底**（字段缺失/非数字时才用）。三条纪律：
//   ① 夹取：画像写 0 等于每步熔断、写 100000 等于关闸，一律夹回合法区间；
//   ② 不越结构上限：`ceiling` 不得超过 `BUDGET_CAP`（常量仍是外层硬边界）；
//   ③ 来源可查：返回 `source`，调用方必须把它写进审计证据——否则下次仍然看不出值来自哪里。

/** 治理阈值的合法区间。上限不是审美：停滞 10 次已属病理，预算超过 BUDGET_CAP 会架空结构上限。 */
const LIMIT_RANGES = {
  stallThreshold: { min: 2, max: 10 },
  budgetCeiling: { min: 20, max: 200 },
}

/**
 * 取整数并夹取；非数字回落 `fallback`（常量）。
 *
 * ⚠ 只认 number 与**非空**数字字符串。不能写 `Number(raw)` 一把梭：
 * `profile && profile.stalledFuse` 在 profile 为 null 时返回 **null**，而 `Number(null) === 0`，
 * 于是「画像根本没这个字段」被夹成下限 2，兜底就此失效——本函数初版正是这么错的，被测试抓出。
 */
function limitOf(raw, range, fallback, label) {
  const isNum = typeof raw === 'number'
  const isNumericStr = typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))
  if (!isNum && !isNumericStr) return { value: fallback, source: 'const' }
  const n = Number(raw)
  if (!Number.isFinite(n)) return { value: fallback, source: 'const' }
  const v = Math.trunc(n)
  const clamped = Math.min(range.max, Math.max(range.min, v))
  return { value: clamped, source: clamped === v ? 'profile' : `profile:clamped(${label}=${v})` }
}

/**
 * 从画像解析运行时治理阈值。
 *
 * 返回的 `enabled` 走 `layerEnabled`（与 checkEligibility 的 1-fuse / 1-budget 同一判据）：
 * 画像说关就关，不是只关一半。`gpt-astra` 的 `stalledFuse.enabled:false` 由此第一次真正生效。
 *
 * @param {object|null} profile 画像对象（可传 null：一律按兜底 + 全开）
 * @param {{ stallThreshold: number, budgetCeiling: number }} fallback 常量兜底
 * @returns {{ stall: {enabled:boolean,value:number,source:string}, budget: {enabled:boolean,value:number,source:string} }}
 */
export function governanceLimitsOf(profile, fallback) {
  const fb = fallback || {}
  const stall = limitOf(
    profile && profile.stalledFuse && profile.stalledFuse.threshold,
    LIMIT_RANGES.stallThreshold,
    fb.stallThreshold,
    'threshold',
  )
  const budget = limitOf(
    profile && profile.budgetGate && profile.budgetGate.ceiling,
    LIMIT_RANGES.budgetCeiling,
    fb.budgetCeiling,
    'ceiling',
  )
  return {
    stall: { enabled: layerEnabled(profile, '1-fuse'), ...stall },
    budget: { enabled: layerEnabled(profile, '1-budget'), ...budget },
  }
}

/** 未实现开关清单（供 trace 的 skipped 报告）。 */
export function unimplementedSwitches(profile) {
  const out = []
  for (const [name, reason] of Object.entries(UNIMPLEMENTED_SWITCHES)) {
    const entry = profile && profile[name]
    if (entry && typeof entry === 'object') {
      out.push({ name, enabled: entry.enabled !== false, reason })
    }
  }
  return out
}
