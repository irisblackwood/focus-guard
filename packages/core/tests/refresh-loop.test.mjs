/**
 * 生成物刷新循环的判据测试（2026-12-01）。
 *
 * 钉住四件事：
 *  1) **顺序不是保证**——依赖序写反了也必须收敛，只是多跑几趟；
 *  2) **不许假装收敛**——跑满上限还在变就返回 `converged: false`，由上层报红；
 *  3) **空转防线**——没有步骤时报错，不能把「什么都没刷」说成「刷好了」；
 *  4) **每趟跑全**——调用次数必须等于趟数 × 步数，漏跑一步就少一次收敛机会。
 *
 * 为什么不用「读 `.githooks/pre-commit` 看它有没有调 gate-refresh」来测：
 * 那是字符串判据，钩子改成单趟但字符串还在，测试照样绿。这里测的是**行为**。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { refreshToFixedPoint } from '../tools/lib/refresh-loop.mjs'

/** 造一条「乙写、甲读」的依赖链：甲每次把乙的值抄过来。两个生成器都是幂等的（真实生成器的前提）。 */
function makeChain({ order, writesEveryPass = false }) {
  const state = { upstream: 0, downstream: 0 }
  const stepA = () => {
    state.downstream = state.upstream
  }
  const stepB = () => {
    state.upstream = 1
  }
  const steps = order === 'upstream-first' ? ['B', 'A'] : ['A', 'B']
  const impl = { A: stepA, B: stepB }
  const calls = []
  return {
    state,
    calls,
    steps,
    run: (s) => {
      calls.push(s)
      impl[s]()
      if (writesEveryPass) state.downstream = Math.random()
    },
    snapshot: () => `${state.upstream}|${state.downstream}`,
  }
}

test('依赖序正确：两趟收敛（第一趟必有变化，第二趟才是确认）', () => {
  const c = makeChain({ order: 'upstream-first' })
  const r = refreshToFixedPoint({ steps: c.steps, run: c.run, snapshot: c.snapshot })
  // 第一趟一定要改东西——那正是「需要刷新」的原因；所以最短收敛是 2 趟，不是 1 趟。
  assert.equal(r.converged, true)
  assert.equal(r.passes, 2)
})

test('依赖序写反：仍收敛，但要多跑趟——顺序不是保证', () => {
  const c = makeChain({ order: 'downstream-first' })
  const r = refreshToFixedPoint({ steps: c.steps, run: c.run, snapshot: c.snapshot, maxPasses: 4 })
  assert.equal(r.converged, true)
  assert.ok(r.passes > 1, `写反了却只用 ${r.passes} 趟，说明这条链没真的依赖`)
  assert.equal(c.state.downstream, c.state.upstream)
})

test('永远在变：不假装收敛，跑满上限报 converged=false', () => {
  const c = makeChain({ order: 'upstream-first', writesEveryPass: true })
  const r = refreshToFixedPoint({ steps: c.steps, run: c.run, snapshot: c.snapshot, maxPasses: 3 })
  assert.equal(r.converged, false)
  assert.equal(r.passes, 3)
})

test('每趟都跑全：调用次数 = 趟数 × 步数', () => {
  const c = makeChain({ order: 'downstream-first' })
  const r = refreshToFixedPoint({ steps: c.steps, run: c.run, snapshot: c.snapshot, maxPasses: 4 })
  assert.equal(c.calls.length, r.passes * c.steps.length)
})

test('空转防线：没有步骤就报错，不能说「已收敛」', () => {
  assert.throws(() => refreshToFixedPoint({ steps: [], run: () => {}, snapshot: () => '' }), /steps 为空/)
  assert.throws(() => refreshToFixedPoint({ run: () => {}, snapshot: () => '' }), /steps 为空/)
})

test('参数防线：run / snapshot 必须是函数，上限必须 ≥ 1', () => {
  assert.throws(() => refreshToFixedPoint({ steps: ['A'], snapshot: () => '' }), /run 与 snapshot/)
  assert.throws(() => refreshToFixedPoint({ steps: ['A'], run: () => {} }), /run 与 snapshot/)
  assert.throws(() => refreshToFixedPoint({ steps: ['A'], run: () => {}, snapshot: () => '', maxPasses: 0 }), /maxPasses/)
})
