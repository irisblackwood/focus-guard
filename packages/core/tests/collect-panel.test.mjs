/**
 * `collect-panel` 的成对用例（2026-12-07，3.5.6 · A 组第 10 条）。
 *
 * 判据：面板文件缺失必须报；纯函数入参出参可断言。
 *
 * 计划里那句「生成器类只测**纯函数部分**，不测终端输出」在这里落地的方式是：
 * 算术全部抽进 `lib/panel-core.mjs`，用例只喂数字、只比数字。
 * 排版（表头、对齐、`⚠` 标记）一概不测——它一改就红，而红的不是行为。
 *
 * 顺带钉住「0 与没有」这条老规矩：`fmt(0)` 是 `0`，`fmt(null)` 是 `—`。
 * 两者同形过一次（面板抄漏一项，报表显示 0，读起来像「这一轮零成本」）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'
import { fmt, isPeak, median, summarize } from '../tools/lib/panel-core.mjs'

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/collect-panel.mjs')

test('命中率与成本按价目表复算，三列之和不等时要点出来', () => {
  const r = summarize(
    [
      // 周二 10:00 北京 = 峰时
      { run: 1, at: '2026-12-08T10:00:00+08:00', total: 1000, uncached: 200, cacheRead: 800, output: 0 },
      // 三列之和 700 ≠ total 999：面板抄错或口径变了，必须标
      { run: 2, at: '2026-12-08T23:00:00+08:00', total: 999, uncached: 200, cacheRead: 500, output: 0 },
    ],
    { usdCny: 7 },
  )
  const [a, b] = r.runs
  assert.equal(a.peak, true)
  assert.equal(a.hitRate, 80, '命中率 = 缓存读取/(缓存读取+未缓存)')
  assert.equal(a.sumMatches, true)
  assert.equal(b.sumMatches, false, '求和不等要标出来')
  // 峰时价目（PRICE_PEAK）：800×0.006 + 200×0.3 = 4.8 + 60 → /1e6 USD；再乘汇率 7
  assert.equal(a.cost, Number(((800 * 0.006 + 200 * 0.3) / 1e6).toFixed(12)))
  assert.equal(a.costCNY, Number((a.cost * 7).toFixed(6)))
  assert.equal(r.note.includes('样本不足'), true, 'n<5 不得当结论')
})

test('中位数：偶数个取中间两数均值；全无可比数时给 null 而不是 0', () => {
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([4, 1, 3, 2]), 2.5)
  assert.equal(median([]), null)
  assert.equal(median([null, undefined, NaN]), null, '全是缺值 = 没有，不是零')
})

test('峰谷判定：工作日两个时段为峰，周末与午休不是', () => {
  assert.equal(isPeak('2026-12-08T10:00:00+08:00'), true, '周二 10:00')
  assert.equal(isPeak('2026-12-08T12:30:00+08:00'), false, '12:30 已过峰')
  assert.equal(isPeak('2026-12-08T15:00:00+08:00'), true, '周二 15:00')
  assert.equal(isPeak('2026-12-12T10:00:00+08:00'), false, '周六不算峰')
})

test('fmt：0 是 0，缺值是 —', () => {
  assert.equal(fmt(0), '0')
  assert.equal(fmt(null), '—')
  assert.equal(fmt(undefined), '—')
})

test('面板文件缺失 → 非零退出并给用法，不许静默出空表', () => {
  const dir = tempDir('panel')
  const r = spawnSync('node', [TOOL, join(dir, '没有这份.json')], {
    encoding: 'utf8',
    env: { ...process.env, FG_SESSIONS_DIR: dir },
  })
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 2, `缺输入必须报，不能出空表：${r.stdout}`)
  assert.match(r.stderr, /用法/)
})
