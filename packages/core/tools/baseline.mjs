/**
 * 基线对比跑器（2026-12-04）
 *
 * 用途只有一个：回答「这条测试失败是我改出来的，还是本来就红」。
 *
 * 为什么不能再用 `git stash` / `git checkout --`：
 * 一次替换近百个文件，在**注入了 safe-delete shim 的环境**里正好越线。那个 shim 挂在
 * `NODE_OPTIONS` 上（`node-language-shim.cjs`），把一次超过阈值（实测 50）的删除转成
 * 「移到回收站」，超阈值还要确认。`git stash` 一次换掉 97 个文件，回收站留下 383 条
 * （97 个文件各 4 份），看起来像「测试又把源码删了」。
 *
 * 更正（2026-12-05）：12-04 那轮写的是「`rm`、`unlinkSync`、`writeFileSync`、`sed -i`
 * 都不产生条目（四项各测一遍，计数 0 增长）」——那条只在**单文件**上成立。同一个 shim
 * 下删 79 个文件（逐个 `unlinkSync`，不是 `rmSync`）照样全进回收站。判据是**一次删除的
 * 文件数**，不是用哪条 API。用户自己的终端没有这个 shim（`NODE_OPTIONS` 的用户与机器
 * 环境变量均为空），所以这条只约束助手侧的执行，不影响装包用户。
 *
 * 所以这里换成**只读仓、只写临时目录**的做法：
 *   `git archive HEAD` → 解包到临时目录 → 在那里跑命令。
 * 仓内一个字节都不动，也就不可能有文件被替换、被删、被送进回收站。
 *
 * 用法：
 *   node packages/core/tools/baseline.mjs -- node --test packages/core/tests/foo.test.mjs
 *   node packages/core/tools/baseline.mjs -- npm run test:all
 *
 * 限制（写清楚，免得下次误判）：
 *   · 副本里没有 `.git`，依赖 `git` 的用例会失败——这是"基线不可用"，不是"基线红"。
 *   · node_modules 用 junction 指回原仓（只读），不复制。
 *   · 临时目录走 `fg-t-` 前缀，进程退出即删，被 kill 时由 scratch 规则收尾。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '..', '..', '..')

const sep = process.argv.indexOf('--')
const argv = sep >= 0 ? process.argv.slice(sep + 1) : []
if (!argv.length) {
  console.error('[baseline] 用法：node packages/core/tools/baseline.mjs -- <命令> [参数...]')
  console.error('[baseline] 例：  … -- node --test packages/core/tests/risk-observed-audit.test.mjs')
  process.exit(2)
}

const work = tempDir('baseline')
const tar = join(work, '_head.tar')
const tree = join(work, 'tree')

/** 导出 HEAD 到临时树。任何一步失败都要说清是哪一步，否则"基线跑不起来"会被读成"基线红"。 */
function die(step, r) {
  console.error(`[baseline] ${step} 失败（exit ${r.status}）：${(r.stderr || '').toString().slice(0, 300)}`)
  process.exit(3)
}

const archive = spawnSync('git', ['archive', '--format=tar', 'HEAD', '-o', tar], { cwd: repoRoot })
if (archive.status !== 0) die('git archive HEAD', archive)

mkdirSync(tree, { recursive: true })
// 用相对路径解包：GNU tar 见到 `C:\…` 里的冒号会当成「远程主机:路径」，报 "Cannot connect to C:"。
// cwd 已经切到临时目录，`_head.tar` / `tree` 两个相对名够用，也就绕开了这条路。
const untar = spawnSync('tar', ['-xf', '_head.tar', '-C', 'tree'], { cwd: work })
if (untar.status !== 0) die('解包 tar', untar)

// node_modules 用 junction 指回原仓：不复制、不占空间，也不能被副本里的任何代码写坏原目录结构。
for (const rel of ['node_modules', join('packages', 'core', 'node_modules')]) {
  const from = join(repoRoot, rel)
  const to = join(tree, rel)
  if (existsSync(from) && !existsSync(to)) {
    try {
      symlinkSync(from, to, 'junction')
    } catch {}
  }
}

const head = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' })
console.log(`[baseline] 在 HEAD ${String(head.stdout || '').trim()} 的副本上跑：${argv.join(' ')}`)
console.log(`[baseline] 副本：${tree}（仓内零写入，跑完即删）`)

// 命令在副本目录内执行；退出码原样透传，调用方仍能用 `&&` / `||` 判断。
const r = spawnSync(argv[0], argv.slice(1), { cwd: tree, stdio: 'inherit', shell: process.platform === 'win32' })
process.exit(r.status === null ? 4 : r.status)
