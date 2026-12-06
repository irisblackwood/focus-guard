#!/usr/bin/env node
/**
 * 静态闸执行器（tools/gate-fast.mjs，2026-12-04；2026-12-05 加并发）
 *
 * 与 `npm run a && npm run b && …` 是同一条链，只是不再套 npm 外壳。
 * 实测：十六步里 npm 的进程启动与脚本解析约占 0.6 秒/步，合计十秒——比闸门本身还贵。
 *
 * 参数不在这里重抄：每一步的 `scripts` 定义仍是唯一真源，本文件只按它取命令行。
 * 形如 `node <文件> <参数…>` 的脚本直接 spawn；带 shell 拼接、管道、`&&` 的（如
 * `npm run x && npm run y`）原样交回 `npm run`，不为省这一下把语义改掉。
 *
 * ## 为什么可以并发（2026-12-05）
 *
 * 十六道闸**全是只读判据**——写文件的两件事（重生成 `STATUS.md` / `MODULES.md`）
 * 在 pre-commit 里排在 `gate:fast` **之前**，不在这些步骤里。互不写同一份文件，
 * 就可以同时跑；串行等的是 I/O 与进程启动，不是逻辑依赖。
 *
 * 实测（2026-12-05，本机热缓存）：串行 5201ms → 并发 4 约 2.1s。
 * 大头是 `ci:parity` 1930ms（要 spawn bash/pwsh 去解析 workflow 脚本块），
 * 它一个人就占 37%，且与其余十五步毫无关系。
 *
 * ## 并发不改语义
 *
 *   · **输出顺序仍是 STEPS 的顺序**：先跑完的等一等，按步号打印，读起来与串行一致；
 *   · **红了就停**：某一步非零即不再派新步，等在飞的落地后按最小失败步号报；
 *   · `FG_GATE_PARALLEL=1` 可退回串行（排查「是不是并发引起的」时用）。
 *
 * 退出码：0 全绿；否则为该步的退出码。
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

/** 顺序即语义：先判内容（文档/清单/契约），后判形式（旧写法/结构/指纹），最后判索引新鲜度。 */
const STEPS = [
  'privacy:gate',
  'knowledge:gate',
  'quality:audit:brief',
  'manifest:check',
  'docs:lint:gate',
  'modules:audit',
  'modules:check-doc',
  'lint:gate',
  'ci:parity',
  'legacy:gate',
  'smells:gate',
  'schema:verify',
  'install:check',
  'docs:drift:strict',
  'docs:refs:strict',
  'index:stale',
]

const PARALLEL = Math.max(1, Math.min(Number(process.env.FG_GATE_PARALLEL) || 4, STEPS.length))
const { scripts = {} } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

/** `node x.mjs --a b` → `[x.mjs, --a, b]`；其余形态（含 `&&`、变量、管道）返回 null。 */
function directArgs(cmd) {
  const m = /^node\s+(\S+)((?:\s+[^\s|&;<>]+)*)$/.exec(cmd ?? '')
  if (!m) return null
  return [m[1], ...m[2].split(/\s+/).filter(Boolean)]
}

/** 跑一步，把输出收进内存（并发时直通 stdout 会交错，读不出哪句属于哪道闸）。 */
function runStep(step) {
  const cmd = scripts[step]
  if (!cmd) return Promise.resolve({ step, status: 1, out: `[gate-fast] package.json 里没有 ${step}\n` })
  const args = directArgs(cmd)
  let child
  try {
    child = args
      ? spawn(process.execPath, args, { cwd: ROOT })
      : spawn('npm', ['run', '--silent', step], { cwd: ROOT, shell: true })
  } catch (e) {
    // Windows 上进程创建失败（spawn UNKNOWN）是同步抛的，`on('error')` 接不住——不拦就整道闸崩。
    return Promise.resolve({ step, status: 1, out: `[gate-fast] ${step} 启动失败：${e.message}\n` })
  }
  return new Promise((done) => {
    let out = ''
    child.stdout.on('data', (d) => {
      out += d
    })
    child.stderr.on('data', (d) => {
      out += d
    })
    child.on('error', (e) => done({ step, status: 1, out: `[gate-fast] ${step} 启动失败：${e.message}\n` }))
    child.on('close', (code) => done({ step, status: code ?? 1, out }))
  })
}

const results = new Array(STEPS.length)
let cursor = 0
/** 最小失败步号；一旦有人红了就不再派新步（与串行「红即停」一致）。 */
let failedAt = -1

async function worker() {
  for (;;) {
    if (failedAt >= 0) return
    const i = cursor
    cursor += 1
    if (i >= STEPS.length) return
    const r = await runStep(STEPS[i])
    results[i] = r
    if (r.status !== 0 && (failedAt < 0 || i < failedAt)) failedAt = i
  }
}

await Promise.all(Array.from({ length: PARALLEL }, worker))

for (let i = 0; i < STEPS.length; i += 1) {
  const r = results[i]
  if (!r) break // 红了之后没派到的步，没有结果
  process.stdout.write(r.out)
  if (r.status !== 0) {
    // 收尾一行说清「哪一步、退出码多少」：上面那堆输出里第一条 ✗ 就是病灶，
    // 但没有这句时人得自己数到第几步，数错一步就重跑一次（2026-12-05）。
    console.error(`\n[gate-fast] ✗ 第 ${i + 1}/${STEPS.length} 步 ${STEPS[i]} 红（exit ${r.status}）`)
    process.exit(r.status)
  }
}
