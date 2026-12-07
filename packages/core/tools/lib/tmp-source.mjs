/**
 * 反查的**源码侧**：现役候选与 git 追溯（2026-12-07）
 *
 * 从 `tmp-why.mjs` 搬出来，两个原因：
 *   1. 那个文件已到 391 行，再往里加东西就顶 400 行阈值（结构异味闸）；
 *   2. 「账本没命中时去哪儿找产生点」本来就是独立判据——扫源码、翻 git，
 *      与「读账本、算下落」不是一件事，混在一起只能靠注释分隔。
 *
 * 这一层给的都是**候选**，不是结论：`tempDir(tag)` 这类转发点抓不到，
 * 而转发恰恰是 tag 追不到源头的常见形态。调用方的措辞必须保留「候选」二字。
 */
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** `packages/core`。本文件在 `tools/lib/` 下，所以向上两层。 */
const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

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
 * 只在账本没命中时用。每次只扫一次并缓存——`--all` 会对几十个名字问同一个问题。
 */
let SOURCES = null
export function callSites(tag) {
  if (!tag) return []
  if (!SOURCES) SOURCES = ['tests', 'tools', 'src'].flatMap((d) => walk(join(PKG, d)))
  const esc = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`temp(?:Dir|File)\\(\\s*['"]${esc}['"]`)
  const hits = []
  for (const f of SOURCES) {
    const lines = readFileSync(f, 'utf8').split('\n')
    lines.forEach((ln, i) => {
      // 注释里的示例不算调用点：它不会执行，报出来只是把候选列表变长。
      if (/^\s*(\*|\/\/)/.test(ln)) return
      if (re.test(ln)) hits.push(`${relative(PKG, f).replace(/\\/g, '/')}:${i + 1}  ${ln.trim().slice(0, 64)}`)
    })
  }
  return hits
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
export function gitHistory(tag) {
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
