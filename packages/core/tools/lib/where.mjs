/**
 * 报点定位（tools/lib/where.mjs，2026-11-30）——工具链共用件，零依赖。
 *
 * 为什么单独抽出来：闸门报「哪个文件第几行」时，全仓有 20 处 finding 直接把 `line: 1` 写死。
 * 那不是一个位置，是「文件第一行」——看着像定位，实际把人送到错误的地方。
 * Python 的 traceback 之所以可信，是因为它给的每一行都是真的、可跳转的；
 * **报点一旦有假，人就会学会不看报点**，闸门也就只剩下一个 exit code。
 *
 * 三条纪律：
 *   ① 找不到真行号就返回 0，**不拿 1 顶替**；
 *   ② 渲染时 line<=0 只给文件名（`path/file.mjs`），不给 `:0`，也不给 `:1`；
 *   ③ 行号一律 1-based，与编辑器、编译器、`grep -n` 一致。
 *
 * `line: 0` 有且只有一个意思：**病灶是整份文件**（超长、格式坏了、文件还没建），
 * 不是"某个想不起来的行"。所以它合法地存在，只是不冒充一个具体位置。
 *
 * 反向约束：本模块只做「文件 + 行号 + 那一行原文」，**不做语义判断**。
 * 判据各自知道自己要找什么（模块 id、路径字面量、`<!-- key -->`），
 * 定位是纯机械的事，混进来就会变成第二个判据。
 */
import { readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { enclosingFunction } from './site-locate.mjs'

/** 原文预览的截断长度：够看清写的是什么，又不至于把终端撑爆。 */
const SRC_MAX = 120

/** 字节偏移 → 1-based 行号。 */
export function lineAt(text, offset) {
  if (!(offset >= 0)) return 0
  let line = 1
  for (let i = 0; i < offset && i < text.length; i += 1) if (text[i] === '\n') line += 1
  return line
}

/**
 * 第一次出现的位置所在的**行号**；`needle` 可为字符串或正则。
 * 找不到返回 0——这是本模块与旧写法最根本的区别：宁可没有，也不给假值。
 */
export function lineOf(text, needle) {
  if (typeof text !== 'string' || !text) return 0
  if (needle instanceof RegExp) {
    const re = needle.global ? needle : new RegExp(needle.source, `${needle.flags}g`)
    const m = re.exec(text)
    return m ? lineAt(text, m.index) : 0
  }
  const k = text.indexOf(needle)
  return k < 0 ? 0 : lineAt(text, k)
}

/**
 * 所有出现处的行号（去重、保序）。
 *
 * 为什么需要"第 n 次"：同一个路径字面量被两个模块登记时，重叠判据要报**后来那张**，
 * 报第一张等于指回没错的那一行。
 */
export function linesOf(text, needle) {
  if (typeof text !== 'string' || !text) return []
  const seen = new Set()
  const out = []
  if (needle instanceof RegExp) {
    const re = needle.global ? needle : new RegExp(needle.source, `${needle.flags}g`)
    let m
    while ((m = re.exec(text))) {
      const line = lineAt(text, m.index)
      if (!seen.has(line)) out.push(line)
      seen.add(line)
      if (!m[0]) re.lastIndex += 1 // 空匹配会原地打转
    }
    return out
  }
  let from = 0
  for (;;) {
    const k = text.indexOf(needle, from)
    if (k < 0) break
    const line = lineAt(text, k)
    if (!seen.has(line)) out.push(line)
    seen.add(line)
    from = k + Math.max(1, needle.length)
  }
  return out
}

/** 取第 n 行的原文（去首尾空白、超长截断）；越界或空行返回 ''。 */
export function sourceLine(text, line) {
  if (typeof text !== 'string' || !(line > 0)) return ''
  const row = text.split('\n')[line - 1]
  if (row == null) return ''
  const t = row.trim()
  return t.length > SRC_MAX ? `${t.slice(0, SRC_MAX)}…` : t
}

/** `file:line`；行号未知时只给文件名。**永不输出 `:0` 或替身 `:1`。** */
export function where(file, line) {
  const f = String(file || '').replace(/\\/g, '/')
  return line > 0 ? `${f}:${line}` : f
}

/**
 * 正则转义：版本号、模块 id 里的 `.` `(` 不转义会匹配任意字符，定位就漂到别处去了。
 *
 * 抽出来是因为已经有第二处手写同一串 `replace(/[.*+?^${}()|[\]\\]/g, '\\$&')`——
 * 那种式子抄第二遍时最常漏掉 `]` 或 `\\`，而漏掉之后不报错，只是偶尔定位失灵。
 */
export function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 三段一起取，省得调用方自己 split 一遍。 */
export function locate(file, text, needle) {
  const line = lineOf(text, needle)
  return { file, line, src: sourceLine(text, line) }
}

/**
 * 读文件并取出第 line 行的原文——供 `--where` 显示"出错的那一行"。
 * 读不到就返回 ''：报点失败不该让闸门自己崩掉（那是二级故障，不该盖住一级问题）。
 */
export function sourceOf(file, line, root) {
  if (!file || !(line > 0)) return ''
  try {
    const abs = isAbsolute(file) ? file : join(root || '.', file)
    return sourceLine(readFileSync(abs, 'utf8'), line)
  } catch {
    return ''
  }
}

/**
 * 单条 finding 的渲染，全仓闸门统一走这里。
 *
 * 默认一行：`file:line · fn()\t[rule] detail`——沿用既有格式，改动只在"行号变真"。
 * `withSource` 时追加一行缩进原文，像 traceback 那样把上下文摆在眼前。
 *
 * 函数名（2026-12-05）：报点只有行号时，人还得打开文件找"这行在哪个函数里"，
 * 于是红一次就要回查一次。带函数名是**一次给全**：位置、所属函数、原因同屏。
 * 定位走 `site-locate.mjs`（与反查同一套：源码推断，不信栈——V8 会内联薄封装）。
 * 取不到就只给行号，不编一个函数名出来。
 */
export function renderFinding(f, { root, withSource = false } = {}) {
  const fn = root && f.line > 0 ? enclosingFunction(`${f.file}:${f.line}`, root) : ''
  const head = `${where(f.file, f.line)}${fn ? ` · ${fn}()` : ''}\t[${f.rule || f.kind}] ${f.detail}`
  if (!withSource) return head
  const src = sourceOf(f.file, f.line, root)
  return src ? `${head}\n    │ ${src}` : head
}
