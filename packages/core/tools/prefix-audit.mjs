#!/usr/bin/env node
/**
 * 前缀构成审计（2026-10-22）
 *
 * 目的：回答"每请求固定前缀花在哪、能砍哪"。缓存命中率已 ~98%，成本 ≈ 请求数 × 前缀，
 * 所以真正的杠杆是**前缀里那些每轮都付的东西**：工具 schema / 技能目录 / 系统提示 / 注入块。
 *
 * 口径：字符数 → est4（chars/4），**不是账单**；真实 token 只在宿主面板。
 *
 * 用法：node packages/core/tools/prefix-audit.mjs [--sid <前缀>] [--json]
 */

import { basename, dirname } from 'node:path'
import { decodeSession, walkSessionFiles } from './lib/sessionDump.mjs'
import { sessionsDirOrExit } from './lib/local-paths.mjs'
import { segmentReport } from './lib/prefix-segments.mjs'

const SESSIONS = sessionsDirOrExit()
const argv = process.argv.slice(2)
const SID = argv.includes('--sid') ? argv[argv.indexOf('--sid') + 1] : null
const AS_JSON = argv.includes('--json')

const files = walkSessionFiles(SESSIONS).filter((x) => x.size < 3 * 1024 * 1024)
// 选会话：默认取"最近且真的带 tools + 有若干步"的那个（子代理/空会话会干扰）。
let pick = null
let lines = null
for (const cand of (SID ? files.filter((x) => x.f.includes(SID)) : files.slice(0, 20))) {
  let ls
  try {
    ls = decodeSession(cand.f)
  } catch {
    continue
  }
  const hd = ls.find((l) => l.type === 'request/header')
  const hh = hd && hd.data ? hd.data.header || hd.data : null
  const nTools = (hh && hh.tools && hh.tools.length) || 0
  const nSteps = ls.filter((l) => l.type === 'step/start').length
  if (nTools > 0 && (SID || nSteps >= 5)) {
    pick = cand
    lines = ls
    break
  }
}
if (!pick) {
  console.log('找不到带工具表的会话', SID || '(最近 20 个)')
  process.exit(0)
}

const header = lines.find((l) => l.type === 'request/header')
const h = header && header.data ? header.data.header || header.data : null
const tools = (h && h.tools) || []

let toolsChars = 0
const perTool = []
for (const t of tools) {
  const n = JSON.stringify(t).length
  toolsChars += n
  perTool.push({ name: t.name, chars: n })
}
perTool.sort((a, b) => b.chars - a.chars)

// 系统/开发者/用户消息里的固定内容
const sysMsgs = lines.filter((l) => l.type === 'system/message')
const devMsgs = lines.filter((l) => l.type === 'developer/message')
const firstUser = lines.find((l) => l.type === 'user/message')
const textOf = (l) => JSON.stringify((l.data && l.data.content) || l.data || '').length

const sysChars = sysMsgs.reduce((a, l) => a + textOf(l), 0)
const devChars = devMsgs.reduce((a, l) => a + textOf(l), 0)
const firstUserText = firstUser ? JSON.stringify(firstUser.data.content || '') : ''

// 技能目录（<available_skills> 块）在首个 user/message 的 system-reminder 里。
//
// 分段全部交给 `lib/prefix-segments.mjs`：本文件原先自带一份 `blockLen` 与四条锚点，
// 每次注入块换词，锚点就静默失效，那一行打印 `0 tok · 0%`——把「没量到」写成了「不花钱」。
// 现在量不到的段给 `—` 并单列原因（缺段 / 结束锚点失效 / 重复出现），不再与真零同形。
const sysCorpus = sysMsgs.map((l) => JSON.stringify((l.data && l.data.content) || l.data || '')).join('\n')
const seg = segmentReport({ firstUserText, sysCorpus })
const charsOf = (key) => seg.rows.find((r) => r.key === key)?.chars ?? null

const steps = lines.filter((l) => l.type === 'step/start').length
// FG 注入是 system 段的**子集**，只作展示，不参与 totalFixed 合计（避免重复计数）——
// 技能目录属于首个 user 消息，不在 system 里，所以它计入。
const totalFixed = toolsChars + sysChars + devChars + (charsOf('skills') ?? 0)

