/**
 * 临时资源唯一入口（2026-12-04 由「工具侧 / 测试侧两份」合并而来）
 *
 * 合并前：`tests/lib/tmp.mjs` 管测试、`src/core/temp.mjs` 管工具，落点分别是
 * `%TEMP%` 根与 `stateDir()/tmp`。两份代码、两套判据、两个会漏的地方。
 * 临时文件既不属测试也不属工具，属**进程**——进程一死它就是垃圾，所以造与删只能有一处。
 *
 * 判据（少一条就退回「各写一份」）：
 *   ① 落点必须在 `stateDir()/tmp`，否则 `%TEMP%` 根又会长出一堆；
 *   ② 名字必须被 `scratch` 的清理正则认得，否则被 kill -9 后没人收尾；
 *   ③ 进程正常退出必须真的删掉，否则「有 exit 钩子」只是声明；
 *   ④ `FG_KEEP_TMP` 只豁免 exit 自删，不豁免显式 `dispose()`——排查开关不能变成泄漏开关。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { tempDir, tempFile, dispose, SCRATCH_TMP_PREFIX } from '../src/core/temp.mjs'
import { FG_SCRATCH_DIR_RE, FG_SCRATCH_FILE_RE } from '../src/core/scratch.mjs'
import { stateDir } from '../src/core/tempPath.mjs'
import { contractLayer } from './lib/harness.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ENTRY = pathToFileURL(join(HERE, '..', 'src', 'core', 'temp.mjs')).href

// 本文件自己也要落进沙箱：否则它会往真实的 `%TEMP%/focus-guard/tmp` 写，
// 而「临时文件不该进用户可见位置」这条规矩对自己同样成立。
const HOME = tempDir('entry-home')
process.env.FG_STATE_DIR = HOME

/** 在干净 env 下跑一个子进程，验证「进程退出」这一步——它只能从外面观察。 */
function runChild(code, extraEnv = {}) {
  const env = { ...process.env }
  delete env.FG_KEEP_TMP
  Object.assign(env, extraEnv)
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env, encoding: 'utf8' })
  assert.equal(r.status, 0, `子进程失败：${r.stderr}`)
  return JSON.parse(r.stdout)
}

test('落点是 stateDir/tmp —— %TEMP% 根只留 focus-guard 一个条目', () => {
  const dir = tempDir('probe')
  assert.ok(dir.startsWith(join(stateDir(), 'tmp')), `落点不对：${dir}`)
  assert.ok(statSync(dir).isDirectory(), '目录应已创建')
  dispose()
  assert.equal(existsSync(dir), false, 'dispose 之后必须真的不存在')
})

test('名字被 scratch 的清理正则认得——被 kill -9 后才有人收尾', () => {
  // 两层命名（2026-12-07）：`test:all` 与「本文件把 `FG_STATE_DIR` 指进 HOME」这两种情况下，
  // 这里造的都是**内层**，只留 label（见 `tmp-hygiene`「已经在临时树里造的资源用简式名」）。
  // 契约问的是「将来有没有人收尾」→ 看最外层；名字本身的形态按层分开验。
  const dir = tempDir('probe')
  const file = tempFile('probe', 'md')
  const top = contractLayer(dir)
  assert.match(top, FG_SCRATCH_DIR_RE, `整条路径没有任何一层符合清理契约：${dir}`)
  // 文件要么自己带契约（顶层，与目录同级），要么在内层——那它靠父被收走。
  assert.ok(
    FG_SCRATCH_FILE_RE.test(basename(file)) || contractLayer(file) === top,
    `文件既没有自己的契约、也不在任何被认领的树里：${file}`,
  )
  const b = basename(dir)
  if (b.startsWith(SCRATCH_TMP_PREFIX)) {
    assert.match(b, /^fg-t-probe-\d{8}T\d{6}-[A-Za-z0-9]+$/, `顶层名必须是完整契约：${b}`)
  } else {
    assert.ok(b.startsWith('probe-'), `内层名字要留 label（谁造的），实际：${b}`)
    assert.ok(!/\d{8}T\d{6}/.test(b), `内层不该再带时间戳：${b}`)
  }
  dispose()
})

test('临时文件路径不创建——交给调用方写，避免空文件被当成产物', () => {
  const file = tempFile('probe', 'json')
  assert.equal(existsSync(file), false, 'tempFile 不该创建文件')
  dispose()
})

test('ext 传空串则不带扩展名——要目录路径的调用点靠这个', () => {
  const p = tempFile('probe', '')
  assert.equal(/\.[^\\/]+$/.test(basename(p)), false, `不该有扩展名：${p}`)
  dispose()
})

test('tag 里的路径分隔符被剥掉，造不出 box 之外的路径', () => {
  const p = tempFile('../../escape', 'log')
  assert.equal(p.startsWith(join(stateDir(), 'tmp')), true, `逃出了 box：${p}`)
  dispose()
})

test('进程正常退出时自删——这是唯一真正的清理判据', () => {
  const { d, f } = runChild(
    `import { tempDir, tempFile } from ${JSON.stringify(ENTRY)}
const { writeFileSync } = await import('node:fs')
const d = tempDir('exit-probe')
const f = tempFile('exit-probe', 'log')
writeFileSync(f, 'x')
process.stdout.write(JSON.stringify({ d, f }))`,
  )
  assert.equal(existsSync(d), false, `exit 后目录仍存在：${d}`)
  assert.equal(existsSync(f), false, `exit 后文件仍存在：${f}`)
})

test('FG_KEEP_TMP=1 只豁免 exit 自删，显式 dispose 仍删', () => {
  const kept = runChild(
    `import { tempDir } from ${JSON.stringify(ENTRY)}
process.stdout.write(JSON.stringify({ d: tempDir('keep') }))`,
    { FG_KEEP_TMP: '1' },
  )
  assert.equal(existsSync(kept.d), true, '排查开关应保留现场')

  const dropped = runChild(
    `import { tempDir, dispose } from ${JSON.stringify(ENTRY)}
const d = tempDir('keep-explicit')
dispose()
process.stdout.write(JSON.stringify({ d }))`,
    { FG_KEEP_TMP: '1' },
  )
  assert.equal(existsSync(dropped.d), false, '显式 dispose 不受 FG_KEEP_TMP 影响')
})

test('dispose 幂等：连调两次不抛、第二次无事可做', () => {
  const d = tempDir('twice')
  dispose()
  dispose()
  assert.equal(existsSync(d), false)
})

test('同一进程里 tag 相同也不撞名', () => {
  const a = tempFile('dup', 'log')
  const b = tempFile('dup', 'log')
  assert.notEqual(a, b)
  dispose()
})

test('入口不许再出现第二份实现', () => {
  // `tests/lib/tmp.mjs` 曾是测试侧副本。合并后它不该被重新造出来——
  // 这条断言的成本是一个 existsSync，收益是「下次有人图省事再抄一份」会立刻红。
  assert.equal(existsSync(join(HERE, 'lib', 'tmp.mjs')), false, 'tests/lib/tmp.mjs 不该复活')
  const src = readFileSync(join(HERE, '..', 'src', 'core', 'temp.mjs'), 'utf8')
  // 只数**真实创建调用**。模块里还会提到 `mkdtempSync`（退役说明、注释），
  // 按字面计数会把说明文字也算成实现——判据得盯着调用，不是盯着词。
  const creates = src.match(/mkdtempSync\s*\(\s*join\s*\(\s*box\(\)/g) || []
  assert.equal(creates.length, 1, 'temp.mjs 里只该有一处真正造目录的调用')
})
