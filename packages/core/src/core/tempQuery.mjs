// @layer 外围 · 母版
/**
 * 账本的多轴查询与聚合（2026-12-04）
 *
 * 为什么和 `tempLedger.mjs` 分开：那个文件已经贴着 400 行阈值（结构异味闸），
 * 而「读一行的形状」与「按条件筛行、按 run 归并」是两件事——放一起只能抬阈值。
 *
 * 这一层存在的理由只有一个：**造的时候记了几列，查的时候就必须能按几列查**。
 * 原来账本有 `tag` / `pid` / `site` / 时间四列，查询却只支持按 `name` 精确匹配，
 * 等于造了四列只用了第一列。那不是证据不足，是自己把证据扔了。
 */
import { join } from 'node:path'
import { stateDir } from './tempPath.mjs'
import { existsAt, readLedger } from './tempLedger.mjs'

export { existsAt }

/**
 * 通用过滤。参数全部可选，全部命中才算匹配（AND）。
 *
 * `site` / `argv` / `cwd` 是**子串**匹配而不是全等：调用点会随编辑漂行号，只认全等
 * 等于强迫用户先知道行号——而他问的恰恰是"这行号是多少"。
 */
export function queryLedger({
  dir = null,
  op = null,
  tag = null,
  pid = 0,
  run = '',
  site = '',
  fn = '',
  argv = '',
  cwd = '',
  kind = '',
  since = 0,
  limit = 0,
} = {}) {
  let rows = readLedger({ dir })
  if (op) rows = rows.filter((r) => r.op === op)
  // `tag` / `kind` 只有 make 行有；`dispose` / `keep` / `reap` 是带 `names` 数组的汇总行。
  // 只按 make 行过滤会把同一批的释放行滤掉，输出「2 次创建 / 0 次释放」——
  // 事实是删了，只是删除行不匹配条件。这种"看起来没删"比没有账本更误导，
  // 所以先按条件圈出名字集合，再把带这些名字的汇总行一起捞回来。
  if (tag || kind) {
    const names = new Set(
      rows
        .filter((r) => (!tag || r.tag === tag) && (!kind || r.kind === kind))
        .map((r) => r.name)
        .filter(Boolean),
    )
    rows = rows.filter((r) => (r.name && names.has(r.name)) || (r.names || []).some((n) => names.has(n)))
  }
  if (pid) rows = rows.filter((r) => r.pid === pid)
  if (run) rows = rows.filter((r) => r.run === run)
  if (site) rows = rows.filter((r) => String(r.site || '').includes(site) || (r.chain || []).some((c) => c.includes(site)))
  // 函数名是子串：`sandbox` 能命中 `sandbox` / `Object.sandbox` / `TestContext.<anonymous>` 之外的所有形态。
  // 只看 `fn` 与 `frames[].fn` 两处——旧账本没有这两列，自然查不到，而不是错查。
  if (fn) {
    rows = rows.filter(
      (r) => String(r.fn || '').includes(fn) || (r.frames || []).some((f) => String((f && f.fn) || '').includes(fn)),
    )
  }
  if (argv) rows = rows.filter((r) => String(r.argv || '').includes(argv))
  if (cwd) rows = rows.filter((r) => String(r.cwd || '').includes(cwd))
  if (since) rows = rows.filter((r) => Date.parse(r.at || 0) >= since)
  return limit > 0 ? rows.slice(-limit) : rows
}

/**
 * 按 `run` 聚合：一次进程运行造了多少、删了多少、剩多少。
 *
 * 这是「哪一次运行漏了」的直接答案。`.fg-tmp` 那次只能靠 mtime 分两批猜，
 * 有了 `run` 就能说清「11:00 那次造了 71 个，删了 0 个」——而"删了 0 个"
 * 与"进程被 kill"是同一件事。
 */
export function groupRuns(rows) {
  const by = new Map()
  for (const r of rows) {
    const key = r.run || (r.pid ? `${r.pid}@?` : '(无 run)')
    if (!by.has(key)) {
      by.set(key, {
        run: key,
        pid: r.pid || 0,
        argv: r.argv || '',
        cwd: r.cwd || '',
        first: r.at,
        last: r.at,
        made: 0,
        deleted: 0,
        failed: 0,
        leaked: 0,
        kept: 0,
        names: [],
      })
    }
    const g = by.get(key)
    if (r.op === 'make') {
      g.made++
      if (g.names.length < 40) g.names.push(r.name)
    } else if (r.op === 'dispose') {
      // 一行汇总里可能同时有三种结果，各算各的
      g.deleted += (r.names || []).length
      g.failed += (r.failed || []).length
      g.leaked += (r.leaked || []).length
    }
    // `keep` ≠ 泄漏：作者主动 `FG_KEEP_TMP=1` 留现场。不算进去，`--runs` 会把
    // 每一次排查都标成「进程未正常退出」，警告就贬值了。
    else if (r.op === 'keep') g.kept = Math.max(g.kept, (r.names || []).length || Number(r.count) || 0)
    if (r.at && r.at > g.last) g.last = r.at
    if (r.at && r.at < g.first) g.first = r.at
  }
  return [...by.values()].sort((a, b) => String(a.first).localeCompare(String(b.first)))
}

/**
 * 账本里记过、磁盘上已经没有的名字（"历史旧文件"的真正含义）。
 *
 * 反查不能只看得见还在的东西：一个文件被正常清理掉之后，唯一能说明它存在过的
 * 就是账本。`--all` 只扫磁盘时，这类记录等于不存在。
 */
export function ledgerGone({ dir = null, box = null } = {}) {
  const base = dir || stateDir()
  const tmpBox = box || join(base, 'tmp')
  const seen = new Map()
  for (const r of readLedger({ dir: base })) {
    if (r.op !== 'make') continue
    if (!seen.has(r.name)) seen.set(r.name, r)
  }
  const out = []
  for (const [name, r] of seen) {
    // 用**记账时那个落点**判断，不用「现役落点 + 名字」：内层资源（两层命名）落在
    // 盒子自己的 `focus-guard/tmp` 里，按现役落点拼出来的路径永远不存在——
    // 于是所有内层资源都会被报成「已不在」，而它们好好躺在磁盘上。
    // 旧账本没有 `dir` 这一列，才轮到 `tmpBox` 兜底。
    if (!existsAt(join(r.dir || tmpBox, name))) out.push(r)
  }
  return out
}
