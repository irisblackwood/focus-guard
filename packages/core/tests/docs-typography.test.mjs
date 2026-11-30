import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BOLD_MAX, CELL_MAX, checkDocTypography } from '../tools/lib/docs-typography.mjs'

/**
 * 判据自己也要能被判。这几条钉住的都是「数错」的形状——
 * 阈值错一位，闸门就从"挡住涂黑"变成"拦住正常写法"，或者反过来全放行。
 */

function run(md) {
  const root = mkdtempSync(join(tmpdir(), 'fg-typo-'))
  const abs = join(root, 'doc.md')
  writeFileSync(abs, md)
  return checkDocTypography(root, [abs]).map((f) => f.rule)
}

test('单元格超过上限才报，正好等于上限不报', () => {
  const cell = (n) => '| ' + '字'.repeat(n) + ' | 说明 |\n'
  const head = '| 列 | 说明 |\n|---|---|\n'
  assert.deepEqual(run(head + cell(CELL_MAX)), [])
  assert.deepEqual(run(head + cell(CELL_MAX + 1)), ['table-cell-long'])
})

test('量长度不数 URL：链接目标再长也不算进单元格', () => {
  // `[文字](http…)` 在屏幕上只显示"文字"。按字符数算，一条带长链接的短格
  // 会被判成超长格——这类假红会直接把人逼去抬阈值。
  const url = 'https://example.com/' + 'a'.repeat(300)
  const md = '| 列 | 说明 |\n|---|---|\n| [短]( ' + url + ' ) | 短 |\n'
  assert.deepEqual(run(md), [])
})

test('代码块里的表格与星号不算——那是字面内容', () => {
  const long = '字'.repeat(CELL_MAX + 10)
  const bold = '**' + '字'.repeat(BOLD_MAX + 10) + '**'
  const md = '```\n| ' + long + ' |\n' + bold + '\n```\n'
  assert.deepEqual(run(md), [])
})

test('加粗超过一行才报，一行放得下不报', () => {
  const bold = (n) => '**' + '字'.repeat(n) + '**\n'
  assert.deepEqual(run(bold(BOLD_MAX)), [])
  assert.deepEqual(run(bold(BOLD_MAX + 1)), ['bold-span-long'])
})

test('一行两处超长加粗报两条——判的是跨度，不是行', () => {
  const one = '**' + '字'.repeat(BOLD_MAX + 1) + '**'
  assert.equal(run(one + ' 中间 ' + one + '\n').length, 2)
})
