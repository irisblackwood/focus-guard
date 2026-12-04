/**
 * 缺陷复现 · 审批 UI 十条（见 `docs/drafts/APPROVAL-UI.md`）。
 *
 * 四段：① rm-rf 触发面矩阵 ② 卡片文案原文 ③ 一次请示的审计行 ④ 工具名大小写。
 *
 * 跑法：`node packages/core/tests/defect-repro-approval-ui.mjs`
 * 它不是测试（不进 `*.test.mjs` 清单），是给台账「可复跑」那一栏用的。
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HOME = mkdtempSync(join(tmpdir(), 'fg-ui-'))
process.env.FG_AUDIT_FILE = join(HOME, 'AUDIT.log')
process.env.FG_APPROVAL_DIR = join(HOME, 'approvals')

const SRC = fileURLToPath(new URL('../src', import.meta.url))
const imp = (rel) => import(pathToFileURL(join(SRC, rel)).href)

const { gateToolCall } = await imp('adapters/dsh/eligibility-gate.mjs')
const { preExecuteListener } = await imp('dsh/pipeline.mjs')

const sid = `ui-${process.pid}`
const gate = (cmd, tool = 'Bash') => gateToolCall({ session: sid, tool, command: cmd }).kind

console.log('=== ① 触发面矩阵（P1）===')
// 第二列是**应然**：递归删目录要问（不管 -r 还是 -rf），点名删单文件不问（常规清理）。
const MATRIX = [
  ['rm -rf ./src', 'ask'],
  ['rm -r ./src', 'ask'],
  ['rm --recursive ./src', 'ask'],
  ['rm -rf ./src/app.mjs', 'pass'],
  ['rm -rf ./dist', 'pass'],
  ['rm -rf /tmp/x', 'pass'],
]
for (const [cmd, want] of MATRIX) {
  const got = gate(cmd)
  console.log(`${got.padEnd(5)} ${cmd.padEnd(26)} 期望 ${want}${got === want ? '' : '  ← 不符'}`)
}

console.log('\n=== ② 卡片文案（P2 / P3）===')
const ask = gateToolCall({ session: `${sid}-card`, tool: 'Bash', command: 'rm -rf ./src' })
console.log('displayReason:', ask.displayReason)
console.log('reason       :', ask.reason)

console.log('\n=== ③ 一次请示写几行审计（P6）===')
const one = `${sid}-audit`
const exec = {
  sessionId: one,
  name: 'Bash',
  arguments: { command: 'rm -rf ./audit-probe' },
  agent: { session: { header: { id: one, cwd: process.cwd() } } },
}
const decision = await preExecuteListener({ warn: () => {} })(exec, () => ({ kind: 'allow' }))
console.log('decision:', decision && (decision.kind || decision.decision))
const { readFileSync } = await import('node:fs')
const rows = readFileSync(process.env.FG_AUDIT_FILE, 'utf8')
  .split('\n')
  .filter((l) => l.includes(one))
  .map((l) => JSON.parse(l))
for (const r of rows) console.log(`  action=${r.action.padEnd(20)} trigger=${r.trigger}`)

console.log('\n=== ④ 工具名大小写（P10）===')
const { approvalId } = await imp('core/approvals.mjs')
console.log('Bash →', approvalId('Bash', 'rm -rf ./x'))
console.log('bash →', approvalId('bash', 'rm -rf ./x'), '← 与上一行相同才叫归一')
