#!/usr/bin/env node
/**
 * 临时文件反查器（2026-12-04，同日升级 v2）
 *
 * 要回答的问题，按用户实际会问的顺序：
 *   1. 这个文件是谁造的？（父文件 + 调用链）
 *   2. 为什么它还在？（被 kill / `FG_KEEP_TMP` / 删失败 / 删完仍在）
 *   3. 还有谁在造？（按 tag / site / pid / run 反查，以及"账本记过但已不在"的历史）
 *
 * 为什么需要它：`E:\DSH\.fg-tmp` 那次核查，91 项、25 种旧前缀，只能靠 `grep` 逐个猜，
 * 最后给出的结论是「代码里零命中」——那不是答案，是没证据。
 *
 * ## 强度对齐（这一版的重点）
 *
 * 造的时候记了 `tag` / `pid` / `run` / `site` / 时间 / 调用链 / 删除结果；
 * 反查就必须**每个维度都能查**。原来只能按 `name` 精确匹配，等于造了五列只用了第一列——
 * 那不是"证据不足"，是自己把证据扔了。
 *
 * 判据按可靠性从高到低：
 *   1. **账本**（`src/core/tempLedger.mjs`）：`site` 是运行时栈；`dispose` / `keep` / `reap` /
 *      `reap-fail` / `scan-fail` 五种结局能直接回答「为什么还在」——其中前三种是「处置过」，
 *      后两种才是问题，而它们的整改方向相反（删不掉查占用，扫不到查目录）；
 *   2. **落点**：`scratchDir()` = 现役临时产物，恒等于 `stateDir()/tmp`
 *      （即 `<项目>/.focus-guard/tmp`，2026-12-04 起项目外零写入）；`stateDir()` =
 *      状态与账本；`tmpdir()` 根 = 12-04 前的旧落点。位置即版本号；
 *   3. **形态**：`fg-t-` = 统一入口命名；`fg-<功能>-<pid>-<ts>` = 各写一份的旧代；
 *      `focus-guard-*.json` = 状态文件，不是临时资源；
 *   4. **git 历史**：现役源码里已经没有这个名字了，去提交记录里找当初造它的那段代码。
 *
 * 用法：
 *   node packages/core/tools/tmp-why.mjs fg-t-pre-4FvD3F
 *   node packages/core/tools/tmp-why.mjs "E:/DSH/.fg-tmp/fg-approve-scope-27368-1796290820117"
 *   node packages/core/tools/tmp-why.mjs --all              # 扫三个落点，按代次分类
 *   node packages/core/tools/tmp-why.mjs --runs             # 按进程运行聚合：造了多少、删了多少
 *   node packages/core/tools/tmp-why.mjs --tag pre          # 这个 tag 的全部历史
 *   node packages/core/tools/tmp-why.mjs --op reap-fail     # 只看看收不掉的那批
 *   node packages/core/tools/tmp-why.mjs --op scan-fail     # 只看没扫到的（与上面不是一回事）
 *   node packages/core/tools/tmp-why.mjs --site harness     # 哪个调用点造得最多（子串匹配）
 *   node packages/core/tools/tmp-why.mjs --fn sandbox       # 哪个函数造得最多（子串匹配）
 *   node packages/core/tools/tmp-why.mjs --run 15284@...    # 一次运行的全部资源
 *   node packages/core/tools/tmp-why.mjs --gone             # 账本记过、磁盘上已不在的
 *   node packages/core/tools/tmp-why.mjs --since 30m        # 最近 30 分钟
 *   以上都可加 `--json`；`--no-history` 跳过 git 追溯。
 *
 * ## 定位到函数（2026-12-05）
 *
 * 单条输出给三样东西，回答「哪个文件、哪个模块、哪个函数」：
 *   · `父文件` —— `文件:行` + 所在函数 + 所属模块；
 *   · `定位`   —— 最近的 `test('标题')`，匿名测试回调里这条比函数名有用；
 *   · `←`      —— 转发链的其余帧（`harness.sandbox()` → 测试）。
 * 函数名**以源码为准**，不以栈为准：V8 会把薄封装内联掉，栈里直接少一帧。
 * 实现在 `lib/site-locate.mjs`（拆出去是因为本文件曾到 421 行，越过阈值）。
 */
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { explainTempName, readLedger, SCRATCH_TMP_PREFIX } from '../src/core/tempLedger.mjs'
import { groupRuns, ledgerGone, queryLedger } from '../src/core/tempQuery.mjs'
import { stateDir, scratchDir } from '../src/core/tempPath.mjs'
import { printAll, printGone, printOne, printQuery, printRuns } from './lib/tmp-report.mjs'
import { contextOf, enclosingFunction } from './lib/site-locate.mjs'

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const asJson = argv.includes('--json')
const scanAll = argv.includes('--all')
const noHistory = argv.includes('--no-history')
const showRuns = argv.includes('--runs')
const showGone = argv.includes('--gone')

