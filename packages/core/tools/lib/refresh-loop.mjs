/**
 * 生成物刷新的定点循环（2026-12-01）
 *
 * ## 起因
 *
 * `docs/STATUS.md` 的表里有一列「适用版本 / 最后核对」，那些值来自各文档自己的状态头；
 * 而 `docs/MODULES.md` 也是一份生成物，它的状态头日期由 `modules:sync` 写。
 * 于是存在一条**生成物依赖生成物**的链：
 *
 *     modules:sync  →  MODULES.md 的状态头日期  →  docs:status  →  STATUS.md
 *
 * 钩子原先按固定顺序单趟跑（`docs:status` 在前），结果表渲染时读到的是**昨天**的日期；
 * 紧接着 `modules:sync` 把日期改成今天，`STATUS.md` 立刻又 stale。
 * 表现为：`status-table-stale` 必红，且**重提也好不了**——因为每次都是同一条错误顺序。
 *
 * ## 判据
 *
 * 单趟刷新能否成立，取决于「有没有某个生成物读另一个生成物」。这个前提会变
 * （今天两个，明天可能三个），所以**顺序只是加速收敛的建议，不是保证**。
 * 保证只有一条：**跑到生成物不再变化为止**。
 *
 * 反过来，如果跑满上限还在变，说明存在环、或某个生成器每次都写新时间戳——
 * 那是真问题，必须报出来，不能静默多跑几趟装作收敛了。
 */

/**
 * @param {object} opts
 * @param {string[]} opts.steps 刷新步骤名，顺序 = 建议的依赖序
 * @param {(step: string) => void} opts.run 执行一步
 * @param {() => string} opts.snapshot 取当前所有生成物的内容（用于判定「还在不在变」）
 * @param {number} [opts.maxPasses] 上限，默认 3
 * @returns {{passes: number, converged: boolean, lastRun: string[]}}
 */
export function refreshToFixedPoint({ steps, run, snapshot, maxPasses = 3 }) {
  // 空转防线：没有步骤却报「已收敛」，等于把「什么都没刷」说成「刷好了」。
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new Error('refreshToFixedPoint：steps 为空——空转的刷新等于没刷新')
  }
  if (typeof run !== 'function' || typeof snapshot !== 'function') {
    throw new Error('refreshToFixedPoint：run 与 snapshot 必须是函数')
  }
  if (!Number.isInteger(maxPasses) || maxPasses < 1) {
    throw new Error('refreshToFixedPoint：maxPasses 必须 ≥ 1')
  }

  let before = snapshot()
  for (let pass = 1; pass <= maxPasses; pass += 1) {
    for (const step of steps) run(step)
    const after = snapshot()
    if (after === before) return { passes: pass, converged: true, lastRun: [...steps] }
    before = after
  }
  return { passes: maxPasses, converged: false, lastRun: [...steps] }
}
