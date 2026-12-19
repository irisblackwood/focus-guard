#!/usr/bin/env node
/**
 * 全链编排（tools/check-chain.mjs，2026-12-05）
 *
 * 为什么要它：`check:inner` 原来是一条 `&&` 串。串行里最大的两段（全量 21s、eval 7s）
 * 互不相干，却要排队——全链 36s 里有 7 秒纯粹在等 eval 跑完。
 *
 * 顺序只有两处是语义要求，其余都是历史：
 *   1. `gate:fast` 必须最先——文件本身不成立时，不该先花 20 秒跑用例。
 *   2. `gate:slow` 必须最后且独占——它 `npm pack` 后装进真实 DSH profile，
 *      与别的段并跑会互相踩 profile。
 * 中间六段读的是同一棵树、各写各的临时目录（状态根按 sid/进程隔离），可以并发。
 *
 * 输出口径：每段完成打一行 `✓ 名字 1.2s`；失败时把该段**完整**输出打出来——
 * 失败清单本来就是「文件:行号 · 函数 · 原因」，这里不转述第二遍。
 * `FG_CHAIN_SERIAL=1` 退回串行（复现偶发红时用）。
 */
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const WIN = process.platform === 'win32'
const SERIAL = process.env.FG_CHAIN_SERIAL === '1'

/**
 * 真实环境判据：**回收站里属于本仓库的条目，跑前跑后必须一样多**（2026-12-05 立）。
 *
 * 为什么非要有这一条：`dispose()` 判「删没删掉」用的是 `existsSync(原路径)`，而宿主删除垫片
 * 干的事正是「让原路径消失」（挪进回收站）——两者在判据上完全同构，所以测试永远全绿。
 * 实测一轮全量能在 E: 回收站留 1800+ 条，而 1015 条断言一条都没红，因为**没人看那一半**。
 * 判据要能红，就得观测真东西：数一遍回收站。
 *
 * 口径：只数**本仓库路径**的条目（`$I` 元数据里记的原始路径以仓库根开头）。别人的删除、
 * 系统自己的回收，一概不算——宁可漏报，不许拿别人的东西判我们的红。
 * 非 Windows 返回 null（本判据跳过，不假装通过）。
 */
