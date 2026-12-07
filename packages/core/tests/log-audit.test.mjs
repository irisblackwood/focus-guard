/**
 * `log-audit` 的成对用例（2026-12-07，3.5.6 · A 组第 3 条）。
 *
 * 判据：损坏的 JSONL 行**跳过并计数**，不许整份崩。
 *
 * 为什么这条判据值得钉：`AUDIT.log` 是**并发追加**的，进程被杀时最后一行常常只有半个 JSON。
 * 读方若直接 `JSON.parse` 整份解析，一次断电就再也出不了体检报告——而报告恰恰是
 * 用来发现「这一轮出了什么事」的。跳过坏行是把报告留下来，计数是让读者知道留了多少。
 *
 * 夹具走 `FG_AUDIT_FILE`（写入端 `auditFilePath()` 认的同一个开关，
 * 所以这里验的是「读方跟着写方走」而不是「另造一份路径」）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/log-audit.mjs')

const row = (o) => JSON.stringify({ ts: '2026-12-07T09:00:00.000Z', session: 's1', ...o })

function runWith(lines) {
  const dir = tempDir('log-audit')
  const log = join(dir, 'AUDIT.log')
  writeFileSync(log, lines.join('\n') + '\n')
  const r = spawnSync('node', [TOOL], { encoding: 'utf8', env: { ...process.env, FG_AUDIT_FILE: log } })
  remove(dir, { recursive: true, force: true })
  return r
}

test('中间夹一行坏 JSON → 跳过并计数，统计照常出', () => {
  const r = runWith([
    row({ action: 'deny', trigger: 'redline' }),
    '{"action":"deny","trigger":"截断到一半', // 进程被杀留下的半行
    row({ action: 'risk-observed' }),
  ])
  assert.equal(r.status, 0, `读方不该因坏行退出：${r.stderr}`)
  assert.match(r.stdout, /总行 3（坏行 1）/, '坏行要计数——静默跳过等于报告少了一行却不说')
  assert.match(r.stdout, /动作分布[\s\S]*deny/, '坏行之后的行必须继续统计')
})

test('干净日志 → 坏行 0，且不误报「段跳过」有数据', () => {
  const r = runWith([row({ action: 'deny', trigger: 'redline' }), row({ action: 'allow' })])
  assert.equal(r.status, 0)
  assert.match(r.stdout, /总行 2（坏行 0）/)
  // 0 行时必须说明「本项从 2026-12-03 起才写」——否则读者会把 0 读成「从没跳过」。
  assert.match(r.stdout, /0 行。本项自 2026-12-03 起才写/)
})
