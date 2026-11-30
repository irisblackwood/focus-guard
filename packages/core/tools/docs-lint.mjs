/**
 * 文档口径检查（3.3 D5）：版本面 + 相对链接。零依赖。
 *
 * 用法：
 *   node packages/core/tools/docs-lint.mjs            # 明细
 *   node packages/core/tools/docs-lint.mjs --brief    # 一行（供 npm run check）
 *   node packages/core/tools/docs-lint.mjs --where    # 每条问题附上出错那一行原文
 *   node packages/core/tools/docs-lint.mjs --json     # 机器读
 *   node packages/core/tools/docs-lint.mjs --strict   # 有问题即 exit 1
 *   node packages/core/tools/docs-lint.mjs --sync-status  # 重新生成 docs/STATUS.md
 *
 * 闸门是棘轮：`BUDGET` 记当前存量（初始 0），只许降不许升。
 * 这是 3.5「文档重置完成」的前置尺子（D5）；README 硬指标、数字单点、状态头分别归 D1/D4/D2。
 *
 * 报点：一律 `文件:行号`（见 `lib/where.mjs`）。行号找不到时只给文件名，
 * **不拿第 1 行顶替**——假行号会让人跳到文件开头再自己找，比没有行号更费时。
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  listMarkdownFiles,
  checkVersionFace,
  checkRelativeLinks,
  checkScriptRefs,
  checkStatusHeaders,
  checkIndexCoverage,
  allDocFiles,
  checkReadmeMetrics,
  checkCitationStyle,
} from './lib/docs-core.mjs'
import { checkCodePathRefs } from './lib/docs-paths.mjs'
import { checkVersionClaims, checkReadmeVersionFace } from './lib/docs-version.mjs'
import { checkAckFreshness } from './lib/docs-ack.mjs'
import { checkDocTypography } from './lib/docs-typography.mjs'
import { STATUS_DOC, collectDocStatus, renderStatusTable, checkStatusTable } from './lib/docs-status.mjs'
import { checkModulePaths, checkModuleIds, checkModuleOverlap, checkModuleCoverage } from './lib/modules.mjs'
import { renderFinding } from './lib/where.mjs'
import { has, repoRoot } from './lib/cli.mjs'

const ROOT = repoRoot(import.meta.url)
const AS_JSON = has('--json')
const BRIEF = has('--brief')
const WHERE = has('--where')
const STRICT = has('--strict')
const SYNC_STATUS = has('--sync-status')
const BUDGET = 0

/** brief 超限时逐条列出的上限：够看出"该怎么改"，又不至于把 CI 日志淹掉。 */
const BRIEF_SHOW = 8

/**
 * 按规则的存量豁免（3.3 A）。
 *
 * 原为 `{ 'dead-code-path': 5 }`——那 5 条全在 CHANGELOG 的历史段里，指向当年存在、后来搬走的文件。
 * 2026-11-07 历史段（≤3.0.7）原样移入 `docs/archive/`（不在扫描面内），存量归零，额度一并收回。
 * 判据：豁免是**存量**的记账。存量没了还留着额度，等于给未来的死链预留藏身处。
 */
const RULE_BUDGET = {
  'dead-code-path': 0,
  // 体例存量（2026-11-29 建判据时实测）。`bold-span-long` 当场清零；
  // `table-cell-long` 剩 25 处，全是四列以上的对照表里"说明"那一格——
  // 要动它们得先决定那段话挪到哪，属编辑而非机械，按棘轮记账、只许降不许升。
  'table-cell-long': 25,
  'bold-span-long': 0,
}

const files = listMarkdownFiles(ROOT)

// `--sync-status` 只做生成，不跑判据：生成器不该顺便当闸门，否则"红着生成"会把人搞糊涂。
if (SYNC_STATUS) {
  const data = collectDocStatus(ROOT, files)
  writeFileSync(join(ROOT, STATUS_DOC), renderStatusTable(data))
  console.log(`已生成 ${STATUS_DOC}：${data.rows.length} 份文档，当前版本 ${data.current}。`)
  process.exit(0)
}

