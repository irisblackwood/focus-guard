/**
 * 面板汇总的纯函数（tools/lib/panel-core.mjs，2026-12-07）
 *
 * 从 `collect-panel.mjs` 里抽出来的原因只有一个：**它原先只能整体跑**。
 * 那个脚本在模块加载期就 `sessionsDirOrExit()`，再用顶层 await 读会话——
 * 于是「命中率算得对不对」这件事没有任何办法用夹具问一遍，
 * 只能等哪天面板里抄错一个数、人肉看出来。
 *
 * 抽出边界：**只做算术，不做 I/O**。会话结构指标由调用方以回调传入
 *（`structureFor(sid)`）；汇率也从调用方给。这样这一层可以喂任意输入。
 */

/** 官方价目（USD / 1M tokens）：缓存命中 / 未缓存 / 输出；高峰 = 空闲 ×2。 */
export const PRICE_OFFPEAK = { cacheRead: 0.003, uncached: 0.15, output: 0.6 }
export const PRICE_PEAK = { cacheRead: 0.006, uncached: 0.3, output: 1.2 }

/** 北京时间 09–12 点 / 14–18 点、且为工作日 → 峰时。 */
export function isPeak(at) {
  const d = at ? new Date(at) : new Date()
  // 转北京时间
  const bj = new Date(d.getTime() + (d.getTimezoneOffset() + 480) * 60000)
  const dow = bj.getDay()
  const minutes = bj.getHours() * 60 + bj.getMinutes()
  if (dow === 0 || dow === 6) return false
  return (minutes >= 540 && minutes < 720) || (minutes >= 840 && minutes < 1080)
}

/** 中位数；空集返回 null（不返回 0——0 会被读成「测出来是零」）。 */
export function median(values) {
  const v = values.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b)
  if (!v.length) return null
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2
}

/**
 * 汇总每轮面板数字。
 *
 * @param {object[]} runs 面板行（total / uncached / cacheRead / output / panelCost / sid / at）
 * @param {{ usdCny?: number, structureFor?: (sid: string) => object|null, minRuns?: number }} [opts]
 */
export function summarize(runs, opts = {}) {
  const usdCny = opts.usdCny ?? 7.1
  const structureFor = opts.structureFor || (() => null)
  const minRuns = opts.minRuns ?? 5

  const rows = runs.map((r) => {
    const peak = isPeak(r.at)
    const price = peak ? PRICE_PEAK : PRICE_OFFPEAK
    const total = Number(r.total) || 0
    const uncached = Number(r.uncached) || 0
    const cacheRead = Number(r.cacheRead) || 0
    const output = Number(r.output) || 0
    const sum = uncached + cacheRead + output
    const cost = (cacheRead * price.cacheRead + uncached * price.uncached + output * price.output) / 1e6
    const hit = cacheRead + uncached > 0 ? (cacheRead / (cacheRead + uncached)) * 100 : null
    const st = structureFor(r.sid)
    return {
      run: r.run ?? null,
      sid: r.sid || null,
      at: r.at || null,
      peak,
      total,
      uncached,
      cacheRead,
      output,
      sum,
      // 三列之和与总 token 不等 → 面板抄错了或口径变了，两者都不是「噪声」。
      sumMatches: total ? sum === total : null,
      hitRate: hit,
      cost,
      costCNY: Number((cost * usdCny).toFixed(6)),
      panelCost: r.panelCost == null ? null : Number(r.panelCost),
      // 面板成本是 ¥，故与 costCNY 比；差额 >0.002 视为口径不一致
      costDelta: r.panelCost == null ? null : Number((cost * usdCny - Number(r.panelCost)).toFixed(6)),
      steps: st && st.found ? st.steps : null,
      denies: st && st.found ? st.denies : null,
      elapsedSec: r.elapsedSec ?? (st && st.found ? st.elapsedSec : null),
      structureFound: Boolean(st && st.found),
    }
  })

  return {
    runs: rows,
    median: {
      total: median(rows.map((x) => x.total)),
      uncached: median(rows.map((x) => x.uncached)),
      cacheRead: median(rows.map((x) => x.cacheRead)),
      hitRate: median(rows.map((x) => x.hitRate)),
      cost: median(rows.map((x) => x.cost)),
      steps: median(rows.map((x) => x.steps)),
      denies: median(rows.map((x) => x.denies)),
      elapsedSec: median(rows.map((x) => x.elapsedSec)),
    },
    n: rows.length,
    // 不足 5 轮不得当结论：这是 BENCH.md 的 A/B 协议，写在代码里，省得每次靠人记。
    note: rows.length < minRuns ? `样本不足 ${minRuns} 轮：仅方向参考，不得作为结论（BENCH.md A/B 协议）` : '达到 ≥5 轮，可作为基线',
  }
}

/** 表格单元格格式化：`null` 一律给 `—`（0 与「没有」不能同形）。 */
export function fmt(v, digits = 0) {
  if (v == null || Number.isNaN(v)) return '—'
  return digits ? Number(v).toFixed(digits) : String(Math.round(v))
}
