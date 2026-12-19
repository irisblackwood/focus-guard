// @layer 外围 · 母版
/**
 * 临时资源的**定位端**（2026-12-07）
 *
 * 反查能不能用，先看「给一个名字能不能落到一条真实路径上」。两层命名之后这件事变难了：
 * 内层资源只叫 `<label>-<随机>`，名字里没有前缀、没有时间戳，也没有项目名——
 * 光看名字，它与一个用户随手建的目录没有区别。名字不再是身份证，**位置**才是。
 *
 * 所以这里只做三件事，都不读账本、不造东西：
 *   1. 判断一条路径在不在我们造的临时树里（`isUnderTempTree`）；
 *   2. 找出那条树**最外层**那一节（`treePathOf`）——有前缀的是它，被清理端认领的也是它；
 *   3. 给一个名字（可能带路径、可能是裸名）找出它在磁盘上的真实位置（`locateTemp`）。
 *
 * 为什么单独一个文件：`tempLedger.mjs` 已到 380 行，`temp.mjs` 在 395 行，
 * 两个都贴着 400 行阈值（结构异味闸）。而「路径怎么判」是产生端与反查端的共同契约，
 * 谁都不该独占——与 `tempName.mjs` 拆出去的理由完全一样。
 *
 * 依赖单向：本文件不 import `tempLedger.mjs`（账本行由调用方传进来），
 * 否则「账本读路径、路径又读账本」就成了环。
 */
import { readdirSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { SCRATCH_TMP_PREFIX } from './tempName.mjs'
import { scratchDir, stateDir } from './tempPath.mjs'

/** 这段路径里有没有一层是我们自己的临时树（`fg-t-` 开头的段）。 */
export function isUnderTempTree(p) {
  return String(p || '')
    .split(/[\\/]/)
    .filter(Boolean)
    .some((s) => s.startsWith(SCRATCH_TMP_PREFIX))
}

/** 路径分隔符（两平台都认）；裸名字里出现它才算「用户给了路径」。 */
export function hasSeparator(p) {
  return /[\\/]/.test(String(p || ''))
}

/**
 * 一条路径**所在的临时盒子根**：`<盒子>/…/focus-guard/tmp` → `<盒子>/…`；否则空串。
 *
 * 为什么不用「路径里有没有 `fg-t-` 段」：那只说明它躺在某棵临时树里，而**整台机器的
 * 沙箱**也是一棵临时树。测试里 `FG_STATE_DIR` 在沙箱内，于是连「外层盒子」的落点都
 * 含 `fg-t-`，按那个判据所有东西都是「内层」——分不出「谁套着谁」。
 *
 * 落点形状是固定的：`stateDir()/tmp`，而 `stateDir()` 就是 `.focus-guard`（带点，2026-12-08 修）。
 * 所以「dir 的末两节是 `.focus-guard/tmp`」才说明它是**在某个盒子里面**造出来的。
 * 这与名字、与环境嵌套都无关，是结构事实。
 */
export function boxRootOf(dir) {
  const p = String(dir || '').replace(/[\\/]+$/, '')
  if (!p) return ''
  if (basename(p) !== 'tmp' || !GUARD_DIR_NAMES.has(basename(dirname(p)))) return ''
  return dirname(dirname(p))
}

/**
 * 这条路径**最外层**那节 `fg-t-` 的绝对路径；不在树里返回空串。
 *
 * 取最外层只用于「这棵树是谁建的」这类问题（例如整轮测试的隔离根）。
 * 「这个资源属于哪个盒子」用 `boxRootOf`——那才是清理与认领的实际单位。
 */
export function treePathOf(p) {
  const s = String(p || '')
  if (!s) return ''
  const sep = s.includes('\\') && !s.includes('/') ? '\\' : '/'
  const parts = s.split(/[\\/]/)
  const i = parts.findIndex((x) => x.startsWith(SCRATCH_TMP_PREFIX))
  if (i < 0) return ''
  const head = parts.slice(0, i + 1).join(sep)
  // `C:` 这类前缀在 Windows 上要保留分隔符，`resolve` 会补齐。
  return /^[A-Za-z]:/.test(head) ? head : resolve(head)
}

/**
 * Windows 下路径比较忽略大小写；POSIX 保持敏感。
 *
 * 判「两本账是不是同一本」必须用它：`C:\a` 与 `c:/a` 是同一个目录，
 * 按字符串不等会把同一本账读两遍——记录翻倍，`同名共 N 次` 直接报错数。
 */
export function samePath(a, b) {
  const norm = (p) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
  return norm(a) === norm(b)
}

/** 目录在不在。只用于「给名字找位置」，不判文件类型。 */
function childExists(dir, name) {
  try {
    statSync(join(dir, name))
    return true
  } catch {
    return false
  }
}

/** 扫描时跳过的目录：依赖与构建产物里的 `focus-guard` 不可能是我们的落点。 */
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage'])

/**
 * 状态目录名（2026-12-08 修）。
 *
 * `stateDir()` 返回 `<项目>/.focus-guard`（**带点**，见 `tempPath.mjs` 与 `resolveDataDir`），
 * 而这里原先只认不带点的 `focus-guard`——于是「盒子内部的账本与落点」永远找不到，
 * 内层资源一律被判成「外来命名」。夹具当年写的是 `join(outer, 'focus-guard')`，
 * 恰好与判据一致，所以测试一直绿——**夹具比真实多了一个能匹配的巧合**。
 *
 * 两种都认：带点是现役，不带点是旧结构/外部手造的盒子。
 */
const GUARD_DIR_NAMES = new Set(['.focus-guard', 'focus-guard'])

/** 嵌在别处的临时盒子最深能到几层（`fg-t-x/work/s1/home/.focus-guard/tmp` 已是 5 层）。 */
const NEST_DEPTH = 7

/**
 * 从一个盒子里面找出 `focus-guard` 目录，条件是它下面有 `has` 这个文件/目录。
 *
 * 只在这棵树里找，不在 `tmpdir()` 根上裸扫：用户 Temp 下可能有几百个无关目录，
 * 逐个 `readdir` 是拿他的磁盘换我们一次查询。`limit` 是条目预算，用完就返回已有结果——
 * 宁可少列一个，也不能让一次反查卡住终端。
 *
 * 一个遍历、两个用途：`nestedScratchOf` 找 `tmp`，`ledgerDirsIn` 找 `tmp-ledger.jsonl`。
 * 写两遍会变成两条重复块（结构异味闸按文本比，改过名的复制它照样认）。
 */
function findGuardDirs(root, limit, has) {
  const out = []
  const stack = [[root, 0]]
  let seen = 0
  while (stack.length) {
    const [d, depth] = stack.pop()
    if (depth > NEST_DEPTH) continue
    let names
    try {
      names = readdirSync(d)
    } catch {
      continue
    }
    for (const n of names) {
      if (++seen > limit) return out
      if (SKIP_DIRS.has(n)) continue
      const p = join(d, n)
      let st
      try {
        st = statSync(p)
      } catch {
        continue
      }
      if (!st.isDirectory()) continue
      if (GUARD_DIR_NAMES.has(n) && childExists(p, has)) out.push(p)
      else stack.push([p, depth + 1])
    }
  }
  return out
}

/** 盒子里自己的临时落点（`<盒子>/…/focus-guard/tmp`）。两层命名下内层资源都在这。 */
export function nestedScratchOf(root, limit = 800) {
  return findGuardDirs(root, limit, 'tmp').map((p) => join(p, 'tmp'))
}

/**
 * 盒子里自己的**账本**目录（`<盒子>/…/focus-guard` 且其下有 `tmp-ledger.jsonl`）。
 *
 * 为什么要找这个：账本跟着 `stateDir()` 走，而内层资源的 `stateDir()` 就在盒子里面
 * （`FG_STATE_DIR` 被指进沙箱时）。于是「谁造了内层那个文件」这条记录**不在**主账本里，
 * 而在盒子自己的账本里。查内层时只读主账本，永远只能靠路径猜——那正是之前的样子。
 */
export function ledgerDirsIn(root, limit = 800) {
  return findGuardDirs(root, limit, 'tmp-ledger.jsonl')
}

/** 三个落点：现役产物、状态目录、系统 temp 根（旧落点与「别名」盒子都在这）。 */
export function defaultRoots() {
  return [scratchDir(), stateDir(), resolve(tmpdir())]
}

/**
 * 给一个名字找位置。返回 `{ name, dir, path, via, note }`。
 *
 * 判据按可靠性排：
 *   1. 用户给了路径 → 就用它（`via: 'path'`），不猜；
 *   2. 账本里最后一条带 `dir` 的 make 行 → 它当时在哪（`via: 'ledger'`）。
 *      资源已经被删也照样能给位置——那正是「历史旧文件」要的答案；
 *   3. 磁盘现场扫（`via: 'disk'`）：三个落点各看一眼，再看 `tmpdir()` 下每个
 *      `fg-t-` 盒子内部的嵌套落点；
 *   4. 都不中时把「扫到的盒子账本」一并返回（`boxLedgers`）。内文件**可能根本没被创建**
 *      （`tempFile` 只给路径，写不写由调用方定），此时磁盘上什么都没有，唯一能回答
 *      "它当时在哪"的就是那本账——但读账本是反查端的事，本文件只负责把门牌号给出来
 *      （`tempLedger` 已经 import 本文件，这里再读它就成环了）。
 *
 * 全都不中时 `via: 'none'` 且 `note` 写清「为什么查不到」——「查不到」与「不存在」
 * 不是一件事，输出层必须能区分，否则用户会以为它从没存在过。
 */
export function locateTemp(target, { rows = [], roots = defaultRoots(), limit = 4000 } = {}) {
  const raw = String(target || '')
  const name = raw.split(/[\\/]/).filter(Boolean).pop() || ''
  if (!name) return { name: '', dir: '', path: '', via: 'none', note: '空名字' }

  if (hasSeparator(raw)) {
    const path = resolve(raw)
    return withLedger({ name: basename(path), dir: dirname(path), path, via: 'path', note: '' })
  }

  // 账本：倒着找最后一条带落点的 make 行。`dir` 是 2026-12-07 起才记的，
  // 旧账本没有这一列——那就落到磁盘扫描，而不是当作「账本没记过」。
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]
    if (r && r.op === 'make' && r.name === name && r.dir) {
      return withLedger({ name, dir: r.dir, path: join(r.dir, name), via: 'ledger', note: '' })
    }
  }

  // 磁盘：三个落点 + 每个盒子里自己的落点，一次遍历顺带收集盒子账本。
  const boxes = scanBoxes(roots, limit)
  for (const dir of [...roots, ...boxes.tmps]) {
    if (childExists(dir, name)) return withLedger({ name, dir, path: join(dir, name), via: 'disk', note: '' })
  }

  return {
    name,
    dir: '',
    path: '',
    via: 'none',
    // 磁盘上没有，不代表从没存在过：这些盒子账本里可能记着它。
    boxLedgers: boxes.ledgers,
    note: '账本没有带落点的记录，三个落点与嵌套盒子内也都没找到——它可能已被清理，或被别处的同名目录占着',
  }
}

