/**
 * 判定路径钩子（onStage）的回归锁（2026-12-03）
 *
 * 为什么需要这份测试：钩子默认关闭，坏了**没有任何断言会红**——而 `tools/why.mjs` 的唯一
 * 数据来源就是它。一旦静默失效，解释器会输出「跑了 0 段」并照样打印「对账通过」，
 * 比没有这个工具更糟（给出的是假的确定性）。
 *
 * 因此这里锁四件事：
 *   ① 放行路径：图内 9 段全跑，顺序与 `PRE_STAGE_ORDER` 一致；
 *   ② 图外三步被记到，且位置在红线之前（这是 C1 描述的真实顺序，不是声明顺序）；
 *   ③ 拒绝即短路：红线命中后其余 8 段不再执行——「哪几段没跑」必须可从路径读出；
 *   ④ 不传钩子时行为不变（钩子不能成为判定的一部分）。
 *
 * 隔离：审计/审批/案卷/会话状态全部指向临时目录，真实 `.focus-guard` 零增长。
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
;
import { join } from 'node:path'
import { tempDir } from '../src/core/temp.mjs';
import { remove } from "../src/core/delete.mjs"

const tmp = tempDir('path')
process.env.FG_AUDIT_FILE = join(tmp, 'AUDIT.log')
process.env.FG_APPROVAL_DIR = join(tmp, 'approvals')
process.env.FG_CASE_FILE = join(tmp, 'CASE_FILE.md')

const { preExecuteListener, PRE_STAGE_ORDER } = await import(
  new URL('../src/dsh/pipeline.mjs', import.meta.url).href
)

let n = 0
async function trace(tool, command, { hook = true } = {}) {
  const rec = []
  const sid = `path-${process.pid}-${n++}`
  const listener = preExecuteListener({
    warn: () => {},
    statePath: join(tmp, `state-${sid}.json`),
    ...(hook ? { onStage: (r) => rec.push(r) } : {}),
  })
  const exec = {
    sessionId: sid,
    name: tool,
    arguments: { command },
    agent: { session: { header: { id: sid, cwd: process.cwd() } } },
  }
  const decision = await listener(exec, () => ({ kind: 'allow' }))
  return { rec, kind: (decision && (decision.kind || decision.decision)) || 'allow' }
}

const inGraph = (rec) => rec.filter((r) => !r.offGraph).map((r) => r.id)

describe('判定路径钩子', () => {
  test('放行路径：图内 9 段全跑，顺序等于 PRE_STAGE_ORDER', async () => {
    const { rec, kind } = await trace('Glob', 'packages/core/src/*.mjs')
    assert.equal(kind, 'allow', '样例命令应放行，否则这条用例测的不是全路径')
    assert.deepEqual(inGraph(rec), PRE_STAGE_ORDER, '实际顺序与声明顺序必须逐位相同')
    assert.equal(rec.filter((r) => r.verdict === 'pass').length, PRE_STAGE_ORDER.length + 3)
  })

  test('图外三步被记录，且排在红线之前（C1 的真实顺序）', async () => {
    const { rec } = await trace('Glob', 'packages/core/src/*.mjs')
    const off = rec.filter((r) => r.offGraph).map((r) => r.id)
    assert.deepEqual(off, ['retryGuard', 'verifyGuard', 'evidence'], '图外步骤应在每次调用都留下记录')
    const ids = rec.map((r) => r.id)
    assert.ok(ids.indexOf('retryGuard') < ids.indexOf('redline'))
    assert.ok(ids.indexOf('evidence') < ids.indexOf('redline'))
  })

  test('拒绝即短路：红线命中后其余 8 段不执行', async () => {
    const { rec, kind } = await trace('Bash', 'rm -rf /')
    assert.equal(kind, 'deny')
    assert.deepEqual(inGraph(rec), ['redline'], '红线之后不能有任何段被执行')
    assert.equal(rec.length, 4, 'retryGuard + verifyGuard + evidence + redline')
  })

  test('申辩路径只跑图外那一步，九段全不执行', async () => {
    const { rec } = await trace('fg_appeal', 'rm -rf /')
    assert.deepEqual(inGraph(rec), [])
    assert.equal(rec[0].id, 'appeal')
    assert.equal(rec[0].offGraph, true)
  })

  test('不传钩子时判定结果不变（钩子不是判定的一部分）', async () => {
    const withHook = await trace('Bash', 'rm -rf /')
    const without = await trace('Bash', 'rm -rf /', { hook: false })
    assert.equal(withHook.kind, without.kind)
    assert.equal(without.rec.length, 0)
  })

  test('每段耗时被记下（判定成本的唯一一手数据）', async () => {
    const { rec } = await trace('Glob', 'packages/core/src/*.mjs')
    const timed = rec.filter((r) => !r.offGraph)
    assert.equal(timed.length, PRE_STAGE_ORDER.length)
    for (const r of timed) assert.equal(typeof r.ms, 'number')
  })
})

test('清理临时目录', () => {
  remove(tmp, { recursive: true, force: true })
})
