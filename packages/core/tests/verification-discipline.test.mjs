/**
 * 验证纪律闸（2026-12-15）的验收：
 *   ① 同一会话同一目标验证累计 3 次 → deny；
 *   ② 给出「这次验证会改变什么决定」的理由 → 放行；
 *   ③ 被拒后重试同一条 → 仍拒；
 *   ④ 换目标/换会话不互相影响；
 *   ⑤ FG_VERIFY_GUARD=0 可关闭。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { verificationGuard, noteVerificationProgress, resetVerificationGuard } = await import(
  '../src/core/verificationDiscipline.mjs'
)

const exec = (sid, command, extra = {}) => ({
  sessionId: sid,
  name: 'pwsh',
  arguments: { command, ...extra },
  agent: { session: { header: { id: sid } } },
})

test('同一会话同一目标第 3 次验证被拒', () => {
  resetVerificationGuard()
  assert.equal(verificationGuard(exec('s1', 'node verify-dpi.mjs')), null)
  assert.equal(verificationGuard(exec('s1', 'node verify-dpi.mjs')), null)
  const d = verificationGuard(exec('s1', 'node verify-dpi.mjs'))
  assert.equal(d.kind, 'deny')
  assert.match(d.reason, /验证纪律闸/)
})

test('给出判断后放行', () => {
  resetVerificationGuard()
  for (let i = 0; i < 2; i++) assert.equal(verificationGuard(exec('s2', 'node verify.mjs')), null)
  assert.equal(
    verificationGuard(exec('s2', 'node verify.mjs', { justification: '失败即改 X，成功即收工' })),
    null,
  )
})

test('被拒后重试同一条仍拒', () => {
  resetVerificationGuard()
  for (let i = 0; i < 3; i++) verificationGuard(exec('s3', 'node verify.mjs'))
  const d = verificationGuard(exec('s3', 'node verify.mjs'))
  assert.equal(d.kind, 'deny')
})

test('被拒后带上判断再试可放行一次', () => {
  resetVerificationGuard()
  for (let i = 0; i < 3; i++) verificationGuard(exec('s3b', 'node verify.mjs'))
  assert.equal(verificationGuard(exec('s3b', 'node verify.mjs', { justification: '失败即回退方案 A' })), null)
  assert.equal(verificationGuard(exec('s3b', 'node verify.mjs')), null)
})

test('换目标或换会话不互相影响', () => {
  resetVerificationGuard()
  for (let i = 0; i < 3; i++) verificationGuard(exec('s4', 'node a.mjs'))
  assert.equal(verificationGuard(exec('s4', 'node b.mjs')), null)
  assert.equal(verificationGuard(exec('s5', 'node a.mjs')), null)
})

test('成功改动后计数清零：改完再验证不算重复', () => {
  resetVerificationGuard()
  assert.equal(verificationGuard(exec('s7', 'node verify.mjs')), null)
  assert.equal(verificationGuard(exec('s7', 'node verify.mjs')), null)
  noteVerificationProgress(
    { sessionId: 's7', name: 'write', arguments: { file_path: 'x' }, agent: { session: { header: { id: 's7' } } } },
    { ok: true },
  )
  assert.equal(verificationGuard(exec('s7', 'node verify.mjs')), null)
  assert.equal(verificationGuard(exec('s7', 'node verify.mjs')), null)
})

test('read/grep 不算验证执行', () => {
  resetVerificationGuard()
  const read = { sessionId: 's8', name: 'read', arguments: { file_path: 'a' }, agent: { session: { header: { id: 's8' } } } }
  for (let i = 0; i < 5; i++) assert.equal(verificationGuard(read), null)
})

test('FG_VERIFY_GUARD=0 关闭闸门', async () => {
  resetVerificationGuard()
  process.env.FG_VERIFY_GUARD = '0'
  const fresh = await import(`../src/core/verificationDiscipline.mjs?off=${Date.now()}`)
  for (let i = 0; i < 5; i++) assert.equal(fresh.verificationGuard(exec('s6', 'node verify.mjs')), null)
  delete process.env.FG_VERIFY_GUARD
})
