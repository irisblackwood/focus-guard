// @layer 外围 · 母版
/**
 * 临时资源命名（2026-12-05）
 *
 * 格式：`fg-t-<label>-<yyyymmddThhmmss>-<后缀>[.ext]`
 *
 * **内层另有一形**（2026-12-07）：已经在临时树里造的资源只留 `<label>-<后缀>`。
 * 前缀与时间戳由外层那条路径负责——否则 `FG_STATE_DIR` 一指进沙箱，就变成
 * `…/fg-t-outer-…/tmp/fg-t-inner-…` 一层套一层，看着吵、还白占二十来个字符的路径预算。
 *
 * 三段各有各的用途，缺一段就少一种判据：
 *   · `label`  —— 谁造的。优先用源码推导的**函数名**（`materializeClient`），回退调用方给的 tag。
 *     只靠 tag 时，`fg-t-test-…` 看不出是夹具还是测试自己造的；函数名是唯一的。
 *   · 时间     —— **用户时区**的本地时间。UTC 会把「下午五点造的」写成「早上九点」，
 *     而判断"是不是刚才那次跑的"正是靠这个时间。时区由 `env.mjs` 校验，取不到退 UTC。
 *   · 后缀     —— `mkdtemp` 的原子随机段 / `tempFile` 的 `pid-seq`，防同秒碰撞。
 *
 * **为什么名字里不带父文件哈希**（2026-12-05）：`label` 与哈希是同一件事的两种说法——
 * 都是「谁造的」。名字里留一个就够，另一个在账本里（`site` / `frames` / 调用点清单），
 * 反查时读账本即可。名字每多一段就多 7 字符，而临时根会被测试套层层嵌套，
 * 路径上限（Windows 实测 246）比名字好看重要得多。
 *
 * 为什么单独一个文件：`temp.mjs` 已贴 400 行阈值，而命名是**产生端与反查端的共同契约**，
 * 谁都不该独占。放这里，两边都 import，依赖单向（本文件不 import 它们）。
 *
 * 2026-12 再搬进来一件：**调用点怎么读**（`callerChain` / `frameOf` / `relSite`）。
 * label 的取值本来就是 `frames[0].fn`，读栈与起名之间没有可切的缝——分在两处时，
 * 改过滤规则（比如把 `temp.mjs` 这一帧剔掉）要同时改两边才说得通。
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { timeZone } from './env.mjs'

/** 产生端与清理端共用这一个前缀：改命名只改这里，`scratch.mjs` 的正则由它生成。 */
export const SCRATCH_TMP_PREFIX = 'fg-t-'

const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
/** 本文件名。`callerChain` 要把自己这一帧剔掉，否则链首永远是它。 */
const SELF = basename(fileURLToPath(import.meta.url))

/**
 * tag 只留字母数字下划线横线：它会进文件名，也进 `scratch` 的判据。
 *
 * 顺带剥掉调用方自带的 `fg-` / `fg-t-` 前缀——前缀由本模块统一给，
 * 调用方只该给「这件事叫什么」。
 */
export function normTag(tag) {
  const t = String(tag || 'x')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .replace(/^fg-(?:t-)?/, '')
    .replace(/^[-_]+|[-_]+$/g, '')
  return t.slice(0, 24).replace(/[-_]+$/, '') || 'x'
}

/**
 * 调用点在仓内的相对形态；安装态（`node_modules` 里）保持原样。
 * 与 `PKG_ROOT` 同界：账本里的 `site` 一律是「相对 `packages/core` 的路径:行」。
 */
function relSite(file) {
  const f = file.replace(/\\/g, '/')
  const p = PKG_ROOT.replace(/\\/g, '/')
  return f.startsWith(p + '/') ? f.slice(p.length + 1) : f
}

/** 从一行栈里抽出 `路径:行` 与**函数名**；不是栈行返回 null。
 *
 * 函数名是 2026-12-05 补的：只给 `文件:行` 时，`harness.mjs:42` 这种转发点看不出
 * 是 `sandbox()` 还是 `tempDir()` 被调的——同一个文件里两个入口，整改方向不同。
 * 栈里本来就有，丢掉等于自己把证据扔了。 */
function frameOf(ln) {
  if (!/^\s*at /.test(ln)) return null
  // 三处必须跳过：node 内部、本文件（`callerChain` 自己）、及其调用者 `temp.mjs`。
  // 后两个是「统一入口」的包装层，谁都不代表「谁要的这个资源」——留着的话
  // `labelOf` 会拿到 `tempDir` 或 `callerChain` 当函数名，所有临时文件同一个 label。
  if (ln.includes('node:') || ln.includes(SELF) || ln.includes('temp.mjs')) return null
  const m = ln.match(/:(\d+):(\d+)\)?\s*$/)
  if (!m) return null
  const head = ln.slice(0, ln.length - m[0].length).replace(/^\s*at\s+/, '')
  let fn = ''
  let file = head
  const paren = head.lastIndexOf('(')
  if (paren >= 0) {
    fn = head.slice(0, paren).replace(/^async\s+/, '').trim()
    file = head.slice(paren + 1)
  }
  return { site: `${relSite(file.replace(/^file:\/\/\/?/, ''))}:${m[1]}`, fn: fn || '<module>' }
}

