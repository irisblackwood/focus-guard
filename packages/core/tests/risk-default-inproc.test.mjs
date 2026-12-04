/**
 * 默认判定链不再 spawn Python（2026-12-03，CLIENT-INSTALL P0-1）。
 *
 * 改之前：`preExecuteListener()` 的 `scoreRisk` 默认是 `scoreRiskSentinel`——每条命令 spawn
 * 一个 Python 跑**同一张正则表**，实测占全路径成本 93%（272ms/次）；而那张表停在 10-07
 * 的权重上，JS 侧 10-18 的分级重构没同步，于是同一条命令在有无 Python 的机器上判分不同。
 *
 * 改之后：默认走进程内 `scoreRiskHeuristic`，`FG_SENTINEL=1` 才切回子进程。
 *
 * 怎么证明「没走子进程」：`sentinelCacheStats` 只在 `scoreRiskSentinel` 里自增。
 * 这条比计时稳——计时在慢机器上会假红，计数器不会。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tmp = mkdtempSync(join(tmpdir(), 'fg-inproc-'))
process.env.FG_AUDIT_FILE = join(tmp, 'AUDIT.log')
process.env.FG_APPROVAL_DIR = join(tmp, 'approvals')
process.env.FG_CASE_FILE = join(tmp, 'CASE_FILE.md')

const { preExecuteListener } = await import('../src/dsh/pipeline.mjs')
const { sentinelCacheStats, scoreRiskSentinel } = await import('../src/dsh/guard/risk.mjs')

let n = 0
async function run({ command, scoreRisk } = {}) {
  const rec = []
  const sid = `inproc-${process.pid}-${n++}`
  const listener = preExecuteListener({
    warn: () => {},
    statePath: join(tmp, `state-${sid}.json`),
    onStage: (r) => rec.push(r),
    ...(scoreRisk ? { scoreRisk } : {}),
  })
  const exec = {
    sessionId: sid,
    name: 'Bash',
    arguments: { command },
    agent: { session: { header: { id: sid, cwd: tmp } } },
  }
  await listener(exec, async () => ({ kind: 'allow' }))
  return rec
}

test('默认链：risk 段跑过，但没有一次子进程判定', async () => {
  const before = sentinelCacheStats.misses
  const rec = await run({ command: 'echo hi > out.txt' })
  assert.ok(rec.some((r) => r.id === 'risk'), `risk 段必须真的执行过，实际路径：${rec.map((r) => r.id).join(',')}`)
  assert.equal(
    sentinelCacheStats.misses,
    before,
    '默认链不该 spawn python；若这里 +1，说明有人把默认值改回了 scoreRiskSentinel',
  )
})

test('显式传 scoreRiskSentinel：仍能切回子进程（开关没被删）', async () => {
  const before = sentinelCacheStats.misses
  await run({ command: 'echo hi > out.txt', scoreRisk: scoreRiskSentinel })
  assert.equal(sentinelCacheStats.misses, before + 1, '显式传子进程实现时，计数器必须动——否则本文件的判据失效')
})

test('两条路径对同一条命令给出同一个风险值', async () => {
  // 默认（JS）与子进程（Python）同值时才算真正合上 P0-1；不同值由 sentinel-parity 用例兜
  const cmd = 'rm -rf ./src'
  const js = (await import('../src/dsh/guard/risk.mjs')).scoreRiskHeuristic(cmd)
  const py = scoreRiskSentinel(cmd)
  assert.equal(Number(py.risk), Number(js.risk), `同一条命令两条路径不同值：JS=${js.risk} PY=${py.risk}`)
  assert.equal(py.category, js.category)
})
