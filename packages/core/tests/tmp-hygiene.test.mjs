/**
 * 临时资源必须走统一入口（2026-12-03 立，2026-12-04 扩到全仓并合成一个口）
 *
 * ## 为什么最后只有一个入口
 *
 * 12-03 只扫 `tests/`，于是 `tools/` 下八个工具照旧各写一份
 * `mkdtempSync(join(tmpdir(), 'fg-xxx-'))`：四个自删、两个删一半、两个不删。
 * 12-04 上午扩到 `tools + src`，但仍分两侧——`tests/lib/tmp.mjs` 管测试、
 * `src/core/temp.mjs` 管工具，落点还不一样（`%TEMP%` 根 vs `stateDir()/tmp`）。
 *
 * 分两侧本身就是缺陷：同一个「造了就该在进程退出时删」的规则被实现两遍，
 * 判据、前缀、清理钩子各有各的写法，改一处漏一处——用户看到的是「同一个 bug 修了四五遍」。
 * 临时文件不属测试也不属工具，属进程；所以入口也只能有一个：`src/core/temp.mjs`。
 *
 * ## 判据
 *
 * 抓的是**造**，不是**读**。两种形态违规：
 *   - `mkdtempSync(...tmpdir()...)`  —— 目录不该自己建
 *   - `join(tmpdir(), ...)`          —— 路径不该自己拼
 *
 * `tmpdir()` 单独出现（`readdirSync(tmpdir())`、`p.replace(tmpdir(), '<tmp>')`）
 * 只是读或显示，放行——把它们也算进去，闸就会逼人为一行日志改 import。
 *
 * ## 为什么这闸必须存在
 *
 * 统一入口的价值全在「没人能绕过去」。只靠注释说「请走 temp.mjs」，下一个新工具
 * 作者没读到注释就又是一份 `mkdtempSync`；而它不会立刻报错，只会在用户下次清临时
 * 目录时被看见。能被忘掉的约定不是约定，所以要一条会红的断言。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const TESTS = dirname(fileURLToPath(import.meta.url))
const PKG = join(TESTS, '..')
/** 三处都会造临时资源，三处都要同一个入口。只扫 tests 时，`tools/` 下八个工具照旧各写一份。 */
const ROOTS = [TESTS, join(PKG, 'tools'), join(PKG, 'src')]
const ALLOWED = new Set([
  // 本文件：判据的正则本身就写着这两种形态，不排除会自己抓自己
  join(TESTS, 'tmp-hygiene.test.mjs'),
  // `stateDir()` 的定义处：它**必须**拼 tmpdir 根，这是整个体系的唯一落点
  join(PKG, 'src', 'core', 'tempPath.mjs'),
])

