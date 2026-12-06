#!/usr/bin/env node
/**
 * 客户版打包（tools/client-pack.mjs，2026-12-05）
 *
 * 只做一件事：**把已经验过的树打成 tgz，并把指纹记下来。**
 * 校验不在这里——它在 `npm run check` 里，本脚本由 `npm run client:pack` 串在
 * check 之后，`&&` 把「红着也能打出一个包」这条路断掉。
 *
 * 为什么不复用 `client:path` 里那次 pack：那个 pack 落在系统临时目录、验完即删，
 * 而且它验的是「这棵树能打出合格的包」，**不是「我手上这个文件合格」**。
 * 交付物必须自己算一次指纹——事后问「客户装的是哪一版」，只能靠这行留痕回答。
 *
 * 留痕口径：`AUDIT.log` 追加一条 `client-pack` 事件，evidence 里是
 * `名字 + sha256 + 文件数`。与 pre-push 的 `ci-pre-push` 同一形状，不另造格式。
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { removeHard } from '../src/core/delete.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const PKG = join(ROOT, 'packages', 'core')
const DIST = join(ROOT, 'dist')
const WIN = process.platform === 'win32'

const { version } = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'))
const name = `focus-guard-${version}.tgz`
const out = join(DIST, name)

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

mkdirSync(DIST, { recursive: true })
const before = existsSync(out) ? sha256(out) : ''

/**
 * 交付前先过全量。**不再把并发压到 1**（2026-12-05 晚改）。
 *
 * 原先这里设 `FG_TEST_CONCURRENCY=1`，理由是「默认 4 在 Windows 上偶发红，交付要一次就对」。
 * 代价是交付一趟 76s——而交付是**唯一必须快**的那一趟。现在两处根因都处理掉了
 * （`saveCase` 对 EPERM 重试、`acceptance` 套件内并发），全量 4 并发跑得稳，
 * 于是回到默认：交付 21s 而不是 54s。真撞上偶发红时用 `FG_CHAIN_SERIAL=1 npm run check` 复现。
 *
 * 用 `stdio: 'inherit'` 让失败清单直接流到眼前：那条清单已经是「文件:行号 · 函数 · 原因」，
 * 本脚本不再转述一遍，免得同一件事有两种说法。
 */
function runCheck() {
  const r = spawnSync(WIN ? 'npm.cmd' : 'npm', ['run', 'check'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: WIN,
    env: process.env,
  })
  return r.status === 0
}

// ── 同一棵树只验一次（2026-12-05）──────────────────────────────────────────
//
// 病根：`client:pack` 内部跑 `npm run check`，而人（和我）习惯在它前面先手跑一次 check——
// 同一条链跑两遍，76s 变 152s，一次交付拖成五分钟。
// 判据不能靠「记得别跑两遍」，那正是同一个错犯到第 10 次的原因。改成工作树指纹：
// `check` 绿了就在 `.focus-guard/verify-stamp.json` 记下当前树的 git tree hash；
// `client:pack` 先算同一个 hash，一致就跳过校验，不一致（哪怕改一个字）照跑。
// 算不出 hash（无 git / 非仓库）时一律照跑——**宁可慢，不可漏**。
const STAMP = join(ROOT, '.focus-guard', 'verify-stamp.json')

function treeHash() {
  const idx = join(ROOT, '.focus-guard', `.idx-${process.pid}`)
  try {
    mkdirSync(dirname(idx), { recursive: true })
    const env = { ...process.env, GIT_INDEX_FILE: idx }
    if (spawnSync('git', ['add', '-A'], { cwd: ROOT, env, stdio: 'ignore' }).status !== 0) return ''
    const wt = spawnSync('git', ['write-tree'], { cwd: ROOT, env, encoding: 'utf8' })
    return wt.status === 0 ? (wt.stdout || '').trim() : ''
  } catch {
    return ''
  } finally {
    removeHard(idx)
  }
}

const tree = treeHash()

if (process.argv.includes('--stamp')) {
  if (!tree) {
    console.error('[client-pack] 取不到工作树指纹（无 git？），未写戳——下次仍会照跑校验')
    process.exit(1)
  }
  mkdirSync(dirname(STAMP), { recursive: true })
  writeFileSync(STAMP, JSON.stringify({ tree, at: new Date().toISOString().replace(/\.\d+Z$/, 'Z') }))
  process.exit(0)
}

let verified = false
if (tree) {
  try { verified = JSON.parse(readFileSync(STAMP, 'utf8')).tree === tree } catch {}
}

if (verified) {
  console.log(`[client-pack] 这棵树已验过（${tree.slice(0, 12)}），跳过重复校验`)
} else if (!runCheck()) {
  console.error('[client-pack] 校验未通过，不产出 tgz（失败清单见上方）')
  process.exit(1)
} else if (tree) {
  mkdirSync(dirname(STAMP), { recursive: true })
  writeFileSync(STAMP, JSON.stringify({ tree, at: new Date().toISOString().replace(/\.\d+Z$/, 'Z') }))
}

const pack = spawnSync(WIN ? 'npm.cmd' : 'npm', ['pack', '--pack-destination', DIST], {
  cwd: PKG,
  encoding: 'utf8',
  shell: WIN,
  timeout: 300000,
})
if (pack.status !== 0) {
  console.error(`[client-pack] npm pack 失败：${((pack.stderr || pack.stdout) || '').trim().slice(0, 300)}`)
  process.exit(1)
}
if (!existsSync(out)) {
  console.error(`[client-pack] pack 报成功但没找到 ${out}`)
  process.exit(1)
}

// `npm pack` 的 notice 里已经有文件数与打包体积，不另跑一遍 tar 去数。
// 注意走 stderr：npm 的 notice 全在那边，只读 stdout 会得到一串 `?`（2026-12-05 实测）。
const notice = `${pack.stdout || ''}${pack.stderr || ''}`
const total = (/total files:\s*(\d+)/.exec(notice) || [])[1] || '?'
const packed = (/package size:\s*([\d.]+\s*[kMG]?B)/.exec(notice) || [])[1] || '?'
const after = sha256(out)
const bytes = statSync(out).size

// 留痕：写不进就报，不静默——交付没有指纹，等于没有交付记录。
try {
  const { auditFilePath } = await import('../src/core/audit-writer.mjs')
  const evidence = `${name} sha256:${after} ${total} 文件 ${bytes} 字节`
  const row = {
    ts: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    session: 'ci-local',
    action: 'client-pack',
    trigger: 'client-pack',
    level: null,
    evidence,
    pardon: false,
  }
  appendFileSync(auditFilePath(), `${JSON.stringify(row)}\n`)
} catch (e) {
  console.error(`[client-pack] 留痕失败（包已生成，但这条交付没有记录）：${(e && e.message) || e}`)
  process.exit(1)
}

console.log(`\n客户版  ${name}`)
console.log(`  ${bytes} 字节 / ${total} 文件 / 打包体积 ${packed}`)
console.log(`  sha256  ${after}`)
if (before && before !== after) console.log(`  覆盖了旧包（旧 sha256 ${before.slice(0, 12)}…）`)
if (before && before === after) console.log('  与旧包内容完全一致（sha256 相同）')
console.log(`  装法    dsh plugin --profile <name> add file:${out}`)
console.log('  已留痕  AUDIT.log · client-pack\n')
