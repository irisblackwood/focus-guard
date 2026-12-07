/**
 * `bench-cost` 的成对用例（2026-12-07，3.5.6 · B 组第 2 条前半）。
 *
 * 判据：只测解析与汇总的纯函数，**不跑真实会话**——喂假数据能算回已知数字。
 *
 * 为什么必须这样测：这个工具的输出会被用来回答「FG 值不值」。
 * 一份读错的台账能把结论整体带偏，而它自己不报错——`【五】成本台账` 是 markdown 表，
 * 少一列、多一个空行都会静默少算。夹具里就摆这两种脏数据。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/bench-cost.mjs')

const CASE = [
  '# 卷宗',
  '',
  '## 【五】成本台账',
  '',
  '| 时间 | 模型 | 时段 | 输入未缓存 | 缓存读 | 输出 | 成本USD |',
  '|---|---|---|---|---|---|---|',
  '| 2026-12-01T10:00 | m1 | 峰 | 100 | 900 | 50 | 0.5 |',
  '| 2026-12-02T23:00 | m2 | 谷 | 200 | 800 | 25 | 0.25 |',
  '', // 空行必须终止解析：否则后面的散文会被当成表格行
  '散文行 | 不是表格',
  '',
].join('\n')

const AUDIT = [
  JSON.stringify({ ts: '2026-12-01T10:00:00Z', action: 'deny', trigger: 'redline' }),
  JSON.stringify({ ts: '2026-12-01T10:01:00Z', action: 'deny', trigger: 'redline' }),
  JSON.stringify({ ts: '2026-12-01T10:02:00Z', action: 'deny', trigger: 'volume' }),
  JSON.stringify({ ts: '2026-12-01T10:03:00Z', action: 'appeal-granted' }),
  '{"action":"deny","trigger":"半行', // 并发追加留下的坏行
  JSON.stringify({ ts: '2026-12-01T10:04:00Z', action: 'fuse-waste', session: 's1', wasted: 3 }),
].join('\n')

function run(files) {
  const dir = tempDir('bench-cost')
  writeFileSync(join(dir, 'CASE_FILE.md'), files.case ?? CASE)
  writeFileSync(join(dir, 'AUDIT.log'), files.audit ?? AUDIT)
  const r = spawnSync('node', [TOOL, '--json'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      FG_CASE_FILE: join(dir, 'CASE_FILE.md'),
      FG_AUDIT_FILE: join(dir, 'AUDIT.log'),
    },
  })
  remove(dir, { recursive: true, force: true })
  return r
}

test('台账两行、拦截三次、误伤一次——都能算回已知数字', () => {
  const r = run({})
  assert.equal(r.status, 0, r.stderr)
  const j = JSON.parse(r.stdout)
  assert.equal(j.cost.rows, 2, '空行之后的散文不许被当成台账行')
  assert.equal(j.cost.tokens, 2075, '100+900+50 + 200+800+25')
  assert.equal(j.cost.usd, 0.75)
  assert.equal(j.enforcement.denies, 3, '坏行跳过，其余照数')
  assert.equal(j.enforcement.appealsGranted, 1)
  assert.equal(j.enforcement.falsePositiveRatio, 0.3333)
  assert.deepEqual(j.enforcement.topTriggers[0], { trigger: 'redline', n: 2 }, '按次数降序')
  assert.equal(j.fuseWaste.bySession[0].wastedSteps, 3)
})

test('两份输入都不存在 → 报「台账为空」而不是崩，也不编数字', () => {
  const dir = tempDir('bench-cost-empty')
  const r = spawnSync('node', [TOOL], {
    encoding: 'utf8',
    env: {
      ...process.env,
      FG_CASE_FILE: join(dir, 'nope.md'),
      FG_AUDIT_FILE: join(dir, 'nope.log'),
    },
  })
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 0, '缺输入是常态（新机器），不是错误')
  assert.match(r.stdout, /台账为空/)
  assert.match(r.stdout, /拦截总数\s+0/)
})
