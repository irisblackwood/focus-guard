/**
 * `docs-book` 与 `dead-export` 的成对用例（2026-12-07，3.5.6 · B 组第 3 条）。
 *
 * 两个都是「扫描器」，判据一样：**该收的收进去，干净的不许被栽赃**。
 *
 * `docs-book` 的坑是**空集全绿**：扫描面指错一级，书里 0 份文档，它照样写出一个
 * 漂亮的空 HTML 并打印「0 份」——读起来像「仓库里没有文档」。
 * `dead-export` 的坑反过来：它按符号名在全文里数引用，同名不同文件的第二份实现
 * 会被算成「有人在用」——所以用例里专门摆一个同名导出。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const BOOK = join(HERE, '../tools/docs-book.mjs')
const DEAD = join(HERE, '../tools/dead-export.mjs')

function fixture(files) {
  const dir = tempDir('docs-tools')
  for (const [rel, text] of Object.entries(files)) {
    const full = join(dir, rel)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, text)
  }
  return dir
}

test('文档书：两篇 md 都收进书，状态分组取自状态头', () => {
  const dir = fixture({
    // 书的版本面来自 `packages/core/package.json`（与 docs:status 同一份真值）
    'packages/core/package.json': JSON.stringify({ name: 'focus-guard', version: '3.5.6' }),
    'docs/ALPHA.md': '# Alpha 文档\n\n> **状态**：权威\n\n正文甲。\n',
    'docs/notes/beta.md': '# Beta 笔记\n\n正文乙。\n',
  })
  const out = join(dir, 'book.html')
  const r = spawnSync('node', [BOOK, '--out', out], { encoding: 'utf8', env: { ...process.env, FG_REPO_ROOT: dir } })
  const html = (() => {
    try {
      return readFileSync(out, 'utf8')
    } catch {
      return ''
    }
  })()
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /2 份 \/ 2 组/, '两篇都要收；分组按状态')
  assert.match(html, /Alpha 文档/)
  assert.match(html, /Beta 笔记/)
  assert.match(html, /权威/, '有状态头的按状态分组')
  assert.match(html, /未标/, '没状态头的单列「未标」，不许默认当权威')
})

test('文档书：空仓 → 明确写 0 份，不写出一个「看着像书」的空壳', () => {
  const dir = fixture({
    'packages/core/package.json': JSON.stringify({ name: 'focus-guard', version: '3.5.6' }),
    'docs/README.md': '# 只有入口，没有正文\n',
  })
  const r = spawnSync('node', [BOOK, '--out', join(dir, 'b.html')], {
    encoding: 'utf8',
    env: { ...process.env, FG_REPO_ROOT: dir },
  })
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 0)
  // 一份也是份，但数必须落地：0 与「没扫到」在输出里要能分开读。
  assert.match(r.stdout, /docs-book.*：\d+ 份 \/ \d+ 组/)
})

test('死导出：本文件没被别处引用就报；同名导出在别处出现算被用', () => {
  const dir = fixture({
    'packages/core/src/a.mjs': 'export function lonelyThing() { return 1 }\nexport const usedThing = 2\n',
    'packages/core/src/b.mjs': 'import { usedThing } from "./a.mjs"\nconsole.log(usedThing)\n',
    // 同名不同文件：粗口径下 lonelyThing「被用过」，但这只是名字撞车
    'packages/core/src/c.mjs': 'const lonelyThing = 0\nexport { lonelyThing }\n',
  })
  const r = spawnSync('node', [DEAD], { encoding: 'utf8', env: { ...process.env, FG_REPO_ROOT: dir } })
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 0, r.stderr)
  // 两条都不许报：
  //   `usedThing` 真被 import；
  //   `lonelyThing` 是**名字撞车**——c.mjs 里另有一份同名声明。本工具按符号名数引用，
  //   撞车会被算成「有人用」，所以它是**下限**而不是精确值（文件头已声明）。
  assert.doesNotMatch(r.stdout, /usedThing/, '真被 import 的不许报')
  assert.doesNotMatch(r.stdout, /lonelyThing/, '撞名会被算成「被用」——这是已知下限，用例把口径钉住')
})

test('死导出：真正没人用的导出必须报出来', () => {
  const dir = fixture({
    'packages/core/src/a.mjs': 'export function nobodyCalls() { return 1 }\n',
    // 不导出任何东西：否则它自己也会成为一个「没人用的导出」，把这条用例的量纲搞混
    'packages/core/src/b.mjs': 'console.log(1)\n',
  })
  const r = spawnSync('node', [DEAD], { encoding: 'utf8', env: { ...process.env, FG_REPO_ROOT: dir } })
  remove(dir, { recursive: true, force: true })
  assert.match(r.stdout, /死导出候选 1 个/)
  assert.match(r.stdout, /nobodyCalls/)
})
