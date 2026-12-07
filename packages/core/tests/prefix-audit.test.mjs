/**
 * `prefix-audit` 的成对用例（2026-12-07，3.5.6 · A 组第 6 条）。
 *
 * 判据：**段缺失 / 段重复必须报**。
 *
 * 这条判据的来历值得写下来：这个工具曾三次把「没量到」打印成 `0 tok · 0%`——
 *   ① 10-24 注入块精简，旧锚点恒 -1；
 *   ② 11-20 注入从 user 消息搬到 system/message，只查 user 的两行双双归零；
 *   ③ 11-26 `决策：` 随 decisions 下架，卷宗段的**结束锚点**成了死链。
 * 三次都不是估算误差，是「沉默的零」被读成「这段不花钱」。
 *
 * 所以这里钉三件事：量不到 → `null` 且有原因；量得到 → 数与语料长度对得上；
 * 出现两次 → 报重复（`blockLen` 只量第一处，少算的是真金）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { segmentReport } from '../tools/lib/prefix-segments.mjs'

// 这个文件本身也要被读一遍：`prefix-audit` 的入口把分段交给上面那份 lib，
// 若哪天它又被抄回一份自带 blockLen，这条断言不会红——但 `smells` 的重复块会。
const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/prefix-audit.mjs')

test('段缺失 → missing 指名道姓，chars 给 null 而不是 0', () => {
  const r = segmentReport({ firstUserText: '<available_skills></available_skills>', sysCorpus: '' })
  const cost = r.rows.find((x) => x.key === 'cost')
  assert.equal(cost.chars, null, '没量到必须是 null：0 会被读成「这段不花钱」')
  assert.deepEqual(r.missing.map((x) => x.key).sort(), ['cost', 'fg-rules', 'fg-workspace'])
  // 反面：有的段不许被报成缺
  assert.equal(r.rows.find((x) => x.key === 'skills').chars, '<available_skills></available_skills>'.length)
})

test('结束锚点失效 → broken（起得来、收不住），不许悄悄截断', () => {
  const r = segmentReport({ firstUserText: '<available_skills>只有开头没有结尾' })
  const skills = r.rows.find((x) => x.key === 'skills')
  assert.equal(skills.chars, null)
  assert.equal(skills.seen, 1, '开始锚点是在的——所以这不是「缺段」而是「锚点失效」')
  assert.deepEqual(r.broken.map((x) => x.key), ['skills'])
})

test('同一段注入两遍 → duplicated；只量第一处也要说出来', () => {
  const once = '<available_skills>a</available_skills>'
  const twice = segmentReport({ firstUserText: `${once}\n${once}` })
  assert.deepEqual(twice.duplicated.map((x) => x.key), ['skills'], '注入两遍 = 前缀多付一份钱，必须报')
  assert.equal(segmentReport({ firstUserText: once }).duplicated.length, 0, '只注入一遍不许报')
})

test('卷宗段按空行收尾；找不到空行则量到语料末尾并标 approx', () => {
  const exact = segmentReport({ sysCorpus: '[FG-WORKSPACE] 约束：「npm publish」\\n\\n后面是别的' })
  const w = exact.rows.find((x) => x.key === 'fg-workspace')
  assert.equal(w.approx, false)
  assert.equal(w.chars, '[FG-WORKSPACE] 约束：「npm publish」\\n\\n'.length)

  const loose = segmentReport({ sysCorpus: '[FG-WORKSPACE] 只有这一行' })
  const w2 = loose.rows.find((x) => x.key === 'fg-workspace')
  assert.equal(w2.approx, true, '近似值必须自报近似，不能与精确值同形')
  assert.ok(w2.chars > 0)
})

test('工具入口把量法交给这份 lib——不许再抄回一份 blockLen', () => {
  const src = readFileSync(TOOL, 'utf8')
  assert.match(src, /prefix-segments\.mjs/, '分段只在 lib 里定义一次')
  assert.doesNotMatch(src, /function blockLen\(/, '自带一份 blockLen = 下一个锚点死链还会静默归零')
})