function trashOfOurs() {
  if (!WIN) return null
  const counts = new Map()
  const drives = new Set([(process.env.SystemDrive || 'C:').slice(0, 2), ROOT.slice(0, 2)])
  const prefix = ROOT.toLowerCase().replace(/\//g, '\\')
  for (const d of drives) {
    const bin = join(`${d}\\`, '$Recycle.Bin')
    let sids = []
    try { sids = readdirSync(bin) } catch { continue }
    for (const sid of sids) {
      let names = []
      try { names = readdirSync(join(bin, sid)) } catch { continue }
      for (const n of names) {
        if (!n.startsWith('$I')) continue
        try {
          const b = readFileSync(join(bin, sid, n))
          if (b.length < 28) continue
          // `$I` 布局：0-7 头、8-15 原大小、16-23 删除时间、24-27 名称长度，28 起才是 UTF-16 原路径。
          // 从 24 起解会多出 1 个杂字符（实测 `/E:\…`、`0E:\…`），按前缀匹配就全漏——第一次就是这么错的。
          const raw = b.toString('utf16le', 24).replace(/\0+$/, '')
          const at = raw.search(/[a-zA-Z]:[\\/]/)
          if (at < 0) continue
          const orig = raw.slice(at).toLowerCase().replace(/\//g, '\\')
          if (orig.startsWith(prefix)) counts.set(orig, (counts.get(orig) || 0) + 1)
        } catch {}
      }
    }
  }
  return counts
}

// 探针：只数不跑链。用来证明这条判据真能看见回收站里的东西（判据自己也要能被测）。
if (process.argv.includes('--trash')) {
  const t = trashOfOurs()
  if (!t) {
    console.log('非 Windows：回收站判据跳过')
  } else {
    console.log(`${t.size} 个路径 / ${[...t.values()].reduce((a, b) => a + b, 0)} 条属于本仓库`)
  }
  process.exit(0)
}

/** 先跑：判「这段代码、这份文档本身成不成立」。 */
const FIRST = ['gate:fast']

/** 并发组：互不依赖，各写各的临时目录。 */
// 2026-12-06：加 `test:acceptance`（全量 102 个）。它此前**不在任何闸里**，13 条红挂了很久没人知道。
// 原先打算只进 14 个代表——因为全量要 38s，会把总时间翻倍。后来把测试里的裸 `rmSync` 改成
// `remove()`（真删、不写回收站）后，全量降到 **17s**，已低于 `test:all` 的 19s，于是直接进全量。
const PARALLEL = ['test:all', 'test:acceptance', 'eval', 'eval:dsh', 'selftest', 'test:bridges', 'client:path']

/** 收尾：独占，装进真实 DSH profile。 */
const LAST = ['gate:slow']

/** 盖章：只有前面全绿才走到这里，把工作树指纹记下来，供 client:pack 复用。 */
const STAMP = { name: 'stamp', cmd: process.execPath, args: ['packages/core/tools/client-pack.mjs', '--stamp'] }

function run(stage) {
  const named = typeof stage === 'string'
  const { name, cmd = WIN ? 'npm.cmd' : 'npm', args = ['run', stage] } = named ? { name: stage } : stage
  // `shell` 只对 `npm.cmd` 这类**要靠 shell 解析**的入口开。直接 spawn node 时开 shell，
  // cmd.exe 会按空格把 `C:\Program Files\nodejs\node.exe` 切成 `C:\Program`，
  // 报「'C:\Program' 不是内部或外部命令」——stamp 段就这么静默红过（2026-12-08）。
  const shell = named && WIN
  return new Promise((done) => {
    const t0 = Date.now()
    const p = spawn(cmd, args, { cwd: ROOT, shell, env: process.env })
    let out = ''
    p.stdout.setEncoding('utf8')
    p.stderr.setEncoding('utf8')
    p.stdout.on('data', (d) => {
      out += d
    })
    p.stderr.on('data', (d) => {
      out += d
    })
    p.on('error', (e) => done({ name, code: -1, out: `${out}${e && e.message}`, ms: Date.now() - t0 }))
    p.on('close', (code) => done({ name, code, out, ms: Date.now() - t0 }))
  })
}

function line(r) {
  const s = (r.ms / 1000).toFixed(1)
  console.log(`${r.code === 0 ? '✓' : '✗'} ${r.name.padEnd(13)} ${s}s`)
}

async function serial(list) {
  const bad = []
  for (const s of list) {
    const r = await run(s)
    line(r)
    if (r.code !== 0) bad.push(r)
  }
  return bad
}

async function parallel(list) {
  const results = await Promise.all(list.map(run))
  for (const r of results) line(r)
  return results.filter((r) => r.code !== 0)
}

const t0 = Date.now()
const trashBefore = trashOfOurs()
const failures = []

failures.push(...(await serial(FIRST)))
if (failures.length === 0) {
  failures.push(...(SERIAL ? await serial(PARALLEL) : await parallel(PARALLEL)))
}
if (failures.length === 0) {
  failures.push(...(await serial(LAST)))
}

const total = ((Date.now() - t0) / 1000).toFixed(1)

// 收尾判据：真实环境有没有被这次跑污染。放在最后，因为它要观测的是「跑完的后果」。
const trashAfter = trashOfOurs()
if (trashBefore && trashAfter) {
  const added = []
  for (const [p, n] of trashAfter) {
    const d = n - (trashBefore.get(p) || 0)
    for (let i = 0; i < d; i++) added.push(p)
  }
  if (added.length === 0) {
    console.log(`✓ ${'回收站'.padEnd(12)} 0 新增`)
  } else {
    console.log(`✗ ${'回收站'.padEnd(12)} 新增 ${added.length} 条本仓库产物（清理没真删）`)
    for (const p of added.slice(0, 5)) console.log(`    ${p}`)
    failures.push({
      name: '回收站',
      code: 1,
      out: `本仓库产物被挪进回收站 ${added.length} 条：\n${added.slice(0, 20).join('\n')}\n` +
        '清理必须真删（`delete.mjs::removeHard`），否则账本记着已删、磁盘上还在。',
    })
  }
}

if (failures.length === 0) {
  // 盖章放在回收站判据之后：链没绿就不许写戳，否则 client:pack 会拿一个「验过」的假凭据跳过校验。
  const r = await run(STAMP)
  line(r)
  if (r.code !== 0) failures.push(r)
}

if (failures.length === 0) {
  console.log(`\n[check] 全链绿，${total}s`)
  process.exit(0)
}
for (const f of failures) {
  console.log(`\n──── ${f.name} 失败（exit ${f.code}）────`)
  console.log(f.out.trimEnd())
}
console.log(`\n[check] ${failures.length} 段失败，${total}s`)
process.exit(1)
