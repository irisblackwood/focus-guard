#!/usr/bin/env node
/**
 * 回收站反查（tools/recycle-audit.mjs，2026-12-07）
 *
 * 回答两个问题，只回答这两个：
 *   ① 工作区里的删除，最后有多少落在回收站里、是哪一类东西；
 *   ② 走的是哪条通道。
 *
 * **第二个问题的答案永远是「Shell 回收通道」**，因为判据是格式事实：`$I` 记录只有
 * Shell 的删除接口（`IFileOperation`/`SHFileOperation`）会写，`rd`、`del`、
 * `DeleteFileW`、`RemoveDirectoryW` 一个字节都不会留。所以「是 rd 还是 Shell API」
 * 这个问法本身有答案：**能在这里看见的，就必然是 Shell 那条路**。
 *
 * 反过来也成立且更有用：如果某个目录被删了却查不到 `$I`，那就是真的直删，
 * 没有经过沙箱。这正是 `%TEMP%` 与工作区的差别（2026-12-07 实测）。
 *
 * 给不出的：**是谁删的**。`$I` 里没有进程信息。这里只按路径归类（夹具 / 私有面 /
 * 副本 / 其他），标的是来源，不是凶手。
 *
 * 用法：
 *   node packages/core/tools/recycle-audit.mjs                 # 当前仓库
 *   node packages/core/tools/recycle-audit.mjs --top 5 --json
 *   node packages/core/tools/recycle-audit.mjs --strict        # 工作区内有残留 → exit 1
 *   node packages/core/tools/recycle-audit.mjs --purge         # 预演：会清哪些（只认沙箱/临时区）
 *   node packages/core/tools/recycle-audit.mjs --purge --yes   # 真清
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseRecycleInfo, summarizeRecycle } from './lib/recycle-info.mjs'
import { systemTempRoot } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'

const argv = process.argv.slice(2)
const AS_JSON = argv.includes('--json')
const STRICT = argv.includes('--strict')
const PURGE = argv.includes('--purge')
const YES = argv.includes('--yes')
const arg = (flag, dflt) => {
  const i = argv.indexOf(flag)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt
}
const WORKSPACE = resolve(arg('--workspace', process.cwd()))
const TOP = Number(arg('--top', 10))

/** 工作区在哪个盘：`E:\DSH\x` → `E:`。跨盘的工作区不处理，如实报。 */
function driveOf(p) {
  const m = /^([A-Za-z]):/.exec(p)
  return m ? `${m[1].toUpperCase()}:` : ''
}

/**
 * 扫该盘的回收站。每个用户一个 SID 子目录，别人的目录多半读不了——
 * 读不了就跳过，**不把它当成「没有」**，所以返回 skipped 计数。
 */
function scan(drive) {
  const root = join(`${drive}\\`, '$Recycle.Bin')
  const entries = []
  let skipped = 0
  let bins = []
  try {
    bins = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())
  } catch {
    return { entries, skipped: 0, bins: 0, error: `读不到 ${root}` }
  }
  for (const dir of bins) {
    const bin = join(root, dir.name)
    let names = []
    try {
      names = readdirSync(bin)
    } catch {
      skipped++
      continue
    }
    for (const name of names) {
      if (!name.startsWith('$I')) continue
      const file = join(bin, name)
      try {
        // `$I` 恒为几百字节；异常大的一律不看，免得读到别人的大文件
        if (statSync(file).size > 4096) continue
        const info = parseRecycleInfo(readFileSync(file))
        // `$R` 是同目录下的载荷（数据本体），删的时候必须与 `$I` 成对处理
        if (info) entries.push({ ...info, iFile: file, rFile: join(bin, `$R${name.slice(2)}`) })
      } catch {
        skipped++
      }
    }
  }
  return { entries, skipped, bins: bins.length }
}

