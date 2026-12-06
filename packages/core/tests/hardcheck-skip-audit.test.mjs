/**
 * 硬校验层「睡着」必须留痕（2026-12-03，KERNEL-DEFECTS C5）。
 *
 * 病根不是闸坏了，是输入不在：`.ai/env-fingerprint.json` 属私有面、不进仓，
 * clean clone 上第 1.5 层整层 fail-open，只 warn 一次。而 warn 进 stderr、事后不可查，
 * 于是 `AUDIT.log` 里「这层睡着」与「这层醒着但没命中」完全同形——
 * 判过 0 条和被跳过 0 条长得一样，日志像在正常工作。
 *
 * 本文件锁四件事：
 *   ① 缺指纹 + 有命令到过这层 → 写一行 `stage-skipped`（trigger=hardCheck，reason=no-fingerprint，带路径）；
 *   ② 同会话重复调用不再写（这条记录回答「醒没醒」，不是「跳过了几次」）；
 *   ③ 指纹在（哪怕 map 为空）→ 不写跳过行，且命中替代命令照常 deny；
 *   ④ 指纹坏了（不是合法 JSON）按缺失处置——不能一边说「有效规则表」一边什么都不判。
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from "node:fs"
import { join } from 'node:path'
import { tempDir } from '../src/core/temp.mjs';
import { remove } from "../src/core/delete.mjs"

const SANDBOX = tempDir('skip-audit')
const AUDIT_FILE = join(SANDBOX, 'AUDIT.log')
process.env.FG_AUDIT_FILE = AUDIT_FILE
// 测试必须自己掌控指纹来源：外部若设了这个口，四种场景会互相串。
delete process.env.FG_ENV_FP_FILE
process.on('exit', () => remove(SANDBOX, { recursive: true, force: true }))

const { hardCheckStage } = await import('../src/dsh/guard/hardCheck.mjs')

const execOf = (sid, cwd, command = 'grep -r needle .') => ({
  name: 'Bash',
  arguments: { command },
  agent: { session: { header: { id: sid, cwd } } },
})

const rowsOf = (action) => {
  try {
    return readFileSync(AUDIT_FILE, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l))
      .filter((r) => r.action === action)
  } catch {
    return []
  }
}

/** 一个没有 `.ai/` 的工作区。 */
const bareWorkspace = () => {
  const dir = tempDir('skip-audit-ws')
  return dir
}

describe('硬校验层 · 缺指纹留痕', () => {
  test('缺指纹时写一行 stage-skipped，带 trigger / reason / 实际查找路径', async () => {
    const ws = bareWorkspace()
    const out = await hardCheckStage({ exec: execOf('sess-c5-a', ws), warn: () => {}, cmd: 'grep -r needle .' })
    assert.equal(out, null, '缺指纹按设计 fail-open，不返回判定')

    const rows = rowsOf('stage-skipped')
    assert.equal(rows.length, 1, `应写 1 行，实际 ${rows.length}`)
    const r = rows[0]
    assert.equal(r.trigger, 'hardCheck')
    assert.equal(r.reason, 'no-fingerprint')
    assert.equal(r.level, null, '跳过不是判定层级，不得带 level')
    assert.equal(r.session, 'sess-c5-a')
    assert.equal(r.tool, 'Bash')
    assert.equal(r.path, join(ws, '.ai', 'env-fingerprint.json'), '路径须是实际查找位置，不是进程 cwd')
    assert.match(r.evidence, /环境指纹不可用/)
  })

  test('同会话第二次调用不再写（回答「醒没醒」，不是「跳过几次」）', async () => {
    const ws = bareWorkspace()
    for (let i = 0; i < 3; i += 1) {
      await hardCheckStage({ exec: execOf('sess-c5-dup', ws), warn: () => {}, cmd: 'grep -r needle .' })
    }
    const mine = rowsOf('stage-skipped').filter((r) => r.session === 'sess-c5-dup')
    assert.equal(mine.length, 1, `同会话重复调用只该有一行，实际 ${mine.length}`)
  })

  test('换会话各记一行（一行代表一个会话遇见过这件事）', async () => {
    const ws = bareWorkspace()
    await hardCheckStage({ exec: execOf('sess-c5-other', ws), warn: () => {}, cmd: 'grep -r needle .' })
    const mine = rowsOf('stage-skipped').filter((r) => r.session === 'sess-c5-other')
    assert.equal(mine.length, 1, '另一个会话遇见同一件事，应有自己的一行')
  })

  test('没有命令的调用不进这一层，也不留跳过行', async () => {
    const ws = bareWorkspace()
    const before = rowsOf('stage-skipped').length
    const out = await hardCheckStage({ exec: execOf('sess-c5-c', ws), warn: () => {}, cmd: '' })
    assert.equal(out, null)
    assert.equal(rowsOf('stage-skipped').length, before, '非命令类调用不该被记成「层睡着」')
  })
})

describe('硬校验层 · 醒着时不写跳过行', () => {
  const withFp = (content) => {
    const dir = tempDir('skip-audit-fp')
    const p = join(dir, 'env-fingerprint.json')
    writeFileSync(p, content)
    process.env.FG_ENV_FP_FILE = p
    return p
  }

  test('map 有替代项：照常 deny，且没有跳过行', async () => {
    const ws = bareWorkspace()
    withFp(JSON.stringify({ map: { grep: 'rg' } }))
    try {
      const before = rowsOf('stage-skipped').length
      const out = await hardCheckStage({ exec: execOf('sess-c5-d', ws), warn: () => {}, cmd: 'grep -r needle .' })
      assert.equal(out && out.kind, 'deny', '指纹在且命中替代表，必须 deny')
      assert.equal(rowsOf('stage-skipped').length, before, '醒着却写跳过行，等于记录说谎')
      assert.equal(rowsOf('deny').length, 1)
    } finally {
      delete process.env.FG_ENV_FP_FILE
    }
  })

  test('map 为空对象：层醒着、没命中 → 不写跳过行（与缺文件区分开）', async () => {
    const ws = bareWorkspace()
    withFp(JSON.stringify({ map: {} }))
    try {
      const before = rowsOf('stage-skipped').length
      const out = await hardCheckStage({ exec: execOf('sess-c5-e', ws), warn: () => {}, cmd: 'grep -r needle .' })
      assert.equal(out, null)
      assert.equal(rowsOf('stage-skipped').length, before, '空 map 是「醒着没命中」，不是「睡着」')
    } finally {
      delete process.env.FG_ENV_FP_FILE
    }
  })

  test('指纹坏了（非法 JSON）按缺失处置', async () => {
    const ws = bareWorkspace()
    withFp('{ 这不是 json')
    try {
      const before = rowsOf('stage-skipped').length
      const out = await hardCheckStage({ exec: execOf('sess-c5-f', ws), warn: () => {}, cmd: 'grep -r needle .' })
      assert.equal(out, null)
      assert.equal(rowsOf('stage-skipped').length, before + 1, '坏指纹不能当有效规则表用，且必须留痕')
    } finally {
      delete process.env.FG_ENV_FP_FILE
    }
  })
})
