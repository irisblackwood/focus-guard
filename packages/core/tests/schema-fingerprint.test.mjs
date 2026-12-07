/**
 * `schema-fingerprint` 的成对用例（2026-12-07，3.5.6 · 补 3.5.5 C 组欠下的一条）。
 *
 * 判据：**schema 悄悄变了，闸必须红**；无会话可读时**跳过而不是假失败**。
 *
 * 这条闸存在的理由本身就是一次事故：判定条件写着 `args.output_mode`，
 * 而真实工具早就没有这个参数——合成参数测试一路绿，线上一律漏。
 * 所以这里的夹具特意只改一个参数名，不改工具名：那是最难被「名字对不对」糊弄过去的一种漂移。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zstdCompressSync } from 'node:zlib'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/schema-fingerprint.mjs')

function session(dir, props) {
  mkdirSync(join(dir, 's1'), { recursive: true })
  const lines = [
    { type: 'session', id: 's1' },
    {
      type: 'request/header',
      data: { header: { config: { model: 'm' }, tools: [{ name: 'read', parameters: { properties: props } }] } },
    },
  ]
    .map((l) => JSON.stringify(l))
    .join('\n')
  writeFileSync(join(dir, 's1', 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(lines + '\n')))
}

test('同一份会话 → 基线自洽（PASS）；参数改了 → 红', () => {
  const dir = tempDir('schema')
  const baseline = join(dir, 'TOOL-SCHEMA.json')
  session(dir, { path: {}, limit: {} })
  const env = { ...process.env, FG_SESSIONS_DIR: dir, FG_SCHEMA_BASELINE: baseline }

  const upd = spawnSync('node', [TOOL, '--update'], { encoding: 'utf8', env })
  assert.equal(upd.status, 0, upd.stderr)
  assert.match(upd.stdout, /已写基线/)

  const pass = spawnSync('node', [TOOL], { encoding: 'utf8', env })
  assert.equal(pass.status, 0, `同一份 schema 必须绿：${pass.stdout}${pass.stderr}`)
  assert.match(pass.stdout, /PASS/)

  // 只把一个参数换掉：工具还是那个工具，schema 已经不是那个 schema。
  session(dir, { path: {}, offset: {} })
  const fail = spawnSync('node', [TOOL], { encoding: 'utf8', env })
  remove(dir, { recursive: true, force: true })
  assert.equal(fail.status, 1, '参数变了还绿，那这条闸就是装饰')
  assert.match(fail.stderr, /FAIL/)
})

test('无会话可读 → 跳过并退出 0，不制造假失败', () => {
  const dir = tempDir('schema-empty')
  const r = spawnSync('node', [TOOL], {
    encoding: 'utf8',
    env: { ...process.env, FG_SESSIONS_DIR: dir, FG_SCHEMA_BASELINE: join(dir, 'x.json') },
  })
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 0, 'CI 上没有会话目录是常态，不该红')
  assert.match(r.stdout, /跳过：无可读会话/)
})