const rows = [
  { item: '工具 schema（' + tools.length + ' 个）', chars: toolsChars },
  { item: '系统提示 system/message（' + sysMsgs.length + ' 条）', chars: sysChars },
  { item: '开发者消息 developer/message（' + devMsgs.length + ' 条）', chars: devChars },
  ...seg.rows.map((r) => ({ item: r.item, chars: r.chars, approx: r.approx })),
]
const nowrap = (v) => (v === null || v === undefined ? '—' : String(v))
rows.sort((a, b) => (b.chars ?? -1) - (a.chars ?? -1))

const report = {
  session: basename(dirname(pick.f)).replace('session-', '').slice(0, 8),
  steps,
  tools: tools.length,
  totalFixedChars: totalFixed,
  totalFixedTok: Math.round(totalFixed / 4),
  rows: rows.map((r) => ({
    ...r,
    tok: r.chars === null ? null : Math.round(r.chars / 4),
    share: r.chars === null ? null : +((r.chars / totalFixed) * 100).toFixed(1),
  })),
  // 量不到的段落单列：输出里它们是 `—` 而不是 0，这里说清为什么不给数。
  unmeasured: { missing: seg.missing, broken: seg.broken, duplicated: seg.duplicated },
  topTools: perTool.slice(0, 10).map((t) => ({ ...t, tok: Math.round(t.chars / 4) })),
}

if (AS_JSON) {
  console.log(JSON.stringify(report, null, 2))
  process.exit(0)
}

console.log(`会话 ${report.session} · ${report.steps} 步 · 工具 ${report.tools} 个`)
console.log(`固定前缀合计 ${report.totalFixedChars} 字符 ≈ ${report.totalFixedTok} tok（est4）\n`)
console.log('项目'.padEnd(34) + '字符'.padStart(10) + 'tok'.padStart(9) + '占比'.padStart(8))
for (const r of report.rows) {
  const tag = r.approx ? ' ≈' : ''
  console.log(
    `${(r.item + tag).padEnd(30)}${nowrap(r.chars).padStart(10)}${nowrap(r.tok).padStart(9)}${nowrap(r.share === null ? null : r.share + '%').padStart(8)}`,
  )
}
console.log('\n最大的 10 个工具：')
for (const t of report.topTools) console.log(`  ${String(t.tok).padStart(6)} tok  ${t.name}`)
console.log(`\n每步成本下限 ≈ 前缀 ${report.totalFixedTok} tok × 缓存价 $0.003/1M = $${(report.totalFixedTok * 0.003 / 1e6).toFixed(8)}`)

// ── 量不到的段：必须报（2026-12-07）────────────────────────────────────
// 走 stderr：表格走 stdout 给人读，问题走 stderr 给闸门读，两者不在一个流里抢版面。
// **不改退出码**——本工具是诊断器，不是闸门；会话可能本来就没有这段（如观察模式无成本行）。
// 但绝不能沉默：沉默的零已经被读成「不花钱」三次了。
const warn = (label, list, why) => {
  if (!list.length) return
  console.error(`\n⚠ ${label} ${list.length} 项：${list.map((r) => r.item).join(' / ')}`)
  for (const w of why) if (w) console.error(`  ${w}`)
}
warn('段缺失（锚点一处都没找到）', seg.missing, [
  '  读成「这段不花钱」是最常见的误读：0 与「没量到」在这里不是一回事。',
  '  先确认注入块还在不在——锚点随文案换过三次（10-24 精简 / 11-20 搬到 system / 11-26 决策下架）。',
])
warn('结束锚点失效（起得来、收不住）', seg.broken, [
  '  开始锚点还在、结束锚点没了：量出来的长度会截到语料末尾或干脆为 0。',
  '  改锚点，别改判据——判据是「量到才给数」。',
])
warn('段重复出现（只量了第一处）', seg.duplicated, [
  '  同一段被注入两遍：总量会少算后几处，前缀也因此多付了一份钱。',
])
