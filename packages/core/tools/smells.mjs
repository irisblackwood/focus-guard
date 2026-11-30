#!/usr/bin/env node
/**
 * 结构异味扫描（tools/smells.mjs，2026-10-27）——内置化第二件，零依赖。
 *
 * 为什么自己写：
 *   上一轮用 `dsh-refactor-insight` 扫出 57 条"硬事实"，逐条核实后**大半是噪音**：
 *   `long-function` 32 条里大半是测试文件（测试函数长 ≠ 认知负荷高）；
 *   `todo-density` 8 条全是**诚实的空头申报**（`profileLoader.mjs:50-51` 已登记为
 *   'no engine implementation, TODO'，`profile.test.mjs:107-112` 把这条申报本身锁成断言）。
 *   工具只匹配 `TODO` 三个字母，分不出"已申报"与"已遗忘"。
 *
 * 本工具的取舍：
 *   ① **源文件与测试文件分开报**。测试函数长是常态，混在一起报等于把真问题淹掉。
 *   ② **不报 todo-density**。它区分不了"已申报的空头条款"与"遗忘的债"，报了只会制造噪音；
 *      要查空头条款用 `npm run quality:audit`（那才是结构判定）。
 *   ③ 指标只有三条，都是可复算的：文件行数 / 函数行数 / 嵌套深度。
 *
 * 已知局限（如实申报，别以为它覆盖了）：
 *   **匿名回调不计函数长度**。`FUNC_START` 三条正则都要求行首具名
 *   （`function name(` / `const name = (...) => {` / `const name = x => {`），
 *   所以 `test('t', () => { …200 行… })` 与 `setInterval(() => { … })` 这类量不到。
 *   **漏报比误报隐蔽**——不报不等于没问题。要扩这个口子，先看
 *   `tests/toolchain-tools.test.mjs` 里那条"已知局限"用例，它会一起红。
 *
 * 用法：
 *   node packages/core/tools/smells.mjs            # 明细（源文件优先）
 *   node packages/core/tools/smells.mjs --brief    # 一行（供 npm run check）
 *   node packages/core/tools/smells.mjs --where    # 每条问题附上出错那一行原文
 *   node packages/core/tools/smells.mjs --json
 *   node packages/core/tools/smells.mjs --strict   # 超债务上限 exit 1
 *
 * 退出码：默认恒 0；`--strict` 时**源文件异味数 > BUDGET** 才 exit 1（测试文件永不计入）。
 *
 * 为什么是"债务上限"而不是"有异味就红"（2026-10-27 改）：
 *   首版 `--strict` = 有任何源文件异味就 exit 1。当前 28 条，其中 `pipeline.mjs` 1243 行、
 *   `preExecuteListener` 398 行——**短期内清不到零**（拆它有风险不对称问题，见 ARCH-MAP 缺口 #7）。
 *   那条闸门永远红，等于没有闸门。所以改成上限 28 的棘轮：不许新增，降下来后手工下调。
 */

import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
// 去字面量与注释的共用实现（2026-10-27 抽到 tools/lib/）。
// 本文件第一版自己写了一份、**忘了处理正则字面量**，于是 `/['"]/` 里的引号被当成字符串开头，
// 一路吞到下一个引号，把中间的 `export function preExecuteListener` 抹平——398 行的函数
// 量成了"不存在"。同一段逻辑写两遍就一定会分叉，现统一。
import { stripLiterals as stripNoise } from './lib/source-text.mjs'
import { loadRatchet, paybackNote } from './lib/ratchet.mjs'
// 目录遍历复用 lib 里那一份：带 SKIP_DIRS 的版本曾在 lint / smells 各抄一遍（2026-11-17 收成参数）。
import { walk } from './lib/import-graph.mjs'
import { renderFinding } from './lib/where.mjs'
import { has, repoRoot } from './lib/cli.mjs'
// 重复块检测（2026-11-30 抽到 lib/）：本文件要加封存层判据，行数不够，拆代码不抬阈值。
import { findDuplicateBlocks, contentLines, DUP_THRESHOLDS } from './lib/dup-block.mjs'

const REPO = repoRoot(import.meta.url)
const BRIEF = has('--brief')
const AS_JSON = has('--json')
const WHERE = has('--where')
const STRICT = has('--strict')

const THRESHOLDS = {
  fileLines: 400,
  funcLines: 80,
  nesting: 5,
  // 重复块窗口参数在 lib/dup-block.mjs（与检测逻辑同处，避免两处各写一份数字）
  ...DUP_THRESHOLDS,
}

/**
 * 债务上限（棘轮）：源文件异味不许超过这个数。降存量后手工下调，不许反弹。
 * 现状 7 条（2026-11-30：从 8 下调，原因是口径——`hooks/guard.mjs` 移入封存层，见 FROZEN）。
 */
