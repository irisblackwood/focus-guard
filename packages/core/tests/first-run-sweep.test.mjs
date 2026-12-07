/**
 * `first-run-sweep` 的成对用例（2026-12-07，3.5.6 · A 组第 8 条）。
 *
 * 判据：**无写权限 / 判据不成立时静默失败，不阻塞会话**——换句话说，
 * 这道「第二道闸」在任何不确定的情形下都必须选择「不动」。
 *
 * 为什么用整包副本而不是单元测试打头：这个工具的动作是**删数据**，
 * 而它的判据（有没有 `.git`、是不是本包、路径有没有逃出包根）全都依赖「自己站在哪」。
 * 只测判定函数会漏掉「判对了但删错了路径」这一层，所以主力用真副本跑一遍：
 * 装出来的副本（无 `.git`）该清就清，开发副本（有 `.git`）一根毫毛都不许动。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { remove } from '../src/core/delete.mjs'
import { systemTempDir } from '../src/core/temp.mjs'
import { guarded, isOurPackage, inWorkTree } from '../tools/first-run-sweep.mjs'

const CORE = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 夹具必须在**任何工作树之外**——这是 `first-run-sweep` 的判据（祖先有 `.git` 就是开发副本，
 * 一项都不动）。
 *
 * 两个都不要：`tempDir()` 落在 `<repo>/.focus-guard/tmp`（`.git` 就在祖先上，用例永远测不到
 * 「该清」那一路）；自己 `mkdtemp` 会撞 `tmp-hygiene` 的「造目录只有一个入口」——那条规矩
 * 防的正是「进程退出没人删」。
 *
 * 还有一个坑（2026-12-07 实测）：`npm run test:all` 走 `audit-isolation`，它把
 * `TEMP/TMP/TMPDIR` 全指进仓内沙箱（为了不往真实 %TEMP% 撒），于是 `tmpdir()` 也在仓内，
 * `.git` 就在祖先上。表现是**单跑绿、全量红**。
 *
 * 所以这里把三个变量临时指回**用户级 Temp** 再问 `systemTempDir()`，问完立刻还原。
 * 不能靠「删掉三个变量再问」：实测 Node 在三个都缺时给 `C:\WINDOWS\temp`，建目录 EPERM。
 * 落在那里的夹具当场删掉（`systemTempDir` 同时记进 `created`，进程退出还有一道兜底）。
 */
function scratch(tag) {
  const keys = ['TEMP', 'TMP', 'TMPDIR']
  const saved = keys.map((k) => [k, process.env[k]])
  const real = join(process.env.LOCALAPPDATA || '.', 'Temp')
  for (const k of keys) process.env[k] = real
  try {
    return systemTempDir(tag)
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

/** 造一个「装出来的包」：有 package.json 与私有产物，但没有 .git。 */
function installCopy({ withGit = false, name = 'focus-guard' } = {}) {
  const root = scratch('sweep')
  mkdirSync(join(root, 'tools'), { recursive: true })
  mkdirSync(join(root, 'src/core'), { recursive: true })
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name }))
  cpSync(join(CORE, 'tools/first-run-sweep.mjs'), join(root, 'tools/first-run-sweep.mjs'))
  cpSync(join(CORE, 'src/core/delete.mjs'), join(root, 'src/core/delete.mjs'))
  mkdirSync(join(root, '.focus-guard'), { recursive: true })
  writeFileSync(join(root, '.focus-guard', 'AUDIT.log'), '{"action":"deny"}\n')
  mkdirSync(join(root, '.ai'), { recursive: true })
  writeFileSync(join(root, '.ai', 'CASE_FILE.md'), '# 卷宗\n')
  if (withGit) mkdirSync(join(root, '.git'), { recursive: true })
  return root
}

test('安装副本（无 .git）→ 清掉误打包的运行期产物，退出码仍 0', () => {
  const root = installCopy()
  const r = spawnSync('node', [join(root, 'tools/first-run-sweep.mjs')], { encoding: 'utf8' })
  const left = existsSync(join(root, '.focus-guard'))
  const leftCase = existsSync(join(root, '.ai'))
  remove(root, { recursive: true, force: true })
  assert.equal(r.status, 0, `清洁失败不该让会话起不来：${r.stderr}`)
  assert.equal(left, false, `.focus-guard 应被清掉：${r.stdout}`)
  assert.equal(leftCase, false, '.ai 应被清掉')
  assert.match(r.stdout, /已清理 2 项/)
})

test('开发副本（祖先有 .git）→ 一项都不许动', () => {
  const root = installCopy({ withGit: true })
  const r = spawnSync('node', [join(root, 'tools/first-run-sweep.mjs')], { encoding: 'utf8' })
  const kept = existsSync(join(root, '.focus-guard', 'AUDIT.log'))
  remove(root, { recursive: true, force: true })
  assert.equal(r.status, 0)
  assert.equal(kept, true, '开发机上的私有产物是数据，不是垃圾')
  assert.equal(r.stdout, '', '不动就不该有输出')
})

test('不是本包 → 不动；路径逃出包根 → 不动', () => {
  const root = installCopy({ name: 'some-other-package' })
  const r = spawnSync('node', [join(root, 'tools/first-run-sweep.mjs')], { encoding: 'utf8' })
  const kept = existsSync(join(root, '.focus-guard'))
  remove(root, { recursive: true, force: true })
  assert.equal(kept, true, '包名对不上就整件事不做')
  assert.equal(r.stdout, '')

  // 三道保险的纯判据：删数据的代码，不确定就等于不做。
  const outside = scratch('sweep-nopkg')
  const inside = installCopy()
  const dir = scratch('sweep-root')
  try {
    assert.equal(isOurPackage(inside), true)
    assert.equal(isOurPackage(outside), false, '没有 package.json 也不算本包')
    assert.equal(inWorkTree(inside), false, '系统临时目录不在任何工作树里')
    assert.equal(guarded(dir, join(inside, '.focus-guard')), false, '跨根路径不许删')
    assert.equal(guarded(dir, join(dir, 'nope')), false, '不存在的目标不许当成删成功')
  } finally {
    remove(dir, { recursive: true, force: true })
    remove(outside, { recursive: true, force: true })
    remove(inside, { recursive: true, force: true })
  }
})
