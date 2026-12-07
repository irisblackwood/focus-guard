/**
 * `env-fingerprint` 的成对用例（2026-12-07，3.5.6 · A 组第 9 条）。
 *
 * 判据：**缺环境变量记 `unknown`，不抛异常**。
 *
 * 这条闸的意义不在探测本身，而在它的失败方式：它是会话启动时跑的，
 * 抛一次异常就是「装上了但起不来」。所以凡是探不到的东西都要落成
 * `unknown` / 布尔 false，而不是让 `undefined` 一路漏进档案——
 * 档案漏一个字段，读它的人会以为「这台机器没有这一项」。
 *
 * 第二件要钉的是**编号不许重发**：`machine.id` 一旦定下就跟着档案走。
 * 每次重探都发一个新编号，多机对照（A/B）就再也对不上了，而这件事发生时不报错。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/env-fingerprint.mjs')

/**
 * 摘掉可选的机器级变量（装在哪、什么时区、多机编号），只留 Node 自身需要的那几项。
 *
 * 为什么不能整个 `env -i`：Windows 上连 CSPRNG 都初始化不了（Node 直接断言崩溃，
 * 退出码 134）——那是**没给系统环境**，不是「缺环境变量」。这条闸要测的是后者。
 */
function bare() {
  const env = { ...process.env }
  for (const k of ['USERPROFILE', 'LOCALAPPDATA', 'TZ', 'DSH_HOME', 'FG_SESSIONS_DIR', 'FG_MACHINE_ID']) delete env[k]
  env.FG_MACHINE_ID = ''
  return env
}

test('最干净的环境 → 照样出档案，探不到的字段落成 unknown / false', () => {
  const dir = tempDir('envfp')
  const out = join(dir, 'fp.json')
  const r = spawnSync('node', [TOOL, '--out', out], { encoding: 'utf8', env: bare() })
  const ok = r.status
  let fp = null
  try {
    fp = JSON.parse(readFileSync(out, 'utf8'))
  } catch {
    /* 落盘失败时下面的断言会说明 */
  }
  remove(dir, { recursive: true, force: true })

  assert.equal(ok, 0, `缺环境变量不许抛：${r.stderr}`)
  assert.ok(fp, '档案必须落盘——会话启动只读它')
  assert.equal(fp.schema, 2)
  assert.equal(fp.machine.id, 'A', '没指定机器编号时用默认 A，不是 undefined')
  assert.equal(typeof fp.platform.encoding, 'string', '编码探不到也给字符串（unknown），不给 null')
  assert.equal(fp.platform.shellSource, 'probe', '没传 --shell 时如实记「这是探出来的」')
  assert.equal(typeof fp.platform.timeZoneOk, 'boolean')
  assert.equal(fp.probe.streak, 0, '首见没有「未变」可比，streak 就是 0')
  assert.equal(fp.probe.ttlMs, 6 * 3600e3, '首份档案 6 小时——与 TTL_FIRST 和文件头一致')
  assert.deepEqual(fp.notes, [])
})

test('已有档案 → 继承编号与首次见到时刻；--shell 记 source=session', () => {
  const dir = tempDir('envfp2')
  const out = join(dir, 'fp.json')
  spawnSync('node', [TOOL, '--out', out], { encoding: 'utf8', env: bare() })
  const first = JSON.parse(readFileSync(out, 'utf8'))
  const r = spawnSync('node', [TOOL, '--out', out, '--shell', 'pwsh'], { encoding: 'utf8', env: bare() })
  const second = JSON.parse(readFileSync(out, 'utf8'))
  remove(dir, { recursive: true, force: true })

  assert.equal(r.status, 0, r.stderr)
  assert.equal(second.machine.id, first.machine.id, '编号跟着档案走，重探不许重发')
  assert.equal(second.machine.firstSeen, first.machine.firstSeen, '首次见到时刻是历史，不许改写')
  assert.equal(second.platform.shell, 'pwsh')
  assert.equal(second.platform.shellSource, 'session', '会话实际执行体优先于探测结果')
  assert.equal(second.probe.streak, 1, '连续未变则 streak 加一，TTL 随之翻倍到 12h')
  assert.equal(second.probe.ttlMs, 12 * 3600e3)
})