/** 树内的路径再补一条「这个盒子自己的账本在哪」——内层资源的记录就写在那本里。 */
function withLedger(loc) {
  if (!loc.dir) return loc
  // 落点形如 `<盒子>/…/focus-guard/tmp` 时，账本就在它上一层；否则（查的是状态目录、
  // 或更远的路径）退回整棵树的根上找。
  const box = boxRootOf(loc.dir)
  const tree = box || (isUnderTempTree(loc.dir) ? treePathOf(loc.dir) : '')
  if (!tree) return loc
  const dirs = ledgerDirsIn(tree, 800)
  // 多本时取路径最深的那本：盒子里的沙箱还会再带一本，浅的那本是外层的。
  const deepest = dirs.sort((a, b) => b.length - a.length)[0]
  return deepest ? { ...loc, ledgerDir: deepest } : loc
}

/**
 * 落点之外，再补上「嵌在某个盒子里」的临时区与账本。
 *
 * 只对 `tmpdir()` 下 `fg-t-` 开头的盒子做：嵌套的唯一来源就是
 * `FG_STATE_DIR` 被指进某个沙箱，而那个沙箱本身在我们的命名空间里。
 */
function scanBoxes(roots, limit) {
  const tmps = []
  const ledgers = []
  const seen = new Set()
  for (const root of roots) {
    let names
    try {
      names = readdirSync(root)
    } catch {
      continue
    }
    // root 自己就在临时树里时，它的子项**不一定叫 `fg-t-`**：两层命名下，嵌在树里的
    // 盒子只留 `<label>-<随机>`（测试沙箱就是这样，`home/tmp/outer-boxAWw`）。
    // 只按前缀筛会把这种盒子整批漏掉——内层套内层时，反查正好断在这一步。
    //
    // 不在树里的 root（真实 `%TEMP%`）也放宽到整个命名空间（2026-12-08）：测试沙箱
    // 是 `fg-<tag>-<随机>`，**不带 `fg-t-`**。按 `fg-t-` 筛会把崩溃后残留的沙箱整批跳过，
    // 于是它里面的内层资源给裸名就查不到——而「查不到」在报告里与「不存在」长得一样。
    // 成本有界：`%TEMP%` 里 `fg-` 条目是十几到几十个，每个盒子一次有上限的遍历。
    const loose = isUnderTempTree(root)
    for (const n of names) {
      if (!loose && !/^(fg-|focus-guard)/.test(n)) continue
      // 一个盒子可能被 root 列两次（`scratchDir()` 就在某个盒子里时），按绝对路径去重。
      const box = join(root, n)
      if (seen.has(box.toLowerCase())) continue
      seen.add(box.toLowerCase())
      for (const g of findGuardDirs(box, limit, 'tmp')) {
        tmps.push(join(g, 'tmp'))
        if (childExists(g, 'tmp-ledger.jsonl')) ledgers.push(g)
      }
    }
  }
  return { tmps, ledgers }
}
