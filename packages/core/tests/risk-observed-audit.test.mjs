/**
 * 观察模式放行必须记成「放行」（2026-12-03，KERNEL-DEFECTS C7）。
 *
 * 改之前：`riskStage` 高危分支调 `auditDeny(...)` 之后 `return null`——返回值是放行，
 * 日志动作却是 `deny`。AUDIT.log 是唯一对外事实层，判决记错没有第二处可纠正；
 * 实测本机 2150 行里 28 条 deny，其中一部分属于这一类，读日志的人会以为拦住了。
 * 与 C5 同型、方向相反：C5 是「跳过看起来像判过」，这条是「放行看起来像拒绝」。
 *
 * 判据落在**返回值和日志动作必须同向**，而不是「有没有写日志」：
 * 写错一种动作和写漏一行动作，对读日志的人是同一类伤害。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tmp = mkdtempSync(join(tmpdir(), 'fg-observed-'))
process.env.FG_AUDIT_FILE = join(tmp, 'AUDIT.log')

const { riskStage } = await import('../src/dsh/guard/risk.mjs')
const { isChartable } = await import('../src/core/auditActions.mjs')

const CMD = 'shutil.rmtree("/data")'
const HIGH = { risk: 0.95, category: 'destructive_api', reasons: ['destructive_api'], backend: 'rules-js' }

function rowsOf(sid) {
  let text = ''
  try {
    text = readFileSync(process.env.FG_AUDIT_FILE, 'utf8')
  } catch {
    return []
  }
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((r) => r.session === sid)
}

async function stage({ effective, sid }) {
  const observe = { effective, judgements: 0, highRisk: 0 }
  const warns = []
  const exec = { sessionId: sid, name: 'Bash', arguments: { command: CMD } }
  const out = await riskStage({
    exec,
    warn: (...a) => warns.push(a.join(' ')),
    cmd: CMD,
    scoreRisk: async () => HIGH,
    observe,
  })
  return { out, observe, warns }
}

test('观察模式：返回放行 → 日志也是放行，不是 deny', async () => {
  const sid = 'observed-pass'
  const { out, observe } = await stage({ effective: false, sid })
  assert.equal(out, null, '观察模式必须放行（不返回 ask）')
  assert.equal(observe.highRisk, 1, '高危计数要动，否则「能不能启用 ask」没有依据')

  const rows = rowsOf(sid)
  assert.equal(rows.length, 1, `一次判定只该留一行，实际 ${rows.length} 行：${rows.map((r) => r.action).join(',')}`)
  const [row] = rows
  assert.equal(row.action, 'risk-observed', '放行写成 deny 就是记错判决（C7 的病根）')
  assert.equal(row.level, 2, '这条判在第 2 层，level 丢了就与「没判」同形')
  assert.equal(row.risk, 0.95, 'risk 要单列，靠 evidence 文本切不可靠')
  assert.equal(row.category, 'destructive_api')
  assert.equal(row.backend, 'rules-js')
  assert.equal(row.command, CMD, '与 deny 同形保留命令指纹，否则无法和后续重试对账')
  assert.equal(row.tool, 'Bash')
})

test('已启用 ask：返回审批 → 日志是 needApproval，且不再多写一条 deny', async () => {
  const sid = 'observed-ask'
  const { out, observe } = await stage({ effective: true, sid })
  assert.equal(out && out.kind, 'ask', '启用后必须真正走审批')

  const actions = rowsOf(sid).map((r) => r.action)
  assert.deepEqual(actions, ['needApproval'], `该会话只该有审批一行，实际：${actions.join(',')}`)
  assert.equal(observe.highRisk, 1)
})

test('risk-observed 进图表（它是有分母的判定，不是节律）', () => {
  assert.equal(isChartable('risk-observed'), true)
})
