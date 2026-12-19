/**
 * 打包面判据的成对用例（2026-12-08）
 *
 * 判据：`files` 漏配导致「包内文件的 import 指向包外」时必须报。
 *
 * 为什么成对：只测「该报的报」会养出见谁都报的工具；只测「干净的不报」会养出
 * 什么都不报的工具。两例缺一不可。
 *
 * 为什么值得单独立判据：这种漏配**不会让任何测试变红**——源码树里文件都在，
 * `npm run check` 全绿，只有用户装到的包里没有它。本地测不出来，线上就是
 * MODULE_NOT_FOUND。本仓 2026-12-08 真撞上一次（`changelog-head.mjs` 不在 files 里）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'
import { checkPackClosure, parsePackFiles } from '../tools/lib/pack-surface.mjs'

/** 造一个「a 引 b」的小包。 */
function makePair(dir) {
  mkdirSync(join(dir, 'src'), { recursive: true })
  writeFileSync(join(dir, 'src/a.mjs'), "import { x } from './b.mjs'\nexport const y = x\n")
  writeFileSync(join(dir, 'src/b.mjs'), 'export const x = 1\n')
}

test('pack-closure：包内文件引用了没被打进包里的模块 → 必须报', () => {
  const dir = tempDir('pack-closure-bad')
  try {
    makePair(dir)
    // 清单漏了 b.mjs —— 这就是 files 少写一条的样子
    const found = checkPackClosure(dir, {}, ['src/a.mjs'])
    assert.equal(found.length, 1, `应报 1 条，实际：${JSON.stringify(found)}`)
    assert.equal(found[0].rule, 'pack-closure')
    assert.match(found[0].detail, /b\.mjs/, '要指名缺的是哪个文件，不然人得自己翻')
    assert.match(found[0].detail, /src\/a\.mjs/, '也要说是谁引用的')
  } finally {
    remove(dir, { recursive: true, force: true })
  }
})

test('pack-closure：闭包齐 → 必须静默', () => {
  const dir = tempDir('pack-closure-ok')
  try {
    makePair(dir)
    assert.deepEqual(checkPackClosure(dir, {}, ['src/a.mjs', 'src/b.mjs']), [])
  } finally {
    remove(dir, { recursive: true, force: true })
  }
})

test('entry-not-packed：main 指向的文件不在包里 → 必须报', () => {
  const dir = tempDir('pack-entry')
  try {
    makePair(dir)
    const found = checkPackClosure(dir, { main: './src/index.js' }, ['src/a.mjs', 'src/b.mjs'])
    assert.equal(found.length, 1, `应报 1 条，实际：${JSON.stringify(found)}`)
    assert.equal(found[0].rule, 'entry-not-packed')
    assert.match(found[0].detail, /main/)
  } finally {
    remove(dir, { recursive: true, force: true })
  }
})

test('parsePackFiles：读不懂的输出抛错，不许静默返回空清单', () => {
  // 空清单会让「每个 import 都找不到」看起来像没问题——那是最坏的一种假绿。
  assert.throws(() => parsePackFiles('{}'), /files/)
  assert.throws(() => parsePackFiles('not json'), /JSON/)
  assert.deepEqual(parsePackFiles('[{"files":[{"path":"src/a.mjs"},{"path":"src\\\\b.mjs"}]}]'), [
    'src/a.mjs',
    'src/b.mjs',
  ])
})