/** 带一个值的开关：`--tag pre`。返回 null 表示没给。 */
function opt(name) {
  const i = argv.indexOf(`--${name}`)
  if (i < 0) return null
  const v = argv[i + 1]
  return v && !v.startsWith('--') ? v : ''
}

const wantTag = opt('tag')
const wantSite = opt('site')
const wantFn = opt('fn')
const wantRun = opt('run')
const wantPid = opt('pid')
const wantKind = opt('kind')
const wantArgv = opt('argv')
const wantCwd = opt('cwd')
const wantOp = opt('op')
const sinceRaw = opt('since')


/**
 * `--since 30m` / `6h` / `2d` 转成时间戳。只认这三种后缀，写错就报错而不是静默当 0——
 * 「静默当 0」会让一次"最近半小时"的查询变成"全部"，看起来还正常。
 */
function parseSince(raw) {
  if (raw === null) return 0
  const m = String(raw).match(/^(\d+)([mhd])$/)
  if (!m) {
    console.error(`--since 只认 30m / 6h / 2d，收到：${raw}`)
    process.exit(2)
  }
  const n = Number(m[1])
  return Date.now() - n * { m: 60e3, h: 3600e3, d: 86400e3 }[m[2]]
}

/** 只扫源码树，跳过依赖与构建产物。 */
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage'])

function walk(dir, out = []) {
  let names
  try {
    names = readdirSync(dir)
  } catch {
    return out
  }
  for (const n of names) {
    if (SKIP_DIRS.has(n)) continue
    const p = join(dir, n)
    let st
    try {
      st = lstatSync(p)
    } catch {
      continue
    }
    if (st.isDirectory()) walk(p, out)
    else if (n.endsWith('.mjs')) out.push(p)
  }
  return out
}

/**
 * 现役代码里同名 tag 的调用点。
 *
 * 只在账本没命中时用，它给的是**候选**不是结论：`tempDir(tag)` 这种转发点抓不到，
 * 而转发恰恰是 tag 追不到源头的常见形态。所以输出措辞是「候选」。
 * 每次只扫一次并缓存——`--all` 会对几十个名字问同一个问题。
 */
let SOURCES = null
function callSites(tag) {
  if (!tag) return []
  if (!SOURCES) SOURCES = ['tests', 'tools', 'src'].flatMap((d) => walk(join(PKG, d)))
  const esc = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`temp(?:Dir|File)\\(\\s*['"]${esc}['"]`)
  const hits = []
  for (const f of SOURCES) {
    const lines = readFileSync(f, 'utf8').split('\n')
    lines.forEach((ln, i) => {
      if (/^\s*(\*|\/\/)/.test(ln)) return
      if (re.test(ln)) hits.push(`${relative(PKG, f).replace(/\\/g, '/')}:${i + 1}  ${ln.trim().slice(0, 64)}`)
    })
  }
  return hits
}

/** 进程还在不在。`kill(pid, 0)` 只探测不投递，Windows 上也有效。 */
function alive(pid) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

let gitRootCache
function gitRoot() {
  if (gitRootCache !== undefined) return gitRootCache
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: PKG, encoding: 'utf8' })
  gitRootCache = r.status === 0 ? r.stdout.trim() : ''
  return gitRootCache
}

/**
 * 「历史旧文件」的第四种反查：现役代码已经没有这个名字了，但 git 里还有造它的那段代码。
 *
 * `-S` 找的是「增删了这个字符串的提交」，正是产生点被删/被加的那一刻。
 * 只在没有现役候选时跑——有候选就先看候选，历史是兜底不是主路。
 */
function gitHistory(tag) {
  const root = gitRoot()
  if (!root || !tag) return []
  const r = spawnSync('git', ['log', '-S', `fg-${tag}`, '--oneline', '--all'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 8000,
  })
  if (r.status !== 0 || !r.stdout.trim()) return []
  return r.stdout.trim().split('\n').slice(0, 3)
}

