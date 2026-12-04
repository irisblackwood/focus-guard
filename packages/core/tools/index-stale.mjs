#!/usr/bin/env node
/**
 * 索引落后检查（tools/index-stale.mjs，2026-11-29）
 *
 * 问题：仓里有四份索引，各自会落后，而**没有一条闸问过「索引落后于源了吗」**。
 * 实测代价——`knowledge.json` 停在 10-31，29 天无人发现；另一份积木索引被取代后
 * 同样 29 天无人发现，因为它连读者都没有。`--check` 那种闸只答「索引和源**一致**吗」，
 * 前提是人先想起来跑它；这里答的是「**该跑了吧**」，不需要人先想起来。
 *
 * ## 判据：产物 mtime 是否早于任一源文件 mtime
 *
 * 不用索引内部的 `generated` 字段，因为四份格式不同（有 JSON 有 Markdown，
 * 有的字段叫 `generated` 有的叫 `updatedAt` 有的没有）。**文件 mtime 是它们唯一的共性**。
 *
 * 目录取**递归文件**的最新 mtime，不看目录自身——否则在同目录里删一个无关文件
 * 也会被判落后（2026-11-29 归档 `library/index.json` 时正好踩到这一条）。
 *
 * ## 三种不测的情况
 *
 *   - 产物不存在：私有面没生成（新克隆、没跑过重建）。跳过，不算落后——
 *     逼一条从没生成过的索引「落后」只会让人学会忽略红。
 *   - 源全不存在：同上，跳过。
 *   - `sources: null`：手写件（`docs/INDEX.md`），没有「源」这个概念，
 *     覆盖性由它自己的闸守。
 *
 * ## `--fix`：先治，再判
 *
 * 索引落后不是「人做错了什么」，是**时间流逝**：`AUDIT.log` 每次工具调用都在长，
 * 脑索引一分钟就可能落后。让每个提交都因此红一次，换来的是「学会忽略这条红」。
 * `--fix` 跑一遍登记表里的 `rebuild`，再重新判；重建本身失败才报错。
 * 闸门跑的是 `--fix`，`index:stale:check` 留给「只想问一句」的场合。
 *
 * 退出码：0 全部不落后（或在 `--fix` 下已治好）/ 1 有落后 / 2 登记表为空（表坏了，不是索引坏了）
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { INDEXES } from './lib/index-registry.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

/** `MM-DD HH:mm`，只用于输出，不参与比较。 */
const fmt = (ms) => {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 人类可读的落后时长。不到 1 小时说分钟，否则说小时/天。 */
const span = (ms) => {
  if (ms < 3600e3) return `${Math.max(1, Math.round(ms / 60e3))} 分钟`
  if (ms < 86400e3) return `${Math.round(ms / 3600e3)} 小时`
  return `${Math.round(ms / 86400e3)} 天`
}

/**
 * 目标（文件或目录）里最新的文件 mtime。
 *
 * `skip` 是产物自身的绝对路径——`blocks` 的产物就住在它自己的源目录里，
 * 不排掉它会永远「零落后」。`test` 是文件名过滤，用来排除同目录的兄弟产物。
 */
function newestMtime(target, skip, test) {
  if (!existsSync(target)) return null
  let st
  try {
    st = statSync(target)
  } catch {
    return null
  }
  if (st.isFile()) {
    if (resolve(target) === skip) return null
    if (test && !test.test(basename(target))) return null
    return st.mtimeMs
  }
  let newest = null
  for (const d of readdirSync(target, { withFileTypes: true })) {
    const m = newestMtime(join(target, d.name), skip, test)
    if (m !== null && (newest === null || m > newest)) newest = m
  }
  return newest
}

/** 单份索引 → `{ id, state, ... }`。state 见文件头三种不测 + fresh / stale。 */
export function checkIndex(entry) {
  if (!existsSync(entry.path)) return { id: entry.id, state: 'absent' }
  if (!entry.sources) return { id: entry.id, state: 'hand', gate: entry.gate }
  const idxT = statSync(entry.path).mtimeMs
  const skip = resolve(entry.path)
  let srcT = null
  for (const s of entry.sources) {
    const { dir, test } = typeof s === 'string' ? { dir: s, test: null } : s
    const m = newestMtime(dir, skip, test)
    if (m !== null && (srcT === null || m > srcT)) srcT = m
  }
  if (srcT === null) return { id: entry.id, state: 'no-source' }
  if (idxT >= srcT) return { id: entry.id, state: 'fresh' }
  return { id: entry.id, state: 'stale', idxT, srcT, lag: srcT - idxT }
}

const LABEL = {
  fresh: '零落后',
  absent: '未生成，跳过',
  'no-source': '源不存在，跳过',
}

/** 按登记表重建落后的几份；返回真重建了几份。 */
function repair(stale) {
  let ran = 0
  for (const r of stale) {
    if (!r.entry.rebuild) continue
    const p = spawnSync(r.entry.rebuild, { cwd: ROOT, shell: true, encoding: 'utf8' })
    if (p.status === 0) {
      console.log(`[index-stale] 已重建 ${r.id}（${r.entry.rebuild}）`)
      ran++
    } else {
      console.error(`[index-stale] 重建 ${r.id} 失败（退出 ${p.status}）：${String(p.stderr || '').trim().slice(0, 160)}`)
    }
  }
  return ran
}

function main() {
  const fix = process.argv.includes('--fix')
  if (!INDEXES.length) {
    console.error('[index-stale] 登记表是空的——表坏了，不是索引坏了')
    process.exit(2)
  }
  const scan = () => INDEXES.map((e) => ({ entry: e, ...checkIndex(e) }))
  let rows = scan()
  let stale = rows.filter((r) => r.state === 'stale')
  if (fix && stale.length && repair(stale)) {
    rows = scan()
    stale = rows.filter((r) => r.state === 'stale')
  }

  for (const r of rows) {
    const head = `[index-stale] ${r.id.padEnd(10)} ${r.entry.path}`
    if (r.state === 'stale') {
      console.log(`${head}  落后 ${span(r.lag)}（索 ${fmt(r.idxT)} / 源 ${fmt(r.srcT)}）`)
      if (r.entry.rebuild) console.log(`               → 重建：${r.entry.rebuild}`)
    } else if (r.state === 'hand') {
      console.log(`${head}  手写，由 ${r.gate || '（无闸）'} 覆盖`)
    } else {
      console.log(`${head}  ${LABEL[r.state]}`)
    }
  }

  const timed = rows.filter((r) => r.state !== 'hand').length
  console.log(`[index-stale] ${rows.length} 份登记：${timed} 份测时间，${rows.length - timed} 份手写`)
  if (stale.length) {
    console.error(`[index-stale] ${stale.length} 份落后于源`)
    process.exit(1)
  }
}

if (process.argv[1] && process.argv[1].endsWith('index-stale.mjs')) main()