/**
 * 调用链（最多三帧），不只是第一帧。
 *
 * 为什么不用「拿 tag 反 grep 源码」：tag 经常经 helper 转发
 * （`harness.sandbox(tag)` → `tempDir(tag)`），grep 追不到源头。
 * 为什么不用「只取第一帧」：转发时第一帧是**夹具**（`tests/lib/harness.mjs:42`），
 * 而用户问的是「谁要的这个沙箱」——那在第二帧。只留一帧等于把"谁盖章"当成"谁要的"。
 *
 * 2026-12 从 `temp.mjs` 搬来：`labelOf` 读的就是 `frames[0].fn`，读栈与起名是同一件事。
 */
export function callerChain() {
  const stack = new Error().stack
  if (!stack) return []
  const out = []
  const seen = new Set()
  for (const ln of stack.split('\n').slice(1)) {
    const f = frameOf(ln)
    if (!f || seen.has(f.site)) continue // 同一文件的包装层不重复记
    seen.add(f.site)
    out.push(f)
    if (out.length >= 3) break
  }
  return out
}

/**
 * 名字的中间段：函数名优先，回退 tag。
 *
 * `TestContext.<anonymous>` / `<module>` 这类不是「谁造的」，回退到 tag——
 * 报一个谁都认不出的名字，等于没有名字。
 */
export function labelOf(tag, frames) {
  const fn = frames && frames[0] && frames[0].fn
  const usable = fn && fn !== '<module>' && !/anonymous/i.test(fn) ? fn : ''
  return normTag(usable || tag)
}

/** 父文件 → 内容哈希前 6 位。读不到返回空串（名字里省掉这一段，不留假哈希）。 */
const HASH_CACHE = new Map()
export function fileHash(site) {
  const m = String(site || '').match(/^(.*):\d+$/)
  if (!m) return ''
  const file = m[1]
  if (!HASH_CACHE.has(file)) {
    try {
      HASH_CACHE.set(file, createHash('sha256').update(readFileSync(join(PKG_ROOT, file))).digest('hex').slice(0, 6))
    } catch {
      HASH_CACHE.set(file, '')
    }
  }
  return HASH_CACHE.get(file)
}

/** 用户时区的 `yyyymmddThhmmss`。取不到时区就退 UTC，并在账本里另有记录。 */
export function stamp(now = new Date()) {
  const { tz } = timeZone()
  let s
  try {
    s = now.toLocaleString('sv-SE', { timeZone: tz })
  } catch {
    s = now.toISOString().slice(0, 19).replace(' ', 'T')
  }
  // sv-SE 给 `2026-12-05 17:34:20`；去掉分隔符再插 T，得到 15 字符。
  const digits = s.replace(/[-: ]/g, '')
  return `${digits.slice(0, 8)}T${digits.slice(8, 14)}`
}

/**
 * 名字主体：够短就用完整契约，路径太深逐段退让（先舍时间、再截 label）。
 *
 * Windows 的 `MAX_PATH` 标称 260，实测 `mkdtempSync` 在**总长 246 通过、248 抛
 * `ENAMETOOLONG`**（再长反而报 `ENOENT`，长得像"父目录不存在"，最容易误诊）。
 * 而临时根**会被再套进去**：全量测试的隔离根、每个文件的沙箱、沙箱里的 home，
 * 一层层串下来实测 264 字符。所以长度是**必须**让路的约束。
 *
 * 退让顺序按信息价值排：时间只是「是不是刚才那次」的加速判据（账本有 `at`），
 * label 是「谁造的」——先舍时间，label 只截不弃。
 */
export const MAX_PATH_TOTAL = 238

export function stemFor(tag, frames, dir) {
  const label = labelOf(tag, frames)
  // +7：分隔符 1 + mkdtemp 的 6 位随机段；文件名另有 `-pid-seq.ext`，一并在预算内。
  const fit = (s) => dir.length + 1 + s.length + 7 <= MAX_PATH_TOTAL
  const full = `${SCRATCH_TMP_PREFIX}${label}-${stamp()}`
  if (fit(full)) return full
  // 兜底：按剩余长度截断 label。退化成 `fg-t-<几个字>` 也胜过抛 `ENAMETOOLONG`——
  // 账本里仍有完整信息，名字还能被清理端认出来。
  const room = MAX_PATH_TOTAL - dir.length - 1 - 7 - SCRATCH_TMP_PREFIX.length
  return `${SCRATCH_TMP_PREFIX}${label.slice(0, Math.max(1, room))}`
}

/**
 * 从名字里抽 tag。只用于「账本没命中时给 grep 候选」，不参与判定。
 *
 * 按特异性从高到低试：新形态（时间戳）→ 12-05 前的现役形态 → 旧代 `fg-<tag>-<pid>-<ts>`。
 * 新形态的 label 自身可含 `-`，所以用非贪婪 + 右侧锚定。
 */
export function tagOf(name) {
  const leaf = String(name || '').split(/[\\/]/).filter(Boolean).pop() || ''
  let m = leaf.match(/^fg-t-(.+?)-\d{8}T\d{6}-/)
  if (m) return m[1]
  m = leaf.match(/^fg-t-(.+)-[A-Za-z0-9]{6}$/)
  if (m) return m[1]
  m = leaf.match(/^fg-t-(.+?)-\d+-[a-z0-9]+(?:\.[A-Za-z0-9]+)?$/)
  if (m) return m[1]
  m = leaf.match(/^fg-(.+?)-\d+-?\d*(?:\.[A-Za-z0-9]+)?$/)
  if (m) return m[1]
  m = leaf.match(/^fg-(.+?)(?:\.[A-Za-z0-9]+)?$/)
  return m ? m[1] : ''
}
