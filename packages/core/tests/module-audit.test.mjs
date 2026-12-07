/**
 * `module-audit` 的成对用例（2026-12-07，3.5.6 · A 组第 4 条）。
 *
 * 判据的落点要说清：计划表把「文件不属任何模块必须报」写在 `module-audit` 名下，
 * 而真正判这件事的是 `modules-audit`（`checkModuleCoverage`，用例见 `modules-audit.test.mjs`）。
 * 本文件量的是 `module-audit` 自己那条判据——**统计表里每行的数与源码对得上**：
 * 空 catch、TODO、console 各算各的，新文件自动进表（不靠白名单）。
 *
 * 为什么这也算「该报的必须报」：统计表是「哪块地方在腐烂」的唯一入口。
 * 一个空 catch 不计进去，那张表就成了装饰——数字好看，问题照旧。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/module-audit.mjs')

function fixture(files) {
  const dir = tempDir('module-audit')
  for (const [rel, text] of Object.entries(files)) {
    const full = join(dir, 'packages/core', rel)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, text)
  }
  return dir
}

const lineOf = (out, name) => out.split('\n').find((l) => l.includes(name)) || ''

test('空 catch / TODO / console 逐项计数，新文件自动进表', () => {
  const dir = fixture({
    'src/core/rot.mjs': [
      'export function f() {',
      '  try { return 1 } catch {} // TODO 补错处理',
      '}',
      'console.log("x")',
    ].join('\n'),
    'src/core/clean.mjs': 'export const a = 1\n',
  })
  const r = spawnSync('node', [TOOL], { encoding: 'utf8', env: { ...process.env, FG_REPO_ROOT: dir } })
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 0, r.stderr)

  const rot = lineOf(r.stdout, 'rot.mjs')
  // 列序：行 / 导出 / TODO / 空catch / console（行数按 `split('\n')` 算，尾换行也算一行）
  assert.match(rot, /rot\.mjs\s+4\s+1\s+1\s+1\s+1/, `腐烂项要逐项计数：${rot}`)
  const clean = lineOf(r.stdout, 'clean.mjs')
  assert.match(clean, /clean\.mjs\s+2\s+1\s+0\s+0\s+0/, `干净文件不许带数：${clean}`)
  assert.match(r.stdout, /合计 2 个文件/, '新文件自动进表——面板漏一整个文件比错一行更糟')
})

test('扫描面指错（空仓）→ 合计 0，不被读成「全仓干净」', () => {
  const dir = tempDir('module-audit-empty')
  const r = spawnSync('node', [TOOL], { encoding: 'utf8', env: { ...process.env, FG_REPO_ROOT: dir } })
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 0)
  // 这条不是「要求非零退出」：本工具是统计器。要求的是**把 0 说出来**，
  // 让人看得见扫描面是空的——而不是打印一张只有表头的表让人以为没问题。
  assert.match(r.stdout, /合计 0 个文件，0 行/)
})
