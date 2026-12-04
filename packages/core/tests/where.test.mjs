import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { escapeRe, lineAt, lineOf, linesOf, locate, renderFinding, sourceLine, where } from '../tools/lib/where.mjs'
import { checkModuleCoverage, checkModuleIds } from '../tools/lib/modules.mjs'

/**
 * 定位器自己也要被定位。
 *
 * 这几条钉的是「报点是否可信」：行号差一位，人跳到隔壁那行；行号假成 1，
 * 人跳到文件开头再自己找——两者都比「没有行号」更费时，而且会训练人不再看报点。
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

const SAMPLE = ['const a = 1', '// needle 在注释里', "const b = 'needle'", '', 'tail'].join('\n')

test('行号是 1-based，与 grep -n 一致', () => {
  assert.equal(lineOf(SAMPLE, 'const a'), 1)
  assert.equal(lineOf(SAMPLE, "const b"), 3)
  assert.equal(lineAt(SAMPLE, 0), 1)
})

test('找不到返回 0，不返回 1——假行号比没有行号更糟', () => {
  assert.equal(lineOf(SAMPLE, '不存在的串'), 0)
  assert.equal(lineOf('', 'x'), 0)
  assert.equal(lineOf(null, 'x'), 0)
})

test('同一行出现多次只算一次，跨行才计入', () => {
  assert.deepEqual(linesOf(SAMPLE, 'needle'), [2, 3])
  assert.deepEqual(linesOf(SAMPLE, /needle/g), [2, 3])
})

test('渲染时行号未知只给文件名，不输出 :0 也不补 :1', () => {
  assert.equal(where('a/b.mjs', 12), 'a/b.mjs:12')
  assert.equal(where('a/b.mjs', 0), 'a/b.mjs')
  assert.equal(where('a\\b.mjs', 0), 'a/b.mjs', 'Windows 分隔符统一成正斜杠')
})

test('原文预览去掉缩进并在超长处截断', () => {
  assert.equal(sourceLine(SAMPLE, 2), '// needle 在注释里')
  assert.equal(sourceLine(SAMPLE, 99), '')
  const long = `      ${'x'.repeat(200)}`
  const shown = sourceLine(long, 1)
  assert.ok(shown.length <= 121 && shown.endsWith('…'), `应截断：${shown.length}`)
})

test('正则转义：版本号的点号不能当通配符', () => {
  const text = '"version": "3x5y4"'
  assert.equal(lineOf(text, new RegExp(`"version"\\s*:\\s*"${escapeRe('3.5.4')}"`)), 0, '未转义的 . 会匹配 x/y')
  assert.equal(lineOf('"version": "3.5.4"', new RegExp(`"version"\\s*:\\s*"${escapeRe('3.5.4')}"`)), 1)
})

test('locate 一次给齐文件、行号、原文', () => {
  const hit = locate('m.mjs', SAMPLE, 'const b')
  assert.equal(hit.line, 3)
  assert.match(hit.src, /const b/)
})

test('renderFinding 与既有输出格式一致，withSource 时多一行原文', () => {
  const f = { file: 'CHANGELOG.md', line: 3, rule: 'x-rule', detail: '说明' }
  assert.equal(renderFinding(f), 'CHANGELOG.md:3\t[x-rule] 说明')
  assert.equal(renderFinding({ ...f, rule: undefined, kind: 'y' }), 'CHANGELOG.md:3\t[y] 说明', 'smells 用 kind')
  // 夹具路径不存在时读不到原文，只给一行——定位失败不该让闸门自己崩
  assert.equal(renderFinding(f, { root: '/nonexistent', withSource: true }), 'CHANGELOG.md:3\t[x-rule] 说明')
})

test('模块台账的报点指到清单里那一行，不是第 1 行', () => {
  // 重复 id：要报的是**后来那条**，跳过去才看得到是哪个重复了
  const dup = checkModuleIds(ROOT, [
    { id: 'adapters', name: '甲' },
    { id: 'adapters', name: '乙' },
  ])
  assert.equal(dup.length, 1)
  assert.ok(dup[0].line > 1, `应指到 id 那一行，实际 ${dup[0].line}`)
  // 清单拆两册后，报点跟着 id 走：指到的那一行必须真写着这个 id，而不是固定说 list 文件
  const written = readFileSync(join(ROOT, dup[0].file), 'utf8').split('\n')[dup[0].line - 1]
  assert.match(written, /id: 'adapters'/, `报点 ${dup[0].file}:${dup[0].line} 得真的写着 adapters`)

  // 谁都不认领：病灶是"清单里少一条"，指回数组声明行是对的，同样不能是 1
  const unowned = checkModuleCoverage(ROOT, [])
  assert.equal(unowned.length, 1)
  assert.ok(unowned[0].line > 1, `应指到 MODULES 声明行，实际 ${unowned[0].line}`)
})
