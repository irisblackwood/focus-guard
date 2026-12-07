/**
 * `modules-audit` 的成对用例（2026-12-07，3.5.6 · A 组第 4/5 条）。
 *
 * 判据：文件不属于任何模块必须报。
 *
 * 为什么这条重要：3.5.4 真抓到过一个未登记文件——它不报，等于「没人认领的代码」
 * 在台账上看不见，而台账是模块覆盖率的唯一分母。
 *
 * 夹具走 `FG_REPO_ROOT`：造一个只有 `src/core/` 的临时仓库，塞一个不在清单里的文件。
 * 临时仓库里别的模块路径都不存在，`checkModulePaths` 也会报——所以断言要落在
 * `modules-unowned-path` 这一条上，而不是笼统的「退出码非零」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/modules-audit.mjs')

// 覆盖率的分子来自 `git ls-files`，不是文件系统遍历——临时目录必须先建索引，
// 否则 `tracked` 为空，`unowned` 恒为 0，「未登记文件」这条判据根本走不到。
function repoWithGit() {
  const dir = tempDir('modules-audit')
  mkdirSync(join(dir, 'packages/core/src/core'), { recursive: true })
  writeFileSync(join(dir, 'packages/core/src/core/zzz-unregistered.mjs'), 'export const x = 1\n')
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['add', '-A'], { cwd: dir })
  return dir
}

test('未登记文件 → 报 modules-unowned-path，--strict 非零退出', () => {
  const dir = repoWithGit()
  const r = spawnSync('node', [TOOL, '--json', '--strict'], {
    encoding: 'utf8',
    env: { ...process.env, FG_REPO_ROOT: dir },
  })
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 1, `未登记文件必须红：${r.stdout.slice(0, 300)}`)
  assert.match(r.stdout, /modules-unowned-path/)
  assert.match(r.stdout, /zzz-unregistered/, '要指名是哪个文件，不然人得自己翻')
})

test('真仓库 → 无未归属文件，--strict 绿', () => {
  const r = spawnSync('node', [TOOL, '--json', '--strict'], { encoding: 'utf8' })
  assert.equal(r.status, 0, `真仓库不该红：${r.stdout.slice(0, 400)}`)
  assert.doesNotMatch(r.stdout, /modules-unowned-path/)
})
