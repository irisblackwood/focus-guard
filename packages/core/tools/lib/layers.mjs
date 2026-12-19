/**
 * 层归属的唯一真源（2026-12-07）
 *
 * 四个名字，两个轴：
 *   · **角色**——内核 / 外围。内核＝它一变，某次调用放不放行、写哪条审计就变。
 *   · **位置**——母版 / 适配层 / 宿主缝。母版不认宿主；适配层翻宿主方言；宿主缝挂宿主生命周期。
 *
 * 于是标签是两段：`// @layer 内核 · 母版`。两个轴都要，缺一个就答不全——
 * 「这是母版」不说它管不管放行，「这是内核」不说它住在哪一层。
 *
 * **为什么不按目录推**：目录只说明文件住在哪，不说明它管什么。`src/adapters/dsh/` 四件全是内核，
 * `src/core/temp.mjs` 一件是外围——同一个目录两个角色，路径推不出来。所以清单写死。
 *
 * **新增文件不登记 → 判据当场红**（`layerOf` 返回 null）。这不是麻烦，是让新文件自己说清
 * 自己是谁：它一进来就要回答「改了你，会不会有一次调用从拦变放」。
 */
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/** 角色与位置。顺序即标签里的书写顺序。 */
export const ROLES = ['内核', '外围', '封存', '记忆', '扩展', '工具链']
export const PLACES = ['母版', '适配层', '宿主缝']

/** 文件头标签。只有这一种写法算数——多一个空格、换一种分隔符都不认。 */
export const TAG_RE = /^\/\/ @layer (内核|外围|封存|记忆|扩展|工具链)(?: · (母版|适配层|宿主缝))?$/

/** 判据覆盖面：只有这三棵树要求盖标签。 */
export const COVERED = ['packages/core/src/', 'packages/core/hooks/', 'packages/extended/bridges/']

/**
 * 为什么不盖 `tools/` 与 `tests/`：那两棵树的层由路径唯一决定，且整棵树同层
 * （tools 全是工具链、tests 全是数据）。盖上去是一百多个一模一样的标签，信息量为零。
 * 判据只该盖在「同一个目录里住着不同角色」的地方——那里标签才在说话。
 */

/** 母版里决定放行/拦截/待批，或决定写哪条审计的（BOUNDARY 三·K2）。 */
const KERNEL_CORE = new Set([
  'approval', 'approvals', 'audit', 'audit-writer', 'auditActions', 'checkEligibility',
  'constants', 'decisionEngine', 'env', 'grants', 'kpi', 'patterns', 'profileLoader',
  'redlines', 'risk', 'session', 'stageGraph', 'state', 'stopPolicy', 'verificationDiscipline',
])

/** 母版里只支撑、只记录、只搬运的（BOUNDARY 四·R1/R2/R3 + 临时资源家族）。 */
const PERIPH_CORE = new Set([
  'backup', 'delete', 'ignoreRules', 'outputGate', 'prefixStability', 'progressPolicy',
  'schemaDrift', 'scratch', 'sessionScratch',
  'temp', 'tempLedger', 'tempLocate', 'tempName', 'tempPath', 'tempQuery',
])

/** 宿主缝里承担判定的（BOUNDARY 三·K1 的 `src/dsh/` 九件）。 */
const KERNEL_DSH = new Set([
  'audit', 'pipeline', 'postDiagnostics', 'postProgress', 'preGuard', 'sessionScope',
  'stopGuard', 'testRuntime', 'tools', 'traceMeta',
])

/** 宿主缝里只注册监听、只注入提示、只出建议的（BOUNDARY 四·R4）。 */
const PERIPH_DSH = new Set([
  'bridgeCheck', 'compactionWatch', 'cost-ledger', 'heartbeat', 'hookOrder',
  'index', 'policy-audit', 'repeatGuard', 'search-hints', 'seams', 'status', 'toolKindAudit',
])

/**
 * 归属查表。`rel` 用相对**仓根**的路径（正反斜杠都收）。
 * 返回 `{ role, place }`；`place` 为空表示这个词没有位置轴（封存/记忆/扩展/工具链）。
 * 未登记的文件返回 `null`——调用方必须把它当红，不许兜底成「外围」。
 */