const findings = [
  ...checkVersionFace(ROOT),
  ...checkRelativeLinks(ROOT, files),
  ...checkCodePathRefs(ROOT, files),
  ...checkScriptRefs(ROOT, files),
  ...checkStatusHeaders(ROOT),
  ...checkIndexCoverage(ROOT, allDocFiles(ROOT)),
  ...checkStatusTable(ROOT, files),
  ...checkModulePaths(ROOT),
  ...checkModuleIds(ROOT),
  ...checkModuleOverlap(ROOT),
  ...checkModuleCoverage(ROOT),
  ...checkReadmeMetrics(ROOT),
  ...checkCitationStyle(ROOT),
  ...checkDocTypography(ROOT, files),
  ...checkVersionClaims(ROOT),
  ...checkReadmeVersionFace(ROOT),
  ...checkAckFreshness(ROOT, files),
]
const byRule = {}
for (const f of findings) byRule[f.rule] = (byRule[f.rule] || 0) + 1
// 超限数按规则算：某规则在自己的豁免内不算超限，别让历史存量压住新问题
const over = Object.entries(byRule).reduce(
  (sum, [rule, n]) => sum + Math.max(0, n - (RULE_BUDGET[rule] || 0)),
  0,
)

/**
 * 超限的规则逐条点名。
 *
 * brief 只报计数时，CI 上看到的是"超限 1 条"，然后你得回本地重跑一遍明细才知道是哪一行——
 * **闸门红的那一刻就是最该给出位置的那一刻**，过了那一刻人已经离开了。
 */
function offenders() {
  const groups = {}
  for (const f of findings) {
    if (!groups[f.rule]) groups[f.rule] = []
    groups[f.rule].push(f)
  }
  const lines = []
  for (const [rule, list] of Object.entries(groups)) {
    const budget = RULE_BUDGET[rule] || 0
    if (list.length <= budget) continue
    lines.push(`  超限 ${rule}：${list.length} 条 / 上限 ${budget}`)
    for (const f of list.slice(0, BRIEF_SHOW)) lines.push(`    ${renderFinding(f, { root: ROOT, withSource: WHERE })}`)
    if (list.length > BRIEF_SHOW) lines.push(`    …另 ${list.length - BRIEF_SHOW} 条，跑 npm run docs:lint 看全量`)
  }
  return lines
}

if (AS_JSON) {
  console.log(JSON.stringify({ files: files.length, findings, byRule, budget: BUDGET, ruleBudget: RULE_BUDGET, over }, null, 2))
} else if (BRIEF) {
  const parts = Object.entries(byRule)
    .sort((a, b) => b[1] - a[1])
    .map(([r, n]) => `${r} ${n}${RULE_BUDGET[r] ? `(豁免${RULE_BUDGET[r]})` : ''}`)
  // 红的那一行要报**实际超出多少条**。写 `超上限 ${BUDGET}` 在 BUDGET=0 时输出「超上限 0」，
  // 读起来是「超了 0 条」，与前面的 ❌ 自相矛盾——报点的数字一旦对不上，人连红绿都不信了。
  const gate = over > BUDGET ? `❌ 超限 ${over} 条 / 上限 ${BUDGET}` : `✅ 上限 ${BUDGET}`
  console.log(`文档口径：${files.length} 个 md，问题 ${findings.length} 条${parts.length ? `（${parts.join(' / ')}）` : ''}；${gate}`)
  if (over > BUDGET) console.log(offenders().join('\n'))
} else {
  console.log(`文档口径：${files.length} 个 md，问题 ${findings.length} 条\n`)
  if (!findings.length) console.log('无问题（版本面一致 / 相对链接全部可达 / 行内路径全部可达）。')
  for (const f of findings) {
    const allow = RULE_BUDGET[f.rule] ? '（存量豁免）' : ''
    console.log(`${renderFinding(f, { root: ROOT, withSource: WHERE })}${allow}`)
  }
  console.log(`\n闸门口径：超限 ${over} 条 / 上限 ${BUDGET}（棘轮，只许降不许升）。`)
  for (const [rule, n] of Object.entries(RULE_BUDGET)) {
    console.log(`  豁免：${rule} 最多 ${n} 条（当前 ${byRule[rule] || 0} 条）`)
  }
}
process.exit(STRICT && over > BUDGET ? 1 : 0)
