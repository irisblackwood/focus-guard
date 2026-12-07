// @layer 外围 · 母版
/**
 * 回收站条目的解析与归类（2026-12-07）。
 *
 * ## 为什么要它
 *
 * 「回收站里又多了一堆 `fg-t-*`」在本仓反复出现，而每次排查都要现写一段
 * `Get-ChildItem` 再去猜这些路径是哪来的。2026-12-07 查清了一条硬事实：
 * **`$I` 文件存在，就说明删除走的是 Shell 回收通道**——`rd`/`del`/`DeleteFileW`
 * 只做 `RemoveDirectory`/`DeleteFile`，永远不会产生 `$I` 记录。反过来说，
 * 一旦看到 `$I`，就能断定不是「谁直接删了」，而是「有东西把删除转交给了 Shell」。
 *
 * ## 不能证明的部分（写在最前面，免得被当成结论）
 *
 * Windows 的 `$I` 里**不记录是哪个进程删的**，只有原始路径、大小、删除时刻。
 * 所以本模块给得出「通道」（Shell 回收），给不出「肇事进程」。要归因只能靠
 * 路径模式：`<工作区>/.focus-guard/tmp/fg-t-*` 就是测试夹具，`.ai` 是私有面，
 * `packages/core` 是抽样副本。**标的是来源类别，不是凶手。**
 *
 * ## 文件格式（两版）
 *
 * 头 8 字节是**版本号**（小端 int64，`1` 或 `2`），不是字面量 `$I`——`$I` 只是文件名前缀。
 * 2026-12-07 第一版按 `$I` 判头，实测三个真实条目全部被判成坏数据（头是 `02 00 …`）。
 *
 *   v2（Vista 起）：版本 8 / 原大小 8 / FILETIME 8 / 字符数 4 / 其后 UTF-16 路径
 *   v1：            版本 8 / 原大小 8 / FILETIME 8 / 其后 520 字节固定宽度 UTF-16 路径
 *
 * 判据先按 v2 读字符数，读不出合理值再退回 v1——只认一种会把另一种读成乱码，
 * 而乱码最容易被当成「路径里就是这些怪字符」。
 */

/** FILETIME 起点到 Unix 纪元的毫秒差（1601-01-01 → 1970-01-01）。 */
const FILETIME_EPOCH_DIFF = 11644473600000n

/**
 * 解析一条 `$I` 记录。坏数据返回 `null`，不抛。
 *
 * @param {Buffer} buf
 * @returns {{version: number, size: number, deletedAt: number|null, path: string}|null}
 */
export function parseRecycleInfo(buf) {
  if (!buf || buf.length < 28) return null
  let size = 0
  let deletedAt = null
  let chars = 0
  let head = 0
  try {
    head = Number(buf.readBigUInt64LE(0))
    if (head !== 1 && head !== 2) return null
    size = Number(buf.readBigUInt64LE(8))
    const ft = buf.readBigUInt64LE(16)
    deletedAt = ft > 0n ? Number(ft / 10000n - FILETIME_EPOCH_DIFF) : null
    chars = buf.readUInt32LE(24)
  } catch {
    return null
  }

  // v2：字符数 × 2 字节必须落在缓冲区内，且不能是 0（0 说明是 v1 的路径首字）
  let version = 2
  let path = ''
  if (head === 2 && chars > 0 && 28 + chars * 2 <= buf.length) {
    path = buf.toString('utf16le', 28, 28 + chars * 2)
  } else {
    version = 1
    path = buf.toString('utf16le', 24, Math.min(buf.length, 24 + 520))
  }
  path = path.replace(/\0+$/, '').replace(/\\/g, '/')
  if (!path) return null
  return { version, size, deletedAt, path }
}

/**
 * 按路径把条目归到「谁造的」——**只按路径模式，不猜进程**。
 *
 * 顺序有意义：先认最具体的（夹具临时目录），再退到宽泛的（工作区、其他盘符）。
 */
const RULES = [
  [/\/\.focus-guard\/tmp\/fg-t-[^/]+/, '测试临时产物'],
  [/\/\.focus-guard\/tmp(\/|$)/, '项目临时区'],
  [/\/\.focus-guard\//, '项目状态(.focus-guard)'],
  [/\/\.ai(\/|$)/, '私有面(.ai)'],
  [/\/self-improvement(\/|$)/, '私有面(self-improvement)'],
  [/\/node_modules\//, '依赖(node_modules)'],
  [/\/packages\/core(\/|$)/, '仓库副本'],
]

/**
 * 归类。`workspace` 给了就顺手判断「是不是本工作区里的」，这是区分
 * 「测试弄脏的」与「用户自己删的」唯一可靠的判据。
 *
 * @param {string} p 原始路径（`/` 或 `\` 均可）
 * @param {string} [workspace]
 */
export function classifyRecyclePath(p, workspace = '') {
  const path = String(p || '').replace(/\\/g, '/')
  const ws = String(workspace || '').replace(/\\/g, '/').replace(/\/+$/, '')
  const inWorkspace = Boolean(ws) && (path === ws || path.startsWith(`${ws}/`))
  const rel = inWorkspace ? path.slice(ws.length + 1) : path
  for (const [re, label] of RULES) {
    if (re.test(`/${rel}`) || re.test(path)) return { label, inWorkspace, rel }
  }
  return { label: inWorkspace ? '工作区内其他' : '工作区外', inWorkspace, rel }
}

/**
 * 汇总。`channel` 恒为 `shell-recycle`：能读到 `$I` 就说明走的就是这条路——
 * 这不是推断，是格式事实（见文件头）。
 */
export function summarizeRecycle(entries, workspace = '') {
  const rows = entries.map((e) => ({ ...e, ...classifyRecyclePath(e.path, workspace) }))
  const byLabel = new Map()
  for (const r of rows) {
    const cur = byLabel.get(r.label) || { label: r.label, count: 0, bytes: 0, firstAt: null, lastAt: null }
    cur.count++
    cur.bytes += r.size || 0
    if (r.deletedAt) {
      cur.firstAt = cur.firstAt === null ? r.deletedAt : Math.min(cur.firstAt, r.deletedAt)
      cur.lastAt = cur.lastAt === null ? r.deletedAt : Math.max(cur.lastAt, r.deletedAt)
    }
    byLabel.set(r.label, cur)
  }
  const groups = [...byLabel.values()].sort((a, b) => b.count - a.count)
  const inWs = rows.filter((r) => r.inWorkspace)
  return {
    channel: 'shell-recycle',
    total: rows.length,
    inWorkspace: inWs.length,
    bytes: rows.reduce((s, r) => s + (r.size || 0), 0),
    groups,
    rows: inWs.sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0)),
  }
}
