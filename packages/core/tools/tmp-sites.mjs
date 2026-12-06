#!/usr/bin/env node
/**
 * 临时资源调用点清单（2026-12-05）
 *
 * 要回答的问题：**谁会产生临时文件**，以及它现在是哪一版。
 *
 * 反查一个 `fg-t-materializeClient-284292-…` 时，要能从名字里的函数名与哈希
 * 找回「哪一行代码、哪个模块」。实时读源码能做，但每查一个名字就扫一遍仓，
 * 而 `--all` 一次问几十个。所以把这份答案**预先算好存起来**，反查直接读。
 *
 * 清单里每个文件记三样：
 *   · `hash`  —— 文件内容前 6 位，与临时文件名里那段同源。**对不上就是清单过期**。
 *   · `sites` —— 该文件里每个 `tempDir(...)` / `tempFile(...)` 的行号、函数名、tag。
 *   · `module`—— 目录段（`tools` / `tests` / `src/core`），反查输出直接用。
 *
 * 过期不静默：反查发现 hash 对不上会回退实时推断并提示跑 `--sync`。
 * 清单是加速器，不是真相——真相永远在源码里。
 *
 * 用法：
 *   node packages/core/tools/tmp-sites.mjs --sync     # 重算并写入 <stateDir>/tmp-sites.json
 *   node packages/core/tools/tmp-sites.mjs --check    # 只校验：哪些文件变了
 *   node packages/core/tools/tmp-sites.mjs            # 打印清单摘要
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { stateDir } from '../src/core/tempPath.mjs'
import { fileHash } from '../src/core/tempName.mjs'
import { enclosingFunction, moduleOf } from './lib/site-locate.mjs'

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ROOTS = ['src', 'tools', 'tests']
const SKIP = new Set(['node_modules', '.git', 'dist'])
/** 只认**调用点**：`tempDir('x')` / `tempFile('x','log')`，tag 必须是字面量。 */
const CALL = /temp(?:Dir|File)\(\s*['"]([A-Za-z0-9_-]+)['"]/

export const LEDGER_NAME = 'tmp-sites.json'

function walk(dir, out = []) {
  let names
  try {
    names = readdirSync(dir)
  } catch {
    return out
  }
  for (const n of names) {
    if (SKIP.has(n)) continue
    const p = join(dir, n)
    let st
    try {
      st = statSync(p)
    } catch {
      continue
    }
    if (st.isDirectory()) walk(p, out)
    else if (n.endsWith('.mjs')) out.push(p)
  }
  return out
}

/** 扫一遍源码树，返回清单对象。 */
export function scan() {
  const files = {}
  let total = 0
  for (const root of ROOTS) {
    for (const abs of walk(join(PKG, root))) {
      const rel = relative(PKG, abs).replace(/\\/g, '/')
      const lines = readFileSync(abs, 'utf8').split('\n')
      const sites = []
      lines.forEach((ln, i) => {
        if (/^\s*(\*|\/\/)/.test(ln)) return // 注释里的反例不算
        const m = ln.match(CALL)
        if (!m) return
        const at = `${rel}:${i + 1}`
        sites.push({ line: i + 1, fn: enclosingFunction(at, PKG), tag: m[1] })
      })
      if (!sites.length) continue
      total += sites.length
      files[rel] = { hash: fileHash(`${rel}:1`), module: moduleOf(rel), sites }
    }
  }
  return { v: 1, at: new Date().toISOString(), tz: process.env.TZ || '', total, files }
}

/** 清单路径。放 `stateDir()` 根：它是过程记录，要活过产物本身。 */
export function ledgerPath() {
  return join(stateDir(), LEDGER_NAME)
}

/** 读清单；不存在或坏掉返回 null（反查回退实时推断，不因此失败）。 */
export function readSites() {
  try {
    return JSON.parse(readFileSync(ledgerPath(), 'utf8'))
  } catch {
    return null
  }
}

const argv = process.argv.slice(2)
const wantSync = argv.includes('--sync')
const wantCheck = argv.includes('--check')

if (wantSync) {
  const data = scan()
  writeFileSync(ledgerPath(), JSON.stringify(data, null, 2) + '\n')
  console.log(`[tmp-sites] 已写入 ${ledgerPath()}`)
  console.log(`[tmp-sites] ${Object.keys(data.files).length} 个文件 / ${data.total} 个调用点`)
} else if (wantCheck) {
  const data = readSites()
  if (!data) {
    console.error('[tmp-sites] 没有清单，先跑 --sync')
    process.exit(1)
  }
  const stale = []
  for (const [file, rec] of Object.entries(data.files || {})) {
    const now = fileHash(`${file}:1`)
    if (now !== rec.hash) stale.push(`${file}  ${rec.hash} → ${now || '(读不到)'}`)
  }
  if (stale.length) {
    console.error(`[tmp-sites] 清单过期 ${stale.length} 个文件（代码改了，跑 --sync 重算）：`)
    for (const s of stale) console.error(`  ${s}`)
    process.exit(1)
  }
  console.log(`[tmp-sites] 清单与源码一致（${Object.keys(data.files || {}).length} 个文件）`)
} else {
  const data = readSites()
  if (!data) {
    console.log('[tmp-sites] 还没有清单。跑 --sync 生成。')
    process.exit(0)
  }
  console.log(`[tmp-sites] ${data.at}  ${Object.keys(data.files || {}).length} 个文件 / ${data.total} 个调用点`)
  const byModule = {}
  for (const rec of Object.values(data.files || {})) byModule[rec.module] = (byModule[rec.module] || 0) + rec.sites.length
  for (const [k, v] of Object.entries(byModule).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(v).padStart(4)}  ${k || '(未知)'}`)
  }
}