const BUDGET = 7

/**
 * 封存层：不占活跃预算，但**不许涨**。
 *
 * 先纠正一个容易滑过去的说法：**封存不是重构完成。** `hooks/guard.mjs` 一行没被重构掉——
 * `hooks.json` 六个事件全指向它，装到 ZCode 的每个用户都在跑它。「封存」是产品决策：
 * 不再为第二个宿主演进、版本独立。代码仍在服役，1178 行的复杂度仍在产生成本
 * （每次改共享的 `constants.mjs` / `redlines.mjs` 都得保证不弄坏它）。
 *
 * 所以这里剔的是**还款额度**，不是**账**：
 *   - 不进 `BUDGET`：那 8 格是「每版还 1 条」的额度，而封存层不许改 → 永远还不掉 → 占着就是死锁。
 *   - 但必须有行数基线并**涨了就红**（`frozen-growth`）。剔出预算若同时取消了上限，
 *     等于把债从视野里搬走：从 1178 涨到 3000 也没人吭声，那比原来占 1 格更糟。
 *   - 每条写清**退役条件**。封存是「待退役」，不是永久状态；没有退役条件的封存就是免责声明。
 *
 * 判据必须是**显式清单**，不能靠注释里有没有「已封存」三个字——那句话改个说法，
 * 池子就悄悄变大，闸门变成自证清白。
 */
const FROZEN = {
  'packages/core/hooks/guard.mjs': {
    // 口径必须与判据同源：这里填的是 `src.split('\n').length`，不是 `wc -l`——
    // 前者把末尾换行算成一行，两者差 1。基线抄 `wc -l` 会天天误报，且误报的方向是
    // 「文件根本没动却红了」，人第一反应是改基线，那条线就废了。
    lines: 1179,
    why: 'ZCode / Claude Code 宿主的活入口（hooks.json 六事件全指向它）；v3.0.4 起停止演进，版本独立',
    retire: 'ZCode 宿主下线，或 4.0 宣布只保留 DSH 单一宿主时整文件删除。在那之前它一直在跑，别当死代码',
  },
}

/** brief 超限时逐条点名的上限：绿灯只报数字，红灯必须给行。 */
const BRIEF_SHOW = 8
/**
 * 重复块上限（独立棘轮，2026-10-29）。
 *
 * 为什么单开一条：`file-length` / `long-function` / `deep-nesting` 量的是"单点复杂度"，
 * 重复块量的是"同一段逻辑有几份"。混进同一个 BUDGET 会让两类债互相掩护——
 * 拆函数能降前三条，却完全不动重复。
 *
 * 起因：审计行构造曾散在 5 处，字段集各不相同，真实 AUDIT.log 里漂出三种行形态。
 * 那 5 份复制体穿过了 lint / smells / quality / schema 四道门禁一次没被看见——
 * **漏报比误报隐蔽**，看不见不等于不存在。
 *
 * 首测基线 41 处（2026-10-29），此后每版下调，账在 RATCHET.json。
 * 2026-11-30 压到实测值 2：此前常量停在 29 而实测只有 2——**预算比实测高 27 条，
 * 等于这条棘轮已经关着门**。棘轮的价值是"不许涨"，预算高于实测时它一条也拦不住。
 */
const DUP_BUDGET = 2


const SKIP_DIRS = new Set(['node_modules', '.git', '.stryker-tmp', '.mutate-tmp', 'reports', '.ai'])
// 导出给 gate-inputs.mjs 复用：同口径才叫对账，那边再写一份目录列表就是两个真相源。
export const ROOTS = ['packages/core/src', 'packages/core/tools', 'packages/core/tests', 'packages/core/hooks', 'packages/extended/src'].map((d) => resolve(REPO, d))

