#!/usr/bin/env node
/**
 * 文件头盖层标签（tools/layer-stamp.mjs，2026-12-07）
 *
 * 谁是谁的唯一真源是 `lib/layers.mjs`，本文件只做「把查表结果写进文件头」这一件事。
 * 判据不在这里——`tests/layer-header.test.mjs` 才是红的那个。工具与判据分开，
 * 是因为工具会写文件、判据只读；混在一起就成了「自己给自己发合格证」。
 *
 * 用法：
 *   node packages/core/tools/layer-stamp.mjs            # 盖上/校正，打印改动
 *   node packages/core/tools/layer-stamp.mjs --check    # 只读；该盖没盖、盖错了即 exit 1
 *   node packages/core/tools/layer-stamp.mjs --quiet    # 只打总数
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isCovered, layerOf, tagLineOf, tagText } from './lib/layers.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const argv = process.argv.slice(2)
const CHECK = argv.includes('--check')
const QUIET = argv.includes('--quiet')

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (e.endsWith('.mjs') || e.endsWith('.js')) out.push(p)
  }
  return out
}

const files = [
  ...walk(join(ROOT, 'packages/core/src')),
  ...walk(join(ROOT, 'packages/core/hooks')),
  ...walk(join(ROOT, 'packages/extended/bridges')),
]

const missing = []
const wrong = []
const unregistered = []
let stamped = 0

for (const abs of files) {
  const rel = relative(ROOT, abs).replace(/\\/g, '/')
  if (!isCovered(rel)) continue
  const want = tagText(layerOf(rel))
  const text = readFileSync(abs, 'utf8')
  const at = tagLineOf(text)

  if (want === null) {
    unregistered.push(rel)
    continue
  }
  if (at < 0) missing.push(rel)
  else if (text.split('\n')[at] !== `// @layer ${want}`) wrong.push(rel)
  else continue

  if (CHECK) continue

  const lines = text.split('\n')
  const tag = `// @layer ${want}`
  if (at >= 0) lines[at] = tag
  else {
    const head = lines[0] && lines[0].startsWith('#!') ? 1 : 0
    lines.splice(head, 0, tag)
  }
  writeFileSync(abs, lines.join('\n'))
  stamped += 1
}

const problems = [
  ...unregistered.map((r) => `${r}\n    未在 lib/layers.mjs 登记——新文件必须自己说明角色与位置`),
  ...missing.map((r) => `${r}\n    缺标签，应为「${tagText(layerOf(r))}」`),
  ...wrong.map((r) => `${r}\n    标签与查表不一致，应为「${tagText(layerOf(r))}」`),
]

if (CHECK) {
  if (problems.length) {
    console.log(`✗ ${problems.length} 个文件的层标签不合格：`)
    for (const p of problems) console.log(`  ${p}`)
    process.exit(1)
  }
  console.log(`✓ ${files.length} 个运行时文件层标签齐全且与查表一致`)
  process.exit(0)
}

// 写模式下 missing/wrong 已在上面就地改掉，还能剩下的只有「查表里没有」这一类。
if (unregistered.length) {
  console.log(`✗ ${unregistered.length} 个文件盖不了，得先在 lib/layers.mjs 里登记：`)
  for (const r of unregistered) console.log(`  ${r}`)
  process.exit(1)
}

if (QUIET) console.log(`stamped ${stamped}`)
else if (stamped) console.log(`✓ 写入/校正 ${stamped} 个文件头`)
else console.log('✓ 全部已是最新，未改动')
