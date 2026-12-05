/**
 * 交付面判据（2026-12-05）
 *
 * 钉的是两类「开发侧全绿、客户手里现形」的缺陷：
 *   ① 机器相关绝对路径随包发出——3.5.4 的 `risk.mjs` 写着 `HF_HOME || 'E:\venvs\hf-cache'`；
 *   ② 包内文档链到不随包的文件——`ARCH-MAP.md` 的八条死链。
 *
 * 反过来同样要钉：注释里的历史说明**不算**（那是在记教训），系统根（`C:\Windows`）
 * 也不算（产品文案里举系统路径的例子是合法的）。判据只会喊「有路径」而不会分辨
 * 这两者的话，它第一天就会被加豁免加到失效。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from '../src/core/temp.mjs'
import { auditDeliverySurface } from '../tools/lib/delivery-surface.mjs'

const SANDBOX = tempDir('surface')
let seq = 0

/** 造一个最小包：`files` 里写什么就展什么。 */
function fixture(files) {
  const root = join(SANDBOX, `pkg${seq++}`)
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(root, ...rel.split('/'))
    mkdirSync(join(abs, '..'), { recursive: true })
    writeFileSync(abs, body)
  }
  writeFileSync(join(root, 'package.json'), '{"name":"x","version":"0.0.0"}\n')
  return root
}

const rules = (root) => auditDeliverySurface(root, { files: ['.'] }).map((f) => f.rule)

test('代码里的开发机路径要报', () => {
  const root = fixture({
    'src/a.mjs': "export const env = { HF_HOME: process.env.HF_HOME || 'E:\\\\venvs\\\\hf-cache' }\n",
  })
  assert.deepEqual(rules(root), ['surface-dev-path'])
})

test('注释里的历史说明不报——记教训不是行为', () => {
  const root = fixture({
    'src/a.mjs': "// 原来写死 `E:\\venvs\\hf-cache`，随包发给了所有人\nconst hf = process.env.HF_HOME\n",
  })
  assert.deepEqual(rules(root), [])
})

test('系统根不报：产品文案里举 C:\\Windows 是合法的', () => {
  const root = fixture({
    'src/a.mjs': "export const msg = '命令涉及系统路径（C:\\\\Windows / /etc / /usr 等），禁止'\n",
  })
  assert.deepEqual(rules(root), [])
})

test('包内 md 链到不随包的文件要报（客户点开是 404）', () => {
  const root = fixture({
    'docs/A.md': '见 [`PLAN.md`](PLAN.md) 第 1 节。\n',
    'docs/B.md': '见 [`A.md`](A.md)。\n',
  })
  const hit = auditDeliverySurface(root, { files: ['docs'] })
  assert.equal(hit.length, 1)
  assert.equal(hit[0].rule, 'surface-dead-link')
  assert.match(hit[0].detail, /PLAN\.md/)
})