function reportOne(target) {
  const abs = resolve(target)
  const sep = target.includes('/') || target.includes('\\')
  const dir = sep ? dirname(abs) : ''
  const name = sep ? basename(abs) : target

  // `os.tmpdir()` 被外部指向别处时留下的目录。它不是任何一代代码造的名字，
  // 但现场最容易误判成"临时文件泄漏"，所以单列一类。
  if (/^\.?fg-tmp$/.test(name)) {
    return {
      name,
      dir,
      kind: 'tmpdir-alias',
      why: '这是 `os.tmpdir()` 的值被指到这里的痕迹，不是本仓造的名字——里面的条目才是产物',
      tag: '',
      record: null,
      candidates: [],
    }
  }

  const e = explainTempName(name, { dir })
  const retired = e.kind === 'tmp-retired' || e.kind === 'tmp-unknown'
  const candidates = e.kind.startsWith('tmp') && !e.record ? callSites(e.tag) : []
  // 现役代码里找不到产生点 → 去 git 里找。这是「历史旧文件」那条路：
  // 产物还在，代码已经删了，唯一能回答"谁当初造的"的地方是提交记录。
  const history = retired && !candidates.length && !noHistory ? gitHistory(e.tag) : []
  // 结论在这里算一次，排版层只负责显示——两个地方各算一遍必然分叉。
  // `owner` 来自源码（该行所属函数），比栈更抗内联：V8 会把 `sandbox()` 这类薄封装
  // 内联掉，栈里直接少了那一帧，而源码不会说谎。
  const site = e.record && e.record.site
  const context = site ? contextOf(site, PKG) : ''
  const owner = site ? enclosingFunction(site, PKG) : ''
  return { ...e, dir, candidates, history, context, owner, alive: alive(e.record && e.record.pid), fate: fateOf(e) }
}

/**
 * 「为什么还在 / 为什么不在了」的一句话结论。
 *
 * 按**最后一件发生的事**分派，而不是按固定的优先级——`keep`（保留现场）与
 * `reap`（一周后被 TTL 收走）会先后出现，固定优先级会把「已经被收走」说成
 * 「还在保留」。反查给出反向结论比没有结论更糟。
 */
function fateOf(r) {
  if (!r.record) return ''
  // 先看释放这一支自己带的信息（dispose 行里能同时有失败与仍存在）
  if (r.lastEvent === 'reap') return '已被 scratch 按 TTL 回收（机制正常工作；说明它当时没被 dispose 删掉）'
  if (r.lastEvent === 'reap-fail') {
    return `TTL 回收失败：${r.reapFailed || 'UNKNOWN'}（被占用或权限不足，重试无用，要查谁握着它）`
  }
  if (r.lastEvent === 'dispose') {
    if (r.deleteFailed === 'SALVAGE_CAP') {
      // 逐项删有预算：每删一项就是一条回收站记录。超了就停手，剩下的交给 TTL。
      return '没删干净：逐项删超预算已停手（每项都会在回收站留一条记录），剩下的等 TTL 收'
    }
    if (r.deleteFailed === 'BULK_CONFIRM') {
      // 宿主批量删除保护：不是权限问题，也不是句柄占用，是「一次删太多，要人确认」。
      // 说成「等 TTL 收」会让人以为机制会自己好——它不会，得人工删或分次删。
      return '没删掉：宿主的批量删除保护要人工确认（一次删太多），不是泄漏也不是权限问题'
    }
    if (r.deleteFailed) return `dispose 释放失败：${r.deleteFailed}（当时没删掉，等 TTL 收）`
    if (r.leak) return `dispose 后仍在：${r.leak}（rm 返回了但文件没走，通常是句柄占用）`
    return r.onDisk
      ? '上次已释放；磁盘上这份是同名重建（后来又有一次运行造了它）'
      : '已释放，磁盘上也没有（账本留着记录，这正是"历史旧文件"）'
  }
  // 没有任何释放事件
  if (r.kept) return '作者主动保留（FG_KEEP_TMP=1）——这是排查现场，不是泄漏'
  if (alive(r.record.pid)) return '产生它的进程仍在运行（现役产物，正常）'
  return r.onDisk
    ? '产生它的进程已退出且没有释放记录——被 kill -9 或崩溃，由 scratch 按 TTL 收'
    : '账本记过，但磁盘上已不在（可能是 ledger 轮转前被清掉的；没有释放行说明不是本进程删的）'
}

/** 三个落点各扫一遍：现役产物、状态文件、旧落点。
 *
 *  `scratchDir()` 恒等于 `stateDir()/tmp`（同源，见 tempPath.mjs），但仍分两条扫：
 *  `stateDir()` 只看一层，不递归进 `tmp/`，两者列出来的东西不重叠。
 *  `tmpdir()` 那条只用于找历史遗留——新代码不再往那里写，但旧版撒下的还在。
 */
