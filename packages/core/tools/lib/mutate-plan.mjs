/**
 * 变异计划：把「模块路径」变成「跑哪些变异体、跑哪些测试」（tools/lib/mutate-plan.mjs，2026-12-07）。
 *
 * 从 `tools/mutate.mjs` 搬出来的理由同 `mutate-run.mjs`：那边撞了 400 行的棘轮门槛。
 * 这里两个函数都是**纯的**（给路径、给图、给上限，返回计划），不碰进程状态，
 * 所以能单独拿夹具问「取样是不是等距的」。
 */
import { readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { generateMutants } from './mutation-ops.mjs'

/**
 * 解析目标模块，算变异计划。`g` 必传且可复用：survey 一次建图跑全模块，不重复建。
 *
 * 不给 `g` 默认值是有意的——图是**按仓库根**建的，而这个根的来源（`FG_REPO_ROOT`
 * 还是 `__dirname/../../..`）属于 CLI 的事，lib 猜一个就等于绕过测试能改的那根开关。
 *
 * @param {string[]} targets 相对 `src/` 的路径
 * @param {{max:number,maxTests:number,depth:number}} o
 * @param {object} g 已建好的 import 图
 */
export function planTargets(targets, o, g) {
  const plans = targets.map((t) => {
    const abs = resolve(g.srcDir, t)
    try {
      readFileSync(abs)
    } catch {
      console.error(`找不到模块：${t}（相对 packages/core/src）`)
      process.exit(2)
    }
    const src = readFileSync(abs, 'utf8')
    const all = generateMutants(src)
    // 抽样必须**等距**，不能取前 N 个：取前 3 个拿到的是文件开头的 import 与常量表，
    // 改了对行为没影响（等价变异体）或压根没断言，于是整批模块齐刷刷 0 分，
    // 与单模块全量跑出来的 50%~100% 完全对不上。等距至少覆盖文件首中尾。
    const selected =
      Number.isFinite(o.max) && all.length > o.max
        ? Array.from({ length: o.max }, (_, k) => all[Math.floor((k * all.length) / o.max)])
        : all
    // `rel` 与 `name` 都要：单模块模式看 `name` 够，survey 里两个 `index.mjs` 只能靠路径分开。
    const reached = g.reachingTests(abs, o.depth)
    // 测试取样同样等距：`reached` 顺序来自目录遍历、稳定可复现，取样按固定步长，同输入同结果。
    const tests =
      reached.length > o.maxTests
        ? Array.from({ length: o.maxTests }, (_, k) => reached[Math.floor((k * reached.length) / o.maxTests)])
        : reached
    return { abs, name: basename(abs), rel: t, src, all, mutants: selected, tests, testsAll: reached.length }
  })
  return { g, plans }
}

/** `--list`：只报计划，不复制、不跑测试。 */
export function listPlans(plans) {
  for (const p of plans) {
    const byOp = {}
    for (const m of p.all) byOp[m.op] = (byOp[m.op] || 0) + 1
    console.log(`${p.name}：${p.all.length} 个变异体 ${JSON.stringify(byOp)}；触达测试 ${p.tests.length} 个`)
    for (const m of p.mutants.slice(0, 20)) {
      const before = p.src.split('\n')[m.line - 1].trim()
      console.log(`  L${m.line} [${m.op}] ${m.token} → ${m.replacement || '(删)'}    ${before.slice(0, 70)}`)
    }
    if (p.mutants.length > 20) console.log(`  …另有 ${p.mutants.length - 20} 个`)
  }
}