const FUNC_START = [
  /^\s*(?:export\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/,
  /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{/,
  /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?[A-Za-z_$][\w$]*\s*=>\s*\{/,
]

/**
 * 用括号配平量函数体长度与最大嵌套深度。
 * 不追求完整 AST——只量"这个函数有多长、最深几层"，括号配平足够且不会误报。
 */
function measureFunctions(lines) {
  const found = []
  for (let i = 0; i < lines.length; i += 1) {
    let name = null
    for (const re of FUNC_START) {
      const m = lines[i].match(re)
      if (m) {
        name = m[1]
        break
      }
    }
    if (!name) continue
    // 找到该函数的**函数体**开括号。必须跳过参数表：`function f({ warn, observe } = {}) {`
    // 的参数里有花括号，直接数 `{`/`}` 会在同一行归零，把 400 行的函数量成 1 行
    // （2026-10-27 首版就是这么漏掉 `preExecuteListener` 的）。故只在圆括号深度 0 时计花括号。
    let depth = 0
    let paren = 0
    let started = false
    let maxDepth = 0
    let end = i
    for (let k = i; k < lines.length; k += 1) {
      const line = lines[k]
      for (const ch of line) {
        if (ch === '(') {
          paren += 1
          continue
        }
        if (ch === ')') {
          paren -= 1
          continue
        }
        if (paren > 0) continue // 参数表里的花括号不算函数体
        if (ch === '{') {
          depth += 1
          started = true
          if (depth > maxDepth) maxDepth = depth
        } else if (ch === '}') {
          depth -= 1
        }
      }
      if (started && depth === 0) {
        end = k
        break
      }
    }
    if (!started) continue
    found.push({ name, start: i + 1, lines: end - i + 1, depth: maxDepth })
    i = end // 跳过函数体，避免把内层函数重复计数
  }
  return found
}
const findings = []
const files = ROOTS.flatMap((r) => walk(r, [], SKIP_DIRS))
const entries = []

for (const file of files) {
  let src
  try {
    src = readFileSync(file, 'utf8')
  } catch {
    continue
  }
  const rel = relative(REPO, file).replace(/\\/g, '/')
  const isTest = /\/tests\/|\.test\.mjs$/.test(rel)
  const frozen = FROZEN[rel]
  const scope = frozen ? 'frozen' : isTest ? 'test' : 'src'
  const plain = stripNoise(src)
  const lines = plain.split('\n')
  const total = src.split('\n').length
  entries.push({ rel, isTest, frozen: scope === 'frozen', cl: contentLines(plain) })

  // 封存层不进 BUDGET，但有自己的一条线：只能持平或变短。涨了就是「一边封存一边长大」。
  if (frozen && total > frozen.lines) {
    findings.push({
      kind: 'frozen-growth',
      scope: 'frozen',
      file: rel,
      line: 0,
      value: total,
      detail: `${total} 行 > 封存基线 ${frozen.lines}（+${total - frozen.lines}）——封存是冻结，不是豁免`,
    })
  }

  if (total > THRESHOLDS.fileLines) {
    findings.push({ kind: 'file-length', scope, file: rel, line: 0, value: total, detail: `${total} 行（阈值 ${THRESHOLDS.fileLines}）` })
  }

  for (const fn of measureFunctions(lines)) {
    if (fn.lines > THRESHOLDS.funcLines) {
      findings.push({
        kind: 'long-function',
        scope,
        file: rel,
        line: fn.start,
        value: fn.lines,
        detail: `${fn.name}() ${fn.lines} 行（阈值 ${THRESHOLDS.funcLines}）`,
      })
    }
    if (fn.depth > THRESHOLDS.nesting) {
      findings.push({
        kind: 'deep-nesting',
        scope,
        file: rel,
        line: fn.start,
        value: fn.depth,
        detail: `${fn.name}() 嵌套 ${fn.depth} 层（阈值 ${THRESHOLDS.nesting}）`,
      })
    }
  }
}

const srcFindings = findings.filter((f) => f.scope === 'src')
const testFindings = findings.filter((f) => f.scope === 'test')
const frozenFindings = findings.filter((f) => f.scope === 'frozen')
const dupAll = findDuplicateBlocks(entries)
const dupSrc = dupAll.filter((f) => f.scope === 'src')
const dupTest = dupAll.filter((f) => f.scope === 'test')
const dupFrozen = dupAll.filter((f) => f.scope === 'frozen')
const byKind = {}
for (const f of findings) if (f.scope !== 'frozen') byKind[f.kind] = (byKind[f.kind] || 0) + 1

const overBudget = srcFindings.length > BUDGET
const dupOverBudget = dupSrc.length > DUP_BUDGET
// 封存层：不占预算，但涨了就红。剔出预算不等于取消上限（否则就是把债搬出视野）。
const frozenGrowth = frozenFindings.filter((f) => f.kind === 'frozen-growth')
const frozenOver = frozenGrowth.length > 0

// 台账（3.3 B）：闸门只防涨，这张表催还。读取与容错都在 ratchet.mjs 里——
// 塞在这里会把 smells.mjs 自己顶过 400 行，变成一条新的结构异味（2026-10-30 实测踩过）。
const ledgerCheck = loadRatchet(REPO, { smells: srcFindings.length, duplicates: dupSrc.length })
const ledgerBad = ledgerCheck.findings.length > 0

if (AS_JSON) {
  console.log(
    JSON.stringify(
      {
        files: files.length,
        thresholds: THRESHOLDS,
        byKind,
        srcFindings,
        testFindings,
        frozenFindings,
        budget: BUDGET,
        duplicates: { budget: DUP_BUDGET, src: dupSrc, test: dupTest, frozen: dupFrozen },
        ratchet: { version: ledgerCheck.version || null, entry: ledgerCheck.entry, findings: ledgerCheck.findings, skipped: ledgerCheck.skipped || null },
      },
      null,
      2,
    ),
  )
} else if (BRIEF) {
  const parts = Object.entries(byKind)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${k} ${n}`)
  // 数字必须是**实际条数**：旧的 `超上限 ${BUDGET}` 在额度用尽时输出「超上限 8」，
  // 那是上限本身，读起来像在说「超了 8 条」，与真实条数无关。
  const gate = overBudget ? `❌ 超限 ${srcFindings.length} 条 / 上限 ${BUDGET}` : `✅ 上限 ${BUDGET}`
  const dupGate = dupOverBudget ? `❌ 超限 ${dupSrc.length} 条 / 上限 ${DUP_BUDGET}` : `✅ 上限 ${DUP_BUDGET}`
  // 台账不只报红绿，还要报「离还债期限还有几次提交」——否则绿着绿着就到期了没人知道
  const ratchetGate = ledgerBad
    ? `❌ 台账 ${ledgerCheck.findings.length} 条`
    : `✅ 台账${paybackNote(ledgerCheck)}`
  // 封存层单列：不进预算，但必须露面，且涨了要报——静默排除等于把闸门调成自证清白。
  const frozenNote = frozenOver
    ? `；❌ 封存层涨了 ${frozenGrowth.length} 条（基线 ${FROZEN[frozenGrowth[0].file].lines} 行）`
    : frozenFindings.length
      ? `；封存层 ${frozenFindings.length} 条（不计入预算，也不许涨）`
      : ''
  console.log(
    `结构异味：${files.length} 文件，源文件 ${srcFindings.length} 条（${gate}）/ 测试 ${testFindings.length} 条` +
      `；重复块 源 ${dupSrc.length} 条（${dupGate}）/ 测试 ${dupTest.length} 条${parts.length ? `（${parts.join(' / ')}）` : ''}；${ratchetGate}${frozenNote}`,
  )
  // 超限就地点名：绿灯时只报数字是对的（没人看），红灯时必须给出该改哪一行。
  if (overBudget) for (const f of srcFindings.slice(0, BRIEF_SHOW)) console.log(`    ${renderFinding(f, { root: REPO, withSource: WHERE })}`)
  if (dupOverBudget) for (const f of dupSrc.slice(0, BRIEF_SHOW)) console.log(`    ${renderFinding(f, { root: REPO, withSource: WHERE })}`)
  for (const f of frozenGrowth) console.log(`    ${renderFinding(f, { root: REPO, withSource: WHERE })}`)
  for (const f of ledgerCheck.findings) console.log(`  ✗ ${renderFinding(f, { root: REPO, withSource: WHERE })}`)
} else {
  const show = (title, list) => {
    console.log(`\n${title}（${list.length} 条）`)
    if (!list.length) {
      console.log('  无。')
      return
    }
    for (const f of list.sort((a, b) => b.value - a.value)) console.log(`  ${renderFinding(f, { root: REPO, withSource: WHERE })}`)
  }
  console.log(`结构异味：${files.length} 文件；阈值 文件 ${THRESHOLDS.fileLines} 行 / 函数 ${THRESHOLDS.funcLines} 行 / 嵌套 ${THRESHOLDS.nesting} 层`)
  show('源文件', srcFindings)
  show('测试文件（不计入阻断：测试函数长是常态，不是债务）', testFindings)
  show('封存层（不计入预算，也不许涨：见 FROZEN 清单）', frozenFindings)
  show(`重复块 · 源文件（窗口 ${THRESHOLDS.dupWindow} 行）`, dupSrc)
  show(`重复块 · 测试（混合重复也归这里）`, dupTest)
  console.log('\n不报 todo-density：它分不出「已申报的空头条款」与「遗忘的债」。查空头条款用 npm run quality:audit。')
  console.log('重复块只比文本、不比语义：改过名的复制测不出来（已知局限，别当它覆盖了）。')
  console.log(
    `闸门口径：源文件 ${srcFindings.length} 条 / 上限 ${BUDGET}；重复块 ${dupSrc.length} 条 / 上限 ${DUP_BUDGET}（两条棘轮，只许降不许升）；` +
      `封存层 ${frozenFindings.length} 条不占预算，但涨了即红（基线在各条的 lines）。`,
  )
  console.log(
    `台账（RATCHET.json）：${ledgerCheck.entry ? `${ledgerCheck.version} 记账 ${ledgerCheck.entry.smells}/${ledgerCheck.entry.duplicates}` : '无本版记账行'}；${ledgerBad ? `${ledgerCheck.findings.length} 条不合规` : '合规'}`,
  )
  for (const f of ledgerCheck.findings) console.log(`  ✗ ${renderFinding(f, { root: REPO, withSource: WHERE })}`)
}
process.exit(STRICT && (overBudget || dupOverBudget || ledgerBad || frozenOver) ? 1 : 0)