function scanAllZones() {
  const zones = [
    { dir: scratchDir(), label: 'scratchDir()' },
    { dir: stateDir(), label: 'stateDir()' },
    { dir: resolve(tmpdir()), label: 'tmpdir()' },
  ]
  const rows = []
  for (const z of zones) {
    let names
    try {
      names = readdirSync(z.dir)
    } catch {
      continue // 目录不存在 = 这一代没产物，不是错误
    }
    // 粗筛：命名空间内的名字直接进。**内层**（两层命名，只留 label）靠**落点**进——
    // 盒子自己就建在我们造的临时树里时，那层子项是现役产物；只按名字筛会把它们整批漏掉，
    // 而「没扫到」在报告里与「不存在」长得一模一样。
    const insideOurs = z.dir.split(/[\\/]/).some((s) => s.startsWith(SCRATCH_TMP_PREFIX))
    for (const n of names) {
      if (!insideOurs && !/^(fg-|focus-guard)/.test(n)) continue
      const e = explainTempName(n, { dir: z.dir })
      // 下落一并在扫描阶段算好：`--all` 的第 3 列要回答"它为什么还在这"
      rows.push({ ...e, zone: z.label, dir: z.dir, alive: alive(e.record && e.record.pid), fate: fateOf(e) })
    }
  }
  return rows
}

/** 位置参数 = 不是开关、也不是开关取值的那些。`--tag pre` 里的 `pre` 不算目标。 */
const VALUED = new Set(['tag', 'site', 'fn', 'run', 'pid', 'since', 'kind', 'argv', 'cwd', 'op'])
function positional() {
  const out = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      if (VALUED.has(a.slice(2))) i++ // 跳过它的值
      continue
    }
    out.push(a)
  }
  return out
}

const targets = positional()
const hasQuery =
  wantTag !== null ||
  wantSite !== null ||
  wantFn !== null ||
  wantRun !== null ||
  wantPid !== null ||
  wantKind !== null ||
  wantArgv !== null ||
  wantCwd !== null ||
  wantOp !== null ||
  // `--since` 单独给出也是查询（"最近半小时造了些啥"），不能要求必须搭配别的条件
  sinceRaw !== null
if (!scanAll && !showRuns && !showGone && !hasQuery && !targets.length) {
  console.error('用法：node packages/core/tools/tmp-why.mjs <名字或路径> [--json]')
  console.error('      node packages/core/tools/tmp-why.mjs --all | --runs | --gone')
  console.error('      node packages/core/tools/tmp-why.mjs --tag <t> | --site <子串> | --run <id> | --pid <n> [--since 30m]')
  console.error('      node packages/core/tools/tmp-why.mjs --op <make|dispose|keep|reap|reap-fail|scan-fail>')
  process.exit(2)
}

if (showRuns) {
  const runs = groupRuns(readLedger())
  if (asJson) console.log(JSON.stringify(runs, null, 2))
  else printRuns(runs, join(stateDir(), 'tmp-ledger.jsonl'))
} else if (showGone) {
  const gone = ledgerGone()
  if (asJson) console.log(JSON.stringify(gone, null, 2))
  else printGone(gone)
} else if (hasQuery) {
  const rows = queryLedger({
    op: wantOp || null,
    tag: wantTag || null,
    site: wantSite || '',
    fn: wantFn || '',
    run: wantRun || '',
    pid: Number(wantPid) || 0,
    kind: wantKind || '',
    argv: wantArgv || '',
    cwd: wantCwd || '',
    since: parseSince(sinceRaw),
  })
  if (asJson) console.log(JSON.stringify(rows, null, 2))
  else {
    const title = [
      wantOp ? `op=${wantOp}` : '',
      wantTag ? `tag=${wantTag}` : '',
      wantSite ? `site~${wantSite}` : '',
      wantFn ? `fn~${wantFn}` : '',
      wantRun ? `run=${wantRun}` : '',
      wantPid ? `pid=${wantPid}` : '',
      wantKind ? `kind=${wantKind}` : '',
      wantArgv ? `argv~${wantArgv}` : '',
      wantCwd ? `cwd~${wantCwd}` : '',
      sinceRaw ? `最近 ${sinceRaw}` : '',
    ]
      .filter(Boolean)
      .join(' ')
    printQuery(rows, `查询 ${title}`)
  }
} else if (scanAll) {
  const rows = scanAllZones()
  if (asJson) {
    console.log(JSON.stringify({ stateDir: stateDir(), tmpdir: resolve(tmpdir()), rows }, null, 2))
  } else {
    printAll(rows)
  }
} else {
  const reports = targets.map(reportOne)
  if (asJson) {
    console.log(JSON.stringify(reports, null, 2))
  } else {
    for (const r of reports) printOne(r)
  }
}
