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
import { readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { explainTempName, readLedger, SCRATCH_TMP_PREFIX } from '../src/core/tempLedger.mjs'
import { locateTemp, nestedScratchOf, samePath } from '../src/core/tempLocate.mjs'
import { groupRuns, ledgerGone, queryLedger } from '../src/core/tempQuery.mjs'
import { stateDir, scratchDir } from '../src/core/tempPath.mjs'
import { printAll, printGone, printOne, printQuery, printRuns } from './lib/tmp-report.mjs'
import { contextOf, enclosingFunction } from './lib/site-locate.mjs'
import { callSites, gitHistory } from './lib/tmp-source.mjs'
import { alive, fateOf } from './lib/tmp-fate.mjs'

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

/** Windows 下路径比较忽略大小写；POSIX 保持敏感。两个账本目录不能重复读。 */

/**
 * 外层那节的简版结论。内层资源（`<label>-<随机>`）光看自己什么也说不出来，
 * 「谁造的、什么时候」全在最外层那节 `fg-t-` 的账本行里。
 *
 * 只回填必要字段：完整结论在父自己那一条，这里重复一遍只会让两条输出打架。
 */
function parentOf(tree) {
  if (!tree) return null
  const e = explainTempName(basename(tree), { dir: dirname(tree) })
  return {
    name: e.name,
    path: tree,
    kind: e.kind,
    why: e.why,
    at: (e.record && e.record.at) || '',
    site: (e.record && e.record.site) || '',
    tag: e.tag || '',
  }
}

/**
 * 反查一条目标。`target` 可以是全路径，也可以**只有名字**。
 *
 * 裸名这条路以前是断的：`classifyTempName` 没有落点时只能按名字形态判，而内层资源
 * （两层命名，只留 `<label>-<随机>`）名字里没有任何可判的东西，于是被归成「外来命名」。
 * 现在先用 `locateTemp` 落到一条真实路径——账本记了落点就用账本，没记就扫现场，
 * 两条都不中时才承认查不到，并且把「为什么查不到」写出来。
 */
function reportOne(target, rows) {
  let loc = locateTemp(target, { rows })
  // 磁盘上找不到时，盒子账本可能是唯一证据：`tempFile` 只给路径，文件未必被创建。
  // 读账本这一步留在这一侧（`tempLocate` 不能再读它，会成环）。
  if (loc.via === 'none' && loc.boxLedgers) {
    for (const d of loc.boxLedgers) {
      const hit = readLedger({ dir: d }).filter((r) => r.op === 'make' && r.name === loc.name).pop()
      if (!hit) continue
      loc = {
        ...loc,
        dir: hit.dir || '',
        path: hit.dir ? join(hit.dir, loc.name) : '',
        via: 'ledger',
        ledgerDir: d,
        note: '磁盘上没有它，但盒子自己的账本记着（`tempFile` 只给路径，未必被创建）',
      }
      break
    }
  }
  const { name, dir } = loc

  // `os.tmpdir()` 被外部指向别处时留下的目录。它不是任何一代代码造的名字，
  // 但现场最容易误判成"临时文件泄漏"，所以单列一类。
  if (/^\.?fg-tmp$/.test(name)) {
    return {
      name,
      dir,
      path: loc.path,
      via: loc.via,
      kind: 'tmpdir-alias',
      why: '这是 `os.tmpdir()` 的值被指到这里的痕迹，不是本仓造的名字——里面的条目才是产物',
      tag: '',
      record: null,
      candidates: [],
      parent: null,
    }
  }

  // 内层资源的账本在**盒子自己**的 `focus-guard` 里（`FG_STATE_DIR` 被指进沙箱）。
  // 只读主账本的话，「谁造了这个文件」那条记录永远读不到——`locateTemp` 顺路把那本找出来。
  const dirs = loc.ledgerDir && !samePath(loc.ledgerDir, stateDir()) ? [stateDir(), loc.ledgerDir] : null
  const e = explainTempName(name, { dir, ledgerDirs: dirs })
  const retired = e.kind === 'tmp-retired' || e.kind === 'tmp-unknown'
  // 内层资源名字里**没有 tag**（简式）——按 tag 去 grep 源码只会得到空，
  // 而那会被输出成「产生它的代码已删除」，与事实相反。它的来源由 `父` 回答。
  const candidates = e.kind.startsWith('tmp') && !e.record && !e.nested ? callSites(e.tag) : []
  // 账本与现场都没有它时，别拿「外来命名」直接盖棺：被清理掉的内层文件也长这样，
  // 而那句话会让人以为「这根本不是我们的东西」。
  if (e.kind === 'foreign' && loc.via === 'none') {
    e.why = `${loc.note}；名字形态也不属于本仓（\`fg-\` / \`focus-guard\` / \`fg-t-\`）`
  }
  // 现役代码里找不到产生点 → 去 git 里找。这是「历史旧文件」那条路：
  // 产物还在，代码已经删了，唯一能回答"谁当初造的"的地方是提交记录。
  const history = retired && !candidates.length && !noHistory ? gitHistory(e.tag) : []
  // 结论在这里算一次，排版层只负责显示——两个地方各算一遍必然分叉。
  // `owner` 来自源码（该行所属函数），比栈更抗内联：V8 会把 `sandbox()` 这类薄封装
  // 内联掉，栈里直接少了那一帧，而源码不会说谎。
  const site = e.record && e.record.site
  const context = site ? contextOf(site, PKG) : ''
  const owner = site ? enclosingFunction(site, PKG) : ''
  // 内层资源自己说不出「谁造的」：那写在外层那节 `fg-t-` 的账本行里。父就取那节。
  const tree = e.nested && e.tree && basename(e.tree) !== name ? e.tree : ''
  return {
    ...e,
    dir,
    path: loc.path,
    via: loc.via,
    locateNote: loc.note,
    candidates,
    history,
    context,
    owner,
    alive: alive(e.record && e.record.pid),
    fate: fateOf(e),
    parent: parentOf(tree),
  }
}

/** 三个落点各扫一遍：现役产物、状态文件、旧落点。
 *
 *  `scratchDir()` 恒等于 `stateDir()/tmp`（同源，见 tempPath.mjs），但仍分两条扫：
 *  `stateDir()` 只看一层，不递归进 `tmp/`，两者列出来的东西不重叠。
 *  `tmpdir()` 那条只用于找历史遗留——新代码不再往那里写，但旧版撒下的还在。
 *
 *  **盒子内部也要扫**（2026-12-07）：两层命名下，`FG_STATE_DIR` 被指进沙箱时造的资源
 *  落在那个盒子自己的 `focus-guard/tmp` 里，不在上面任何一个落点里。不追进去的话，
 *  `--all` 只看得见盒子、看不见盒子里真正被造的东西——而「没扫到」在报告里与
 *  「不存在」长得一模一样。
 */
function scanAllZones() {
  const zones = [
    { dir: scratchDir(), label: 'scratchDir()' },
    { dir: stateDir(), label: 'stateDir()' },
    { dir: resolve(tmpdir()), label: 'tmpdir()' },
  ]
  // 先扫落点、顺路收集盒子；再对每个盒子追一层嵌套落点。用新数组接，
  // 不在遍历中往 `zones` 里 push——那样本轮的 `for...of` 会连新加的一起扫，
  // 嵌套里再套嵌套时会一路追下去（预算就形同虚设）。
  const nested = []
  const seen = new Set(zones.map((z) => resolve(z.dir).toLowerCase()))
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
      // 盒子不一定叫 `fg-t-`：落点自己就在树里时，嵌进来的盒子只剩 `<label>-<随机>`
      // （`home/tmp/outer-boxAWw`）。只认前缀会把这类盒子里的内层整批漏掉。
      if (!insideOurs && !n.startsWith(SCRATCH_TMP_PREFIX)) continue
      for (const d of nestedScratchOf(join(z.dir, n), 800)) {
        const key = resolve(d).toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        nested.push({ dir: d, label: `${z.label}/${n}/…` })
      }
    }
  }
  for (const z of nested) {
    let names
    try {
      names = readdirSync(z.dir)
    } catch {
      continue
    }
    // 每个嵌套落点读一次账本（主账本 + 它自己的那本），不逐项读——
    // `--all` 一次几十项，逐项读会把一次扫描变成几十次文件读。
    const zoneRows = readLedger({ dirs: [stateDir(), dirname(z.dir)] })
    for (const n of names) {
      // 这一层全是内层资源（简式名），按落点进，不按名字筛。
      const e = explainTempName(n, { dir: z.dir, rows: zoneRows })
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
  // 账本只读一次：多个目标共用同一份，`locateTemp` 每个目标都要在里面倒着找。
  const rows = readLedger()
  const reports = targets.map((t) => reportOne(t, rows))
  if (asJson) {
    console.log(JSON.stringify(reports, null, 2))
  } else {
    for (const r of reports) printOne(r)
  }
}
