/**
 * `apply()` 幂等（2026-12-03，CLIENT-INSTALL P2-2）。
 *
 * 病象不是"判定错"，是**监听器叠份数**：宿主热重载或重复装载时再调一次 apply，
 * 心跳定时器会变成两个，交替写同一个 status.json——外面看到的是"心跳忽快忽慢"，
 * 而根因是装了两份。判定本身幂等（同一条命令判两次一样），所以丢第二次不少拦什么。
 *
 * 标记按 ctx 记（WeakSet）：同一 ctx 重复调用要挡，不同 ctx 是新宿主实例要装。
 * 这也让本文件的多条用例互不干扰——每条构造自己的 ctx。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 隔离落盘：apply 会起心跳，不指向 tmpdir 就会写真实工作区
process.env.FG_STATUS_FILE = join(mkdtempSync(join(tmpdir(), 'fg-idem-')), 'status.json')
process.env.FG_AUDIT_FILE = join(mkdtempSync(join(tmpdir(), 'fg-idem-audit-')), 'AUDIT.log')

const mod = await import('../src/dsh/index.js')

function makeCtx() {
  const calls = []
  return {
    calls,
    on: (event, fn) => calls.push({ event, fn }),
    tools: { register: () => {}, guard: () => {}, schemas: () => [] },
    logger: { warn: () => {} },
    effect: () => {},
  }
}

test('同一 ctx 调两次：第二次不再注册任何监听', () => {
  const ctx = makeCtx()
  mod.apply(ctx)
  const afterFirst = ctx.calls.length
  assert.ok(afterFirst > 0, '第一次必须真的注册了东西')

  mod.apply(ctx)
  assert.equal(ctx.calls.length, afterFirst, `第二次不该新增监听，实际多了 ${ctx.calls.length - afterFirst} 个`)
})

test('重复 apply 的原因要能被看见（不是静默跳过）', () => {
  const ctx = makeCtx()
  const warnings = []
  ctx.logger.warn = (m) => warnings.push(String(m))
  mod.apply(ctx)
  mod.apply(ctx)
  assert.ok(
    warnings.some((w) => w.includes('重复 apply') || w.includes('已跳过')),
    `重复装载必须在 logger 里留一句，实际：${JSON.stringify(warnings)}`,
  )
})

test('换一个 ctx：照常装配（新宿主实例，不是重复装载）', () => {
  const a = makeCtx()
  const b = makeCtx()
  mod.apply(a)
  mod.apply(b)
  assert.ok(b.calls.length > 0, '新 ctx 必须被装配')
  assert.equal(a.calls.length, b.calls.length, '两个 ctx 应装配同一组监听')
})