function fmtTime(ms) {
  if (!ms) return '—'
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function fmtBytes(n) {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 ** 2).toFixed(1)} MB`
}

const drive = driveOf(WORKSPACE)
if (!drive) {
  console.error(`工作区不在盘符路径上，无法定位回收站：${WORKSPACE}`)
  process.exit(2)
}

const { entries, skipped, bins, error } = scan(drive)
const sum = summarizeRecycle(entries, WORKSPACE)

/**
 * 只许清「抽样沙箱」与「本仓临时区」底下的条目（2026-12-07）。
 *
 * 判据是**原路径**，不是大小也不是时间：这两处以外的东西一条都不碰——用户自己扔进
 * 回收站的文件，凭什么被这个工具处理。`--purge` 单独跑是预演，加 `--yes` 才真删。
 *
 * 沙箱那一条按**名字前缀**认：`tempDir()` / `systemTempDir()` 造的都是 `fg-t-…`，
 * 落点在系统临时根下。根从 `temp.mjs` 借（`systemTempRoot()`）——本文件不自己碰
 * `tmpdir()`，那是 `tmp-hygiene` 判据点名的形态，而这里只是比字符串、不造目录。
 */
const PURGE_PREFIXES = [
  `${join(systemTempRoot(), 'fg-t-').replace(/\\/g, '/')}`,
  `${join(WORKSPACE, '.focus-guard', 'tmp').replace(/\\/g, '/')}/`,
]
const underSandbox = (p) => PURGE_PREFIXES.some((pre) => p.startsWith(pre))

if (PURGE) {
  const targets = entries.filter((e) => underSandbox(e.path))
  const bytes = targets.reduce((s, e) => s + (e.size || 0), 0)
  if (!targets.length) {
    console.log('没有需要清理的条目：回收站里没有落在沙箱 / 本仓临时区下的记录。')
    process.exit(0)
  }
  if (!YES) {
    console.log(`将清理 ${targets.length} 条（${fmtBytes(bytes)}）——原路径都在抽样沙箱或本仓临时区下。`)
    console.log('这是预演，加 --yes 才真删。')
    for (const t of targets.slice(0, TOP)) console.log(`  ${fmtTime(t.deletedAt)}  ${t.path}`)
    process.exit(0)
  }
  let ok = 0
  let bad = 0
  for (const t of targets) {
    // 走统一删除入口（`core/delete.mjs` 的 `remove`），不自己 `unlinkSync`/`rmSync`：
    // 本仓的判据是「删除只有一个入口」，理由与别处一样——判据分散就会各说一套。
    const a = remove(t.iFile)
    const b = remove(t.rFile, { recursive: true, force: true })
    if (a.ok && b.ok) ok++
    else bad++
  }
  console.log(`已清理 ${ok} 条，失败 ${bad} 条。`)
  process.exit(bad ? 1 : 0)
}

if (AS_JSON) {
  console.log(
    JSON.stringify(
      { drive, bins, skipped, error: error || null, ...sum, rows: sum.rows.slice(0, TOP * 10) },
      null,
      2,
    ),
  )
  process.exit(STRICT && sum.inWorkspace > 0 ? 1 : 0)
}

console.log(`回收站（${drive}）共 ${sum.total} 条${error ? `　⚠ ${error}` : ''}${skipped ? `　（${skipped} 条读不了，未计入）` : ''}`)
console.log(`其中落在本工作区：${sum.inWorkspace} 条，${fmtBytes(sum.bytes)}`)
console.log('')
console.log('通道：Shell 回收（能读到 $I 就是这个结论——rd / del / DeleteFile 不产生 $I 记录）')
console.log('')
console.log('类别'.padEnd(24) + '条数'.padStart(8) + '体积'.padStart(12) + '  最早 → 最晚')
for (const g of sum.groups) {
  console.log(
    `${g.label.padEnd(22)}${String(g.count).padStart(8)}${fmtBytes(g.bytes).padStart(12)}  ${fmtTime(g.firstAt)} → ${fmtTime(g.lastAt)}`,
  )
}

if (sum.rows.length) {
  console.log(`\n工作区内最近 ${Math.min(TOP, sum.rows.length)} 条：`)
  for (const r of sum.rows.slice(0, TOP)) {
    console.log(`  ${fmtTime(r.deletedAt)}  ${r.label.padEnd(12)} ${r.rel}`)
  }
  console.log('\n怎么读：类别按**路径**判，标的是「谁造的」，不是「谁删的」——$I 里没有进程信息。')
  console.log('要停掉这类记录，唯一有效的做法是别把临时产物造在工作区里（工作区内的删除会被转交给 Shell）。')
}

process.exit(STRICT && sum.inWorkspace > 0 ? 1 : 0)
