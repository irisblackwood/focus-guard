/**
 * 缺陷复现 · B2 人工批准扩权（见 `docs/drafts/KERNEL-DEFECTS.md` 的 B2）。
 *
 * 判据：批准一次 `Bash` 之后，同会话里**另一条** `rm -rf` 不该再放行；现状是放行。
 * 4.1 第 17 条修完后，第二行应变成 `ask`——届时把本文件改成断言，或直接删掉。
 *
 * 跑法：`node packages/core/tests/defect-repro-b2.mjs`
 * 它不是测试（不进 `*.test.mjs` 清单），是给台账「可复跑」那一栏用的。
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HOME = mkdtempSync(join(tmpdir(), 'fg-b2-'))
process.env.FG_AUDIT_FILE = join(HOME, 'AUDIT.log')

const SRC = fileURLToPath(new URL('../src', import.meta.url))
const imp = (rel) => import(pathToFileURL(join(SRC, rel)).href)

const { preExecuteListener } = await imp('dsh/pipeline.mjs')
const { grantsFor, resetGrants } = await imp('adapters/dsh/eligibility-gate.mjs')

const execOf = (sid, cmd) => ({
  sessionId: sid,
  name: 'bash',
  arguments: { command: cmd },
  agent: { session: { header: { id: sid, cwd: process.cwd() } } },
})
const next = () => ({ kind: 'allow' })
const run = async (sid, cmd) => {
  const d = await preExecuteListener({ warn: () => {} })(execOf(sid, cmd), next)
  return (d && (d.kind || d.decision)) || 'allow'
}

// ① 未授权：门槛命令走人工闸
const a = `b2-none-${process.pid}`
resetGrants(a)
console.log('未授权  rm -rf ./apps =>', await run(a, 'rm -rf ./apps'))

// ② 授权过一次 Bash（与 rm 无关的用途）：另一条 rm 直接放行 = 扩权
const b = `b2-grant-${process.pid}`
resetGrants(b)
grantsFor(b).grant('bash', { ttl: 'turn', reason: '复现：只为跑一次 npm test' })
console.log('已授权  rm -rf ./src  =>', await run(b, 'rm -rf ./src'), '← 修完后应为 ask')
