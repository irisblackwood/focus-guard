/**
 * 版本号比较（2026-12-06）——预发布版本进入发布面之后的唯一比较器。
 *
 * 为什么单独成文件：同一个「谁新谁旧」此前在三个地方各写了一遍，而且三份都只认
 * `x.y.z`——`3.5.5-vega.1` 一进来，`split('.').map(Number)` 得到 `NaN`：
 *   · `acceptance.test.mjs` 的 `cmp()` 返回 `NaN`，`NaN >= 0` 为假 → 「版本落后」假红；
 *   · `docs-core.mjs` 的 `cmpVersion()` 因段数不等于 3 直接返回 0 → 该报的落后不报；
 *   · `version.mjs` 拿字符串全等比较，`3.5.5` 与 `3.5.5-vega.1` 判成不一致。
 *
 * 语义按 semver 2.0.0 §11：核心三段按数值比；有预发布标识的**低于**同核心的正式版；
 * 标识符之间，纯数字按数值比、数字低于字母、字母按字典序；前缀全同则短的更低。
 *
 * 只做比较，不做校验——合法性由 `version.mjs` 的 `SEMVER` 正则把关。
 */

/** `3.5.5-vega.1` → `{ core: [3,5,5], pre: ['vega','1'] }`；无预发布时 `pre` 为空数组。 */
export function parseVersion(v) {
  const s = String(v == null ? '' : v).trim()
  const dash = s.indexOf('-')
  const coreText = dash < 0 ? s : s.slice(0, dash)
  const preText = dash < 0 ? '' : s.slice(dash + 1)
  const core = coreText.split('.').map((n) => Number(n))
  if (core.length !== 3 || core.some((n) => !Number.isFinite(n))) return null
  return { core, pre: preText ? preText.split('.') : [] }
}

/** 正式版本号：去掉预发布后缀。`3.5.5-vega.1` → `3.5.5`。 */
export function baseVersion(v) {
  const s = String(v == null ? '' : v).trim()
  const dash = s.indexOf('-')
  return dash < 0 ? s : s.slice(0, dash)
}

/** 是否预发布。 */
export function isPrerelease(v) {
  return String(v == null ? '' : v).includes('-')
}

/**
 * 比较：a > b 返回 1，a < b 返回 -1，相等 0。
 * 任一侧解析不了返回 0（与旧实现同口径：判不了就不判，别拿解析失败当落后）。
 */
export function cmpVersion(a, b) {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (!pa || !pb) return 0
  for (let i = 0; i < 3; i += 1) {
    if (pa.core[i] !== pb.core[i]) return pa.core[i] > pb.core[i] ? 1 : -1
  }
  // 核心相同：没有预发布标识的更高（3.5.5 > 3.5.5-vega.1）。
  if (!pa.pre.length && !pb.pre.length) return 0
  if (!pa.pre.length) return 1
  if (!pb.pre.length) return -1
  const n = Math.min(pa.pre.length, pb.pre.length)
  for (let i = 0; i < n; i += 1) {
    const x = pa.pre[i]
    const y = pb.pre[i]
    const nx = /^\d+$/.test(x)
    const ny = /^\d+$/.test(y)
    if (nx && ny) {
      const dx = Number(x)
      const dy = Number(y)
      if (dx !== dy) return dx > dy ? 1 : -1
    } else if (nx !== ny) {
      // 数字标识符低于字母标识符。
      return nx ? -1 : 1
    } else if (x !== y) {
      return x > y ? 1 : -1
    }
  }
  if (pa.pre.length === pb.pre.length) return 0
  return pa.pre.length > pb.pre.length ? 1 : -1
}
