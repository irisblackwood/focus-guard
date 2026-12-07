/**
 * `layering-audit` 的成对用例（2026-12-07，3.5.6 · A 组第 2 条）。
 *
 * 判据：母版（`src/core` / `hooks`）里出现宿主专属标识必须报。
 *
 * 为什么成对：只测「该报的报」会养出见谁都报的工具，那种工具最后会被 `|| true` 掉；
 * 只测「干净的不报」会养出什么都不报的工具。两例缺一不可。
 *
 * 夹具走 `FG_REPO_ROOT`（`lib/cli.mjs` 的 `repoRoot()`）：测试把扫描面指到临时仓库，
 * 不在真仓库里写一处 `dsh-native` 再删掉——那会污染工作区，也会让别的用例看见。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/layering-audit.mjs')

/** 造一个只含 `packages/core/src/core/` 的临时仓库。 */
function repoWith(files) {
  const dir = tempDir('layering')
  mkdirSync(join(dir, 'packages/core/src/core'), { recursive: true })
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(dir, 'packages/core/src/core', name), text)
  }
  return dir
}

function run(dir) {
  const r = spawnSync('node', [TOOL, '--strict'], {
    encoding: 'utf8',
    env: { ...process.env, FG_REPO_ROOT: dir },
  })
  remove(dir, { recursive: true, force: true })
  return r
}

test('母版里写一处 dsh-native → 必须报，且 --strict 非零退出', () => {
  const r = run(repoWith({ 'bad.mjs': "export const host = 'dsh-native'\n" }))
  assert.equal(r.status, 1, `泄漏必须让 --strict 红：${r.stdout}`)
  assert.match(r.stdout, /母版出现 dsh 专属标识/)
  assert.match(r.stdout, /bad\.mjs:1/, '要指到具体行，不然人得自己找')
})

test('干净的母版 → 必须静默（0 处分层泄漏）', () => {
  const r = run(repoWith({ 'good.mjs': 'export const x = 1\n' }))
  assert.equal(r.status, 0, `没有泄漏就不该红：${r.stdout}`)
  assert.match(r.stdout, /发现 0 处分层泄漏/)
})
