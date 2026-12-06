/**
 * 从 `文件:行` 反推「人怎么读这个位置」（2026-12-05）
 *
 * 从 `tmp-why.mjs` 拆出来的原因：那个文件已经 421 行，越过 400 阈值（结构异味闸）。
 * 拆的判据不是「行数够了」，是这三件事本来就不是一类——`tmp-why.mjs` 负责**查账本**，
 * 这里负责**把一行栈翻译成人能读的坐标**。前者依赖运行记录，后者只依赖源码。
 *
 * 三个函数各回答一个问题：
 *   · `moduleOf`           —— 哪个模块（`src/core` → `core`，`tests/lib` → `tests`）
 *   · `enclosingFunction`  —— 哪个函数（该行所属的命名函数）
 *   · `contextOf`          —— 哪个测试（最近的 `test('标题')`）
 *
 * ## 为什么函数名以源码为准，不以栈为准
 *
 * V8 会把 `harness.sandbox()` 这类薄封装**内联**掉，栈里直接少一帧——`tempDir` 的
 * 调用方显示成测试文件，而不是 `harness.mjs:42`。从 `site` 所在行往上找最近的
 * `function` / `const x = (` 不会内联，代价只是一次读文件（按文件缓存）。
 *
 * 先撞到 `test(` / `describe(` 就停：那说明当前在**匿名测试回调**里，再往上那个命名
 * 函数是文件里另一个函数（实测报出过 `keys()` / `scanFor()`），比不给还误导。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stateDir } from '../../src/core/tempPath.mjs'
import { fileHash } from '../../src/core/tempName.mjs'

/**
 * 路径 → 模块。`src/core/temp.mjs` → `core`，`tests/lib/harness.mjs` → `tests`。
 *
 * 用目录段而不是模块表的 id：调用点遍布 `tests/`、`tools/`、`src/`，模块表只覆盖
 * 源码与配套模块，测试夹具一律落在表外。目录段不会漏，也不需要维护第二份清单。
 */
export function moduleOf(site) {
  const s = String(site || '')
  const m =
    s.match(/^(?:packages\/core\/)?src\/([a-z0-9-]+)\//) ||
    s.match(/^(?:packages\/core\/)?(tools|tests|docs|skills|hooks|assets)\//)
  return m ? m[1] : ''
}

/** 文件 → 行数组。`--all` 会对几十个名字问同一个文件，缓存一次就够。 */
const FILE_CACHE = new Map()
function linesOf(file, pkgRoot) {
  if (!FILE_CACHE.has(file)) {
    try {
      FILE_CACHE.set(file, readFileSync(join(pkgRoot, file), 'utf8').split('\n'))
    } catch {
      FILE_CACHE.set(file, null)
    }
  }
  return FILE_CACHE.get(file)
}

/** `site` 拆成 `{ file, line }`；不是 `文件:行` 形态返回 null。 */
function split(site) {
  const m = String(site || '').match(/^(.*):(\d+)$/)
  return m ? { file: m[1], line: Number(m[2]) } : null
}

/**
 * 调用点清单（`tmp-sites.mjs --sync` 生成）。反查优先读它，省掉逐次扫源码。
 *
 * 只在 hash 对得上时采信：清单记的是「上次扫的时候」，代码一改就过期。
 * 过期不用报错——回退实时推断即可，`tmp-sites --check` 负责把过期说出来。
 */
let SITES
function sitesLedger() {
  if (SITES !== undefined) return SITES
  try {
    SITES = JSON.parse(readFileSync(join(stateDir(), 'tmp-sites.json'), 'utf8'))
  } catch {
    SITES = null
  }
  return SITES
}

/** 清单里这个位置的函数名；清单缺失/过期/没覆盖到都返回 null（交给实时推断）。 */
function fnFromSites(at) {
  const data = sitesLedger()
  const rec = data && data.files && data.files[at.file]
  if (!rec) return null
  if (rec.hash !== fileHash(`${at.file}:1`)) return null
  const hit = (rec.sites || []).filter((s) => s.line <= at.line).sort((a, b) => b.line - a.line)[0]
  return hit ? hit.fn : null
}

/** 该行所属的命名函数。匿名测试回调里返回空串（交给 `contextOf`）。 */
export function enclosingFunction(site, pkgRoot) {
  const at = split(site)
  if (!at) return ''
  const fromLedger = fnFromSites(at)
  if (fromLedger !== null) return fromLedger
  const lines = linesOf(at.file, pkgRoot)
  if (!lines) return ''
  const i0 = Math.min(at.line - 1, lines.length - 1)
  // 往上 200 行：`harness.mjs` 那种「导出函数在前、调用在中间」的写法也在范围内。
  for (let i = i0; i >= 0 && i > i0 - 200; i--) {
    const t =
      lines[i].match(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/) ||
      lines[i].match(/^\s*(?:export\s+)?const\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\(/)
    if (t) return t[1]
    if (/^\s*(?:test|it|describe)\(/.test(lines[i])) return ''
  }
  return ''
}

/** 最近的 `test('标题')` / `describe(...)`。只往上 60 行：再远就不是这个测试了。 */
export function contextOf(site, pkgRoot) {
  const at = split(site)
  if (!at) return ''
  const lines = linesOf(at.file, pkgRoot)
  if (!lines) return ''
  const i0 = Math.min(at.line - 1, lines.length - 1)
  for (let i = i0; i >= 0 && i > i0 - 60; i--) {
    const t = lines[i].match(/^\s*(?:test|it|describe)\(\s*['"`]([^'"`]{1,80})['"`]/)
    if (t) return t[1]
  }
  return ''
}
