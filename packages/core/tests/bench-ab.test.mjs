/**
 * `bench-ab` 的成对用例（2026-12-07，3.5.6 · B 组第 2 条后半）。
 *
 * 判据：只测解析与汇总，**不跑真实会话**——喂假会话能算回已知数字。
 *
 * 为什么要自己压一份 zstd 而不是读本机会话：这台机器上的会话会变（越跑越多），
 * 拿它当夹具等于「断言仓库当前的样子」——那样红的时候分不清是代码坏了还是今天话多。
 * 自己压一份，字符数就写在用例里，随时能复算。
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

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/bench-ab.mjs')

/** 已知字符数的一轮假会话：user 10 字 + assistant 文本 3 字 + 工具参数 2 字 + 工具结果 2 字。 */
const LINES = [
  { type: 'session', id: 's-fake' },
  { type: 'turn/start', time: 1000 },
  { type: 'step/start' },
  { type: 'step/start' },
  { type: 'user/message', data: { message: { content: 'abcdefghij' } } },
  {
    type: 'assistant/message',
    data: {
      message: {
        content: [
          { type: 'text', text: 'XYZ' },
          { type: 'tool-call', name: 'read', arguments: { p: 'q' } },
        ],
      },
    },
  },
  { type: 'tool/result', data: { message: { content: [{ type: 'text', text: 'ok' }] } } },
  { type: 'turn/end', time: 5000 },
]

function sessionsDir() {
  const dir = tempDir('bench-ab')
  mkdirSync(join(dir, 's-fake'), { recursive: true })
  const text = LINES.map((l) => JSON.stringify(l)).join('\n') + '\n'
  writeFileSync(join(dir, 's-fake', 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(text)))
  return dir
}

test('假会话算回已知数字：步数、字符、est4 折算关系、A/B 同会话差值为零', () => {
  const dir = sessionsDir()
  const r = spawnSync('node', [TOOL, '--a', 's-fake', '--b', 's-fake', '--json'], {
    encoding: 'utf8',
    env: { ...process.env, FG_SESSIONS_DIR: dir, FG_AUDIT_FILE: join(dir, 'none.log') },
  })
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 0, r.stderr)
  const j = JSON.parse(r.stdout)
  assert.equal(j.a.steps, 2)
  assert.equal(j.a.turns, 1)
  assert.equal(j.a.toolCallTotal, 1)
  // 20 = user 10 + assistant 文本 3 + 工具参数 1（`{p:'q'}` 只数字符串值 1 个字符）
  //      + 工具结果 6（`[{type:'text',text:'ok'}]` 连 `type` 的 4 个字符一起数）
  // 口径是「递归数所有字符串」——所以 `type` 这类结构字段也计入。这是既有口径，
  // 用例把它写死，免得哪天换口径时既有基线悄悄失真。
  assert.equal(j.a.chars.total, 20)
  assert.equal(j.a.tokens.est4, Math.round(20 / 4), 'est4 口径 = 字符/4')
  assert.equal(j.a.tokens.estCJK, Math.round(20 / 1.6))
  assert.equal(j.delta.chars, 0, '同一会话对自己作差必须为 0')
  assert.equal(j.a.enforcement.denies, 0, '审计文件不存在时按 0 记，不许崩')
})

test('缺 --a/--b → 非零退出并给用法，不许拿空会话凑一份报告', () => {
  const dir = sessionsDir()
  const r = spawnSync('node', [TOOL], {
    encoding: 'utf8',
    env: { ...process.env, FG_SESSIONS_DIR: dir },
  })
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /用法/)
})

test('两个会话都找不到 → 非零退出并指名是谁没找到', () => {
  const dir = sessionsDir()
  const r = spawnSync('node', [TOOL, '--a', 's-fake', '--b', 'nope'], {
    encoding: 'utf8',
    env: { ...process.env, FG_SESSIONS_DIR: dir },
  })
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /找不到会话：a=s-fake b=nope/)
})
