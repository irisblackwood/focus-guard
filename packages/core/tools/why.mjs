#!/usr/bin/env node
/**
 * 判定路径解释器（2026-12-03）
 *
 * 要回答的问题只有一个：**这条调用到底走了哪几段、哪一段判的、哪几段根本没跑。**
 *
 * 为什么需要它：AUDIT.log 记的是**判决**（deny + trigger + level），不是**庭审记录**。
 * 2149 行里带 `tool` 字段的只有 10 行，没有一行说得出「9 段里跑了 6 段、后 3 段因前段拒绝未执行」。
 * 于是「闸睡了」与「闸判了但放行」在日志里长得一模一样——内核 12 条缺陷里
 * B2/B3/C5 三条都是这一种盲（授权放大了范围、观察模式恒 false、指纹缺失整层跳过）。
 *
 * 为什么在本工具里重放而不是自己排一遍段序：段序在图外还有三步（申辩 / retryGuard / evidence）
 * 直接写在 `preExecuteListener` 里，`PRE_STAGE_ORDER` 只覆盖图内 9 段。自己排一遍，
 * 排出来的顺序必然和真实执行顺序漂——那正好是它要检测的病。
 * 所以本工具用真实监听器 + 真实钩子（`onStage`）跑一遍，钩子埋在原链上。
 *
 * 隔离：审计写入重定向到临时文件，**不污染** `.focus-guard/AUDIT.log`；
 * 判定本身用真实阈值与真实状态，不构造"理想环境"（那样测的是本工具，不是内核）。
 *
 * 用法：
 *   node packages/core/tools/why.mjs "rm -rf ./src"
 *   node packages/core/tools/why.mjs --tool Write --cmd "…" --json
 *   node packages/core/tools/why.mjs --list            # 只列声明顺序
 */

import { readFileSync } from 'node:fs'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = pathToFileURL(join(HERE, '..', 'src') + '/').href

const argv = process.argv.slice(2)
const json = argv.includes('--json')
const listOnly = argv.includes('--list')

function argOf(name, fallback = null) {
  const i = argv.indexOf(`--${name}`)
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1]
  const eq = argv.find((a) => a.startsWith(`--${name}=`))
  return eq ? eq.slice(name.length + 3) : fallback
}

const command = argOf('cmd') || argv.find((a) => !a.startsWith('--') && a !== argOf('tool')) || null
const tool = argOf('tool', 'Bash')

// 审计重定向必须在 import 之前设好：`AUDIT_FILE` 在模块加载期就算完了。
// 静态 import 会被提升到本语句之前，所以这里只能动态 import（见下方）。
const auditDir = tempDir('why')
process.env.FG_AUDIT_FILE = join(auditDir, 'AUDIT.log')
// 审批单也要隔离：一次 ask 会落一张 pending 单，留在真实目录里会变成「谁批谁踩」的脏数据。
process.env.FG_APPROVAL_DIR = join(auditDir, 'approvals')
// 案卷同理：判定过程中的 `casefile-hit` 会改写真实 `.ai/CASE_FILE.md`（跑测试时这条被记为"软记录变化"）。
process.env.FG_CASE_FILE = join(auditDir, 'CASE_FILE.md')

const { preExecuteListener, PRE_STAGE_ORDER } = await import(SRC + 'dsh/pipeline.mjs')
const { isLiteMode } = await import(SRC + 'dsh/pipeline.mjs')

if (listOnly) {
  console.log('声明顺序（PRE_STAGE_ORDER，图内 9 段）：')
  PRE_STAGE_ORDER.forEach((id, i) => console.log(`  ${String(i + 1).padStart(2)}. ${id}`))
  console.log('\n图外步骤（不在 PRE_STAGE_ORDER 里，直接写在 preExecuteListener 中）：')
  console.log('  · appeal（仅 fg_appeal 工具）')
  console.log('  · retryGuard（每次调用都跑，早于全部 9 段）')
  console.log('  · evidence（第 3 层取证，早于全部 9 段）')
  process.exit(0)
}