export function layerOf(rel) {
  const p = String(rel).replace(/\\/g, '/')

  // 母版：src/core 一件一件点名，同目录两个角色，推不出来
  let m = /^packages\/core\/src\/core\/([^/]+)\.mjs$/.exec(p)
  if (m) {
    if (KERNEL_CORE.has(m[1])) return { role: '内核', place: '母版' }
    if (PERIPH_CORE.has(m[1])) return { role: '外围', place: '母版' }
    return null
  }

  // 宿主缝：guard/ 十一件全部承担判定；compactionWatch/ 与 seams/ 只出观测与注册
  if (/^packages\/core\/src\/dsh\/guard\/[^/]+\.mjs$/.test(p)) return { role: '内核', place: '宿主缝' }
  if (/^packages\/core\/src\/dsh\/compactionWatch\/[^/]+\.mjs$/.test(p)) return { role: '外围', place: '宿主缝' }
  if (/^packages\/core\/src\/dsh\/seams\/[^/]+\.mjs$/.test(p)) return { role: '外围', place: '宿主缝' }

  // lib/ 下是从主文件拆出的判定件（如 postDiagnostics），归属随主文件，不另立一层。
  m = /^packages\/core\/src\/dsh\/(?:lib\/)?([^/]+)\.(?:mjs|js)$/.exec(p)
  if (m) {
    if (KERNEL_DSH.has(m[1])) return { role: '内核', place: '宿主缝' }
    if (PERIPH_DSH.has(m[1])) return { role: '外围', place: '宿主缝' }
    return null
  }

  // 适配层：四件全部算内核——名字翻错不是少一个功能，是静默判错
  if (/^packages\/core\/src\/adapters\/[^/]+\/[^/]+\.mjs$/.test(p)) return { role: '内核', place: '适配层' }

  // 画像只放参数，但参数就是阈值，改一行等于改判据
  if (/^packages\/core\/src\/profiles\/[^/]+\.mjs$/.test(p)) return { role: '内核', place: '母版' }

  if (/^packages\/core\/src\/memory\/[^/]+\.mjs$/.test(p)) return { role: '记忆', place: null }
  if (p === 'packages/core/src/peak-cost.mjs') return { role: '外围', place: '母版' }

  if (/^packages\/core\/hooks\/.+\.mjs$/.test(p)) return { role: '封存', place: null }
  if (/^packages\/extended\/bridges\/[^/]+\.mjs$/.test(p)) return { role: '扩展', place: null }

  return null
}

/** `{ role, place }` → 标签文本。 */
export function tagText(layer) {
  if (!layer) return null
  return layer.place ? `${layer.role} · ${layer.place}` : layer.role
}

/** 相对路径是否落在判据覆盖的三棵树里。 */
export function isCovered(rel) {
  const p = String(rel).replace(/\\/g, '/')
  return COVERED.some((pre) => p.startsWith(pre))
}

/**
 * 文件头那一行在第几行（0 基）。跳过 shebang；再跳过紧跟的注释块之前可能有的一行空行。
 * 找不到返回 -1。
 */
export function tagLineOf(text) {
  const lines = text.split('\n')
  let i = 0
  if (lines[0] && lines[0].startsWith('#!')) i = 1
  while (i < lines.length && lines[i].trim() === '') i += 1
  return lines[i] !== undefined && TAG_RE.test(lines[i]) ? i : -1
}

/**
 * 全仓判据：每棵被覆盖的树里，每个 .mjs 的**首个非空行**必须是 `@layer`，且与查表一致。
 * 返回违规清单（空数组＝绿）。这是 `tests/layer-header.test.mjs` 的唯一实现，
 * 也是 `tools/layer-stamp.mjs` 盖完之后的自检。
 */
export function checkHeaders(root, files) {
  const bad = []
  for (const abs of files) {
    const rel = relative(root, abs).replace(/\\/g, '/')
    if (!isCovered(rel)) continue
    const want = tagText(layerOf(rel))
    const text = readFileSync(join(root, rel), 'utf8')
    const at = tagLineOf(text)
    if (want === null) {
      bad.push({ rel, why: '未在 layers.mjs 登记：新文件必须自己说明角色与位置' })
      continue
    }
    if (at < 0) {
      bad.push({ rel, why: `缺 @layer 标签，应为「${want}」` })
      continue
    }
    const got = text.split('\n')[at].slice('// @layer '.length)
    if (got !== want) bad.push({ rel, why: `标签写的是「${got}」，查表是「${want}」` })
  }
  return bad
}