/** 造目录 / 拼路径的两种形态。读与显示不算。 */
const OFFENSE = [/mkdtempSync\s*\([^)]*tmpdir\s*\(/, /join\s*\(\s*tmpdir\s*\(/]

/**
 * tag 不许拼接。反查（`tools/tmp-why.mjs`）在账本缺失时靠「tag 字面量能 grep 到」定位候选，
 * `tempDir('x-' + n)` 造出来的名字没有可检索的词，等于放弃反查。
 * 转发（`tempDir(tag)`）放行——源头仍是某个调用点的字面量。
 */
const TAG_CONCAT = [/temp(?:Dir|File)\(\s*`[^`]*\$\{/, /temp(?:Dir|File)\(\s*[A-Za-z_$][\w$]*\s*\+/]

function walk(dir) {
  const out = []
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else if (p.endsWith('.mjs')) out.push(p)
  }
  return out
}

/** 按模式扫三处源码树，返回「文件 + 行」清单。两个判据共用同一套遍历与注释过滤。 */
function scanFor(patterns) {
  const offenders = []
  for (const root of ROOTS) {
    for (const f of walk(root)) {
      if (ALLOWED.has(f)) continue
      const lines = readFileSync(f, 'utf8').split('\n')
      const hits = []
      lines.forEach((ln, i) => {
        // 注释里的反例不算：只认代码行
        if (/^\s*(\*|\/\/)/.test(ln)) return
        if (patterns.some((re) => re.test(ln))) hits.push(`${i + 1}: ${ln.trim().slice(0, 70)}`)
      })
      if (hits.length) offenders.push(`${relative(PKG, f).replace(/\\/g, '/')}\n    ${hits.join('\n    ')}`)
    }
  }
  return offenders
}

test('tests / tools / src 都不许自己造 tmpdir 路径——临时资源一律走统一入口', () => {
  const offenders = scanFor(OFFENSE)
  assert.deepEqual(
    offenders,
    [],
    `这些文件自己造临时目录/拼临时路径，进程退出不会删，兜底又只在会话启动跑：\n  ${offenders.join('\n  ')}\n` +
      `一律改用 src/core/temp.mjs 的 tempDir('tag') / tempFile('tag', 'log')——测试与工具同一个入口。`,
  )
})

test('造目录只有一个入口：mkdtemp 只许出现在 temp.mjs 与 client-verify.mjs', () => {
  // 2026-12-06 补口子。上面那条 OFFENSE 只抓「`mkdtempSync` 里套 `tmpdir()`」和
  // 「`join(tmpdir(), …)`」两种形态——于是 `mkdtempSync(join(stateDir(), 'x-'))`
  // 这种「换个根自己造」的写法能整条绕过去，而且照样不受 `dispose()` 管。
  // 判据改成**这个动作本身**：谁要造目录，谁就走 `tempDir()`。
  //
  // 两处放行，都是「在统一入口里再造一层」而非另起一套：
  //   · `temp.mjs`——`tempDir()` 自己的实现（在 box 里 `mkdtempSync`）；
  //   · `tools/client-verify.mjs`——在校验沙箱里按用例再造子目录，父目录来自 `tempDir()`。
  const OK = new Set([join(PKG, 'src', 'core', 'temp.mjs'), join(PKG, 'tools', 'client-verify.mjs')])
  const CALL = /\bmkdtemp(?:Sync)?\s*\(/
  const hits = []
  for (const root of ROOTS) {
    for (const f of walk(root)) {
      if (OK.has(f)) continue
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((ln, i) => {
          if (/^\s*(\*|\/\/)/.test(ln)) return
          if (CALL.test(ln)) hits.push(`${relative(PKG, f).replace(/\\/g, '/')}:${i + 1}`)
        })
    }
  }
  assert.deepEqual(hits, [], `临时目录只能由 src/core/temp.mjs 的 tempDir() 造，实际还有：${hits.join(', ')}`)
})

test('tag 必须是字面量：拼接出来的 tag 无法反查父文件', () => {
  const offenders = scanFor(TAG_CONCAT)
  assert.deepEqual(
    offenders,
    [],
    `这些调用点的 tag 是拼出来的，名字里没有可检索的词，事后只能靠猜：\n  ${offenders.join('\n  ')}\n` +
      `tag 用字面量（\`tempDir('mutate')\`）；确实需要变量就让它来自字面量，别拼。`,
  )
})

test('入口造的路径必须被 scratch 的清理正则认得', async () => {
  const { tempDir, tempFile, dispose } = await import('../src/core/temp.mjs')
  const { FG_SCRATCH_DIR_RE } = await import('../src/core/scratch.mjs')
  const { contractLayer } = await import('./lib/harness.mjs')
  const d = tempDir('hygiene')
  const f = tempFile('hygiene', 'log')
  // 两层命名（2026-12-07）：`test:all` 里本进程的落点自己就在 `fg-t-test-…` 沙箱里，
  // 于是这里造的是**内层**。而「被 kill 后有没有人收尾」问的是**最外层**那一层——
  // 内层随父被 TTL 收走，不必（也不该）自己再带一条契约。
  const top = contractLayer(d)
  assert.match(top, FG_SCRATCH_DIR_RE, `整条路径没有任何一层符合清理契约，被 kill 后没人收尾：${d}`)
  // 文件要么自己带契约（顶层，与目录同级），要么在内层——那它靠父被收走。
  const { FG_SCRATCH_FILE_RE } = await import('../src/core/scratch.mjs')
  const base = (p) => p.split(/[\\/]/).pop()
  assert.ok(
    FG_SCRATCH_FILE_RE.test(base(f)) || contractLayer(f) === top,
    `文件既没有自己的契约、也不在任何被认领的树里：${f}`,
  )
  dispose()
})

/**
 * 两层命名（2026-12-07）。
 *
 * 现场是用户翻回收站翻出来的：`<项目>/.focus-guard/tmp/fg-t-outer-…/focus-guard/tmp/fg-t-inner-…`
 * ——一层全前缀目录套一层全前缀文件。成因是 `FG_STATE_DIR` 被指到沙箱内部（61 个用例经
 * `harness.sandbox()` 这么干），盒子就落进了上一层的临时树里，而命名没看这层关系。
 *
 * 外层要前缀，是因为清理端按前缀认领（上一条用例钉着）；内层不要，是因为「谁、什么时候」
 * 外层那条路径已经写完了，再抄一遍只是噪音，还多占二十来个字符的路径预算。
 */
test('已经在临时树里造的资源用简式名：前缀与时间戳由外层负责', async () => {
  const { tempDir, tempFile, dispose } = await import('../src/core/temp.mjs')
  const prev = process.env.FG_STATE_DIR
  const outer = tempDir('hygiene')
  process.env.FG_STATE_DIR = join(outer, 'focus-guard')
  try {
    const inner = tempDir('hygiene')
    const f = tempFile('hygiene', 'json')
    const base = (p) => p.split(/[\\/]/).pop()
    assert.ok(!base(inner).startsWith('fg-t-'), `内层目录还在重复完整契约：${base(inner)}`)
    assert.ok(!base(f).startsWith('fg-t-'), `内层文件还在重复完整契约：${base(f)}`)
    assert.ok(base(inner).includes('hygiene'), `内层名字要留 label（谁造的），实际：${base(inner)}`)
    assert.ok(!/\d{8}T\d{6}/.test(base(inner)), `内层名字不该再带时间戳：${base(inner)}`)
  } finally {
    if (prev === undefined) delete process.env.FG_STATE_DIR
    else process.env.FG_STATE_DIR = prev
    dispose()
  }
})

test('不许在 tests/lib 下另起一份临时入口', () => {
  // 12-04 合并前这里是 `tests/lib/tmp.mjs`。只要有人再建一个同名或同形状的模块，
  // 「入口只有一个」就退回成口号。判据取「目录里有哪些 .mjs」，成本一次 readdir。
  const lib = join(TESTS, 'lib')
  const names = readdirSync(lib).filter((n) => n.endsWith('.mjs')).sort()
  assert.deepEqual(names, ['harness.mjs'], `tests/lib 只该有夹具，实际：${names.join(', ')}`)
})

// ───────────────────────────────────────────────────────────────────────────
// 狠抓：删的那一侧也要有判据（2026-12-04）
// ───────────────────────────────────────────────────────────────────────────

/**
 * 只扫 `temp.mjs` 的 `dispose()` 函数体。
 *
 * 判据是「删失败必须留痕」。原来的实现是 `try { rmSync(...) } catch {}`——EBUSY 与
 * 「已删干净」在外部完全同形，于是「清了半天还有」永远查不出原因。`scratch.mjs`
 * 重构时立的规矩正是「不吞错误」，同一条规矩对产生端同样成立。
 */
function disposeBody() {
  const src = readFileSync(join(PKG, 'src', 'core', 'temp.mjs'), 'utf8')
  const start = src.indexOf('export function dispose(')
  assert.notEqual(start, -1, 'temp.mjs 里找不到 dispose()')
  // 到下一个顶层 `function` / 顶层 `// ──` 分隔为止
  const rest = src.slice(start)
  const end = rest.search(/\n(?:export )?function |\n\/\/ ─{10}/)
  return end > 0 ? rest.slice(0, end) : rest
}

test('dispose 不许静默吞错：删失败与删完仍在都必须留痕', () => {
  const body = disposeBody()
  assert.equal(
    /catch\s*\{\s*\}/.test(body),
    false,
    'dispose 里有 `catch {}`：EBUSY / EPERM 会被吞掉，外部看到的"清理成功"是假的。\n' +
      '失败必须 record({ op: "dispose", failed: [...] })。',
  )
  assert.match(body, /op:\s*['"]dispose['"]/, 'dispose 没有落账本：反查分不清"删了"与"从没删"')
  assert.match(body, /existsSync\(p\)/, '删完没有复查：rm 返回 ≠ 文件真的走了（Windows 句柄占用）')
})

test('账本写入失败不许静默：record 要把失败变成可报的数字', () => {
  const src = readFileSync(join(PKG, 'src', 'core', 'temp.mjs'), 'utf8')
  assert.match(src, /ledgerBroken|ledgerFail/i, '账本写失败没有计数：排查会缺少父文件却无人知道')
})

test('落点只有一个来源：tempPath 不许再拼 tmpdir', () => {
  const src = readFileSync(join(PKG, 'src', 'core', 'tempPath.mjs'), 'utf8')
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.equal(
    /tmpdir/.test(code),
    false,
    'tempPath 里又出现了 tmpdir：2026-12-04 起落点统一在 <项目>/.focus-guard，\n' +
      '%TEMP% 零写入。要临时目录请用 tempDir()（src/core/temp.mjs）。',
  )
})

test('反查端不许和产生端分家：temp.mjs 必须转出查询接口', () => {
  const src = readFileSync(join(PKG, 'src', 'core', 'temp.mjs'), 'utf8')
  for (const name of ['queryLedger', 'groupRuns', 'ledgerGone', 'explainTempName']) {
    assert.match(src, new RegExp(`\\b${name}\\b`), `temp.mjs 没有转出 ${name}：调用方要认识两个模块`)
  }
})

test('「扫不动」不许记成「收不掉」：reap-fail 只收 remove 阶段', () => {
  const src = readFileSync(join(PKG, 'src', 'core', 'scratch.mjs'), 'utf8')
  // 静态钉住分流：readdir/lstat 失败时一次删除都没发生，混进 reap-fail 会让反查
  // 对这类名字给「查谁握着它」——而它连回收名单都没进过。
  assert.match(src, /phase === "remove"|phase === 'remove'/, '没有按阶段分流：扫描失败会被记成回收失败')
  assert.match(src, /op: "scan-fail"|op: 'scan-fail'/, 'scan-fail 没有单独记账：两类失败又混回一行')
})