if (!command) {
  console.error('用法：node packages/core/tools/why.mjs "rm -rf ./src" [--tool Bash] [--json] [--list]')
  process.exit(2)
}

const sid = argOf('session', 'why-' + Date.now())
const exec = {
  sessionId: sid,
  name: tool,
  arguments: { command },
  agent: { session: { header: { id: sid, cwd: process.cwd() } } },
}

const path = []
const warns = []
const listener = preExecuteListener({
  warn: (...args) => warns.push(args.map((a) => String(a && a.message ? a.message : a)).join(' ')),
  onStage: (rec) => path.push({ ...rec, t: path.length }),
  // 取证闸会写会话状态（拒绝时记一笔）。指到临时目录，否则每次探测都会改真实状态文件。
  statePath: join(auditDir, 'guard-state.json'),
})

const t0 = Date.now()
const decision = await listener(exec, () => ({ kind: 'allow' }))
const totalMs = Date.now() - t0

const kind = (decision && (decision.kind || decision.decision)) || 'allow'
const reason = (decision && decision.reason) || null

// 审计行数：一次判定写了几行，是「判定成本」最直接的度量。
let auditRows = 0
try {
  auditRows = readFileSync(process.env.FG_AUDIT_FILE, 'utf8').split('\n').filter(Boolean).length
} catch {
  auditRows = 0
}
remove(auditDir, { recursive: true, force: true })

const ran = path.filter((p) => !p.offGraph).map((p) => p.id)
const missing = PRE_STAGE_ORDER.filter((id) => !ran.includes(id))
const offGraph = path.filter((p) => p.offGraph)
const outOfOrder = ran.filter((id, i) => PRE_STAGE_ORDER.includes(id) && PRE_STAGE_ORDER[i] !== id)

if (json) {
  console.log(
    JSON.stringify(
      { tool, command, kind, reason, lite: isLiteMode(), totalMs, auditRows, path, missing, outOfOrder, warns },
      null,
      2,
    ),
  )
  process.exit(0)
}

const pad = (s, n) => String(s).padEnd(n)
console.log(`\n判定：${kind}${reason ? '  ← ' + String(reason).replace(/\s+/g, ' ').slice(0, 90) : ''}`)
console.log(`耗时：${totalMs}ms   模式：${isLiteMode() ? 'lite' : 'full'}   审计行：${auditRows}`)

console.log('\n实际执行路径：')
console.log('  ' + pad('#', 3) + pad('段', 14) + pad('结果', 12) + pad('耗时', 7) + '说明')
for (const p of path) {
  const mark = p.offGraph ? ' ⟨图外⟩' : ''
  const ms = typeof p.ms === 'number' ? p.ms + 'ms' : '-'
  console.log(
    '  ' + pad(p.t + 1, 3) + pad(p.id, 14) + pad(p.verdict, 12) + pad(ms, 7) + (p.detail || p.why || '') + mark,
  )
}

console.log('\n与声明顺序对账：')
console.log(`  图内执行 ${ran.length}/${PRE_STAGE_ORDER.length} 段${missing.length ? '，未执行：' + missing.join(', ') : '，全跑'}`)
console.log(
  `  图外步骤 ${offGraph.length} 个：${offGraph.length ? offGraph.map((p) => p.id + '(' + p.verdict + ')').join(' → ') : '无'}`,
)
console.log(
  `  顺序偏离：${outOfOrder.length ? outOfOrder.join(', ') + '（与 PRE_STAGE_ORDER 不一致）' : '无'}`,
)
if (warns.length) {
  console.log(`\nwarn（${warns.length} 条，只影响本工具，未写真实审计）：`)
  for (const w of warns.slice(0, 6)) console.log('  · ' + w.slice(0, 150))
}
console.log('')
