/**
 * `log-audit` 的「段跳过」一节（2026-12-03）。
 *
 * 这一节是 KERNEL-DEFECTS C5 的报表侧：`stage-skipped` 行让「闸睡着」与「醒着没命中」可分，
 * 但分得开不等于读得对——两个数极易混淆：
 *   ① 行数（跳过发生了几次会话）与**会话数**（几个会话遇见过）：一行代表一个会话，
 *      按行报会把「一个会话跑了一整天」读成「很多会话都睡着了」；
 *   ② 0 行：本项自 2026-12-03 起才写，之前的日志里没有它——0 行是「查不出」，不是「没发生」。
 *
 * 本文件锁这两条读数语义。工具输出是给人看的报表，所以断言落在措辞上：
 * 措辞没了，读法也就没了。
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/log-audit.mjs')

const skipRow = (over = {}) => ({
  ts: new Date().toISOString(),
  session: 'sess-a',
  action: 'stage-skipped',
  trigger: 'hardCheck',
  level: null,
  evidence: '环境指纹不可用：<ws>/.ai/env-fingerprint.json',
  pardon: false,
  tool: 'Bash',
  reason: 'no-fingerprint',
  path: '<ws>/.ai/env-fingerprint.json',
  ...over,
})

function runWith(rows) {
  const dir = mkdtempSync(join(tmpdir(), 'fg-log-audit-'))
  const file = join(dir, 'AUDIT.log')
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  const r = spawnSync('node', [TOOL], { encoding: 'utf8', env: { ...process.env, FG_AUDIT_FILE: file } })
  rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 0, `工具应正常退出：${r.stderr}`)
  const at = r.stdout.indexOf('== 段跳过')
  assert.ok(at >= 0, '报表里必须有「段跳过」一节——没有它，C5 又回到「闸睡了没人知道」')
  return r.stdout.slice(at).split('\n== ')[0]
}

describe('log-audit · 段跳过读数', () => {
  test('0 行时明说「查不出」而不是「没跳过」', () => {
    const out = runWith([{ ts: new Date().toISOString(), session: 's', action: 'reset-fired', trigger: 'turn' }])
    assert.match(out, /0 行/)
    assert.match(out, /此前的日志查不出跳过/)
  })

  test('报的是会话数，不是行数——同一会话多行只算一个', () => {
    const out = runWith([
      skipRow({ session: 'sess-a' }),
      skipRow({ session: 'sess-a' }),
      skipRow({ session: 'sess-a' }),
      skipRow({ session: 'sess-b' }),
    ])
    assert.match(out, /4 行 \/ 2 会话/, `应按会话去重：${out}`)
  })

  test('带出实际查找位置（那是「读错地方」唯一的线索）', () => {
    const out = runWith([skipRow()])
    assert.match(out, /查找位置：<ws>\/\.ai\/env-fingerprint\.json/)
  })

  test('跳过不等于放行安全，报表里要说出来', () => {
    const out = runWith([skipRow()])
    assert.match(out, /跳过 ≠ 放行安全/)
  })
})

describe('log-audit · 放行不冒充拦截（C7 报表侧）', () => {
  test('risk-observed 单列，且不计入拦截行数', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fg-log-audit-'))
    const file = join(dir, 'AUDIT.log')
    const ts = new Date().toISOString()
    const rows = [
      { ts, session: 's', action: 'deny', trigger: 'risk:destructive_api', level: 2, evidence: 'e', pardon: false },
      {
        ts,
        session: 's',
        action: 'risk-observed',
        trigger: 'risk:destructive_api',
        level: 2,
        evidence: 'e',
        pardon: false,
        risk: 0.95,
      },
    ]
    writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
    const r = spawnSync('node', [TOOL], { encoding: 'utf8', env: { ...process.env, FG_AUDIT_FILE: file } })
    rmSync(dir, { recursive: true, force: true })
    assert.equal(r.status, 0, `工具应正常退出：${r.stderr}`)
    assert.match(r.stdout, /拦截\/记档 1 行/, `观察模式放行不该算进拦截：${r.stdout}`)
    assert.match(r.stdout, /另有 1 行 risk-observed = 判为高危但\*\*放行\*\*/)
  })
})
