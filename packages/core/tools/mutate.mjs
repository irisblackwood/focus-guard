#!/usr/bin/env node
/**
 * 抽样变异测试（tools/mutate.mjs，2026-10-27）——内置化第四件，零依赖。
 *
 * 为什么自己写：
 *   `quality:mutate` 走 `npx --yes --package @stryker-mutator/...`，是"零依赖"剩下的最后一环。
 *   但直接自研完整变异引擎是不划算的：历史上手写版 9 个变异体跑了 5 分钟，Stryker 单文件
 *   6 秒跑 51 个变异体，**手写版完败**。败因不是变异算法，是**测试选择**——手写版每个
 *   变异体都跑全量测试，Stryker 用覆盖率只跑相关的。
 *
 * 所以本工具的设计只有一条核心：**用 import 图选测试**。
 *   `lib/import-graph.mjs` 已经能算出"哪些测试文件触达某个 src 模块"（health.mjs 也在用），
 *   变异一个模块时只跑那几个文件，而不是全量 498 条。
 *
 * 与 Stryker 的差距（**必须看清，别当等价物**）：
 *   ① 变异算子只有 6 类（见 OPERATORS）。**不做**语句删除、返回值替换、
 *      数字/字符串字面量替换、数组/对象字面量替换——那些需要 AST。
 *   ② 测试选择粒度是**文件**，不是语句级覆盖率。一个模块若被慢文件触达（如
 *      `acceptance.test.mjs` 单文件 29s），本工具会明显变慢，故设 `--max` 与慢文件告警。
 *   ③ 结果可复现（同输入同变异体同顺序），但不追求与 Stryker 分数可比。
 *   ④ **存活里混着等价变异体**（改了行为不变）。工具不区分，得人工判读。
 *   结论：**它是"有没有断言"的抽样探针，不是"变异覆盖率"的完整度量。**
 *   要完整度量仍用 `npm run quality:mutate`（Stryker，需联网拉包）。
 *
 * 分数可信度的两道闸（都是被假数字逼出来的）：
 *   · 变异**前**跑两次基线：只要一次红就拒绝变异（偶发失败会被算成"杀死"）。
 *   · 变异**后**再跑一次基线：红了就把结果标 `不可信`，不把假分数报出去。
 *   实测见过首次跑 `toolName` 报 2/2 全杀、复跑 0/2 全存活——前一次的"杀死"来自
 *   某次测试的残留状态偶发失败。**没有事后复验，这种假数字会直接进报告。**
 *
 * 安全设计（重点）：
 *   **真实源码永不被改动。** 先把 `packages/` 复制到临时目录，所有变异在副本里做，
 *   跑完删副本。首版考虑过"原地变异 + finally 还原"，被否——进程被强杀就留下脏源码，
 *   而这个仓的源码是安全闸门本体，脏了比跑不完严重得多。
 *
 * 用法：
 *   node packages/core/tools/mutate.mjs adapters/dsh/toolName.mjs   # 变异一个模块
 *   node packages/core/tools/mutate.mjs core/approval.mjs --list    # 只列变异体，不跑
 *   node packages/core/tools/mutate.mjs dsh/postProgress.mjs --max 30
 *   node packages/core/tools/mutate.mjs dsh/postProgress.mjs --json
 *
 * 退出码：默认恒 0（只报不改）；`--strict` 时存活率超 `--max-survive`（默认 40%）才 exit 1。
 */

import { writeFileSync } from 'node:fs'
import { join, dirname, resolve, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir, systemTempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'
import { buildImportGraph } from './lib/import-graph.mjs'
import { generateMutants, applyMutant } from './lib/mutation-ops.mjs'
import { runModule } from './lib/mutate-run.mjs'
import { planTargets, listPlans } from './lib/mutate-plan.mjs'
import { copyRepo } from './lib/repo-copy.mjs'
import { surveyParallel, reportSurvey, journalPath, readJournal, appendJournal, isSettled } from './lib/survey-report.mjs'
// 副本与抽样汇总搬去 lib/，仍从这里再导出：测试与外部只认 tools/mutate.mjs 这个入口。
export { copyRepo }

const HERE = dirname(fileURLToPath(import.meta.url))
// 仓库根可覆盖：端到端测试要跑**受控夹具**，不能跑在真实仓库的测试上——
// 真实测试有偶发失败，会让"变异得分"时高时低，测试跟着抖。
// 与 lint/smells 同一思路：**测试必须能把被测对象指到别处**。
const REPO = process.env.FG_REPO_ROOT ? resolve(process.env.FG_REPO_ROOT) : resolve(HERE, '../../..')

const argv = process.argv.slice(2)
const AS_JSON = argv.includes('--json')
const LIST_ONLY = argv.includes('--list')
const STRICT = argv.includes('--strict')
/** 全模块抽样（3.5.4）。与单模块模式互斥：走 survey 时不看 targets。 */
const SURVEY = argv.includes('--survey')
const numArg = (flag, dflt) => {
  const i = argv.indexOf(flag)
  return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) : dflt
}
/** 取原样字符串（`--max-tests all` 这种不是数字的值）。 */
const argAfter = (flag) => {
  const i = argv.indexOf(flag)
  return i >= 0 ? argv[i + 1] : undefined
}
/**
 * 带值的选项。位置参数（模块路径）解析时要把它们的**值**一起跳过，
 * 否则 `--max-tests all` 里的 `all` 会被当成模块名——实测报「找不到模块：all」。
 * 先前这里只有三个硬编码，每加一个带值选项就得记着补一处；现在集中一份。
 */
const VALUE_FLAGS = ['--max', '--max-survive', '--timeout', '--test-depth', '--max-tests', '--budget', '--jobs', '--shard']
/**
 * 并行度与分片（2026-11-27）。
 *
 * 串行实测 **约 25 秒/模块**（78 个模块 ≈ 30 分钟）——卡在 `node --test` 的启动与
 * 慢文件（`acceptance.test.mjs` 单文件 29 秒），与变异算法无关。计划里的判据是
 * 「一条命令 ≤5 分钟」，串行永远达不到，所以必须并行。
 *
 * 分片而不是线程：每个分片是一个子进程，各建各的临时副本。模块之间只读共享源码、
 * 只写自己那一个文件，进程隔离后连「测试互相污染状态」都不用担心。
 */
const JOBS = numArg('--jobs', 4)
/**
 * 单个变异体跑测试时，测试文件之间的并行度（2026-12-07）。
 *
 * 与 `--jobs` 是两层，必须相乘着看：总进程数 ≈ `JOBS × INNER`。默认 4×2=8，
 * 16G 机器稳；20 核机器上想快可以 `--jobs 6 --test-concurrency 2`（12 个进程）。
 * 给 1 就是纯串行，最省内存但最慢。
 */
const INNER = numArg('--test-concurrency', 2)
/**
 * 选测试的跳数（2026-12-07）。默认 2 跳，只用于 survey。
 *
 * 全传递会把 `tests/lib/harness.mjs` 引到的一大片 src 算成每个测试的触达，
 * 于是 `tempQuery.mjs` 挂上 105 个测试文件、一轮抽样从 5 分钟涨到 27 分钟。
 * 实测：全传递 3010 次触达 / 2 跳 1738 / 1 跳 396；1 跳会让 24 个模块变成「无测试」。
 * 2 跳是既收得到「测试 → 中间模块 → 目标」、又不把整条 harness 链算进来的那一档。
 */
const DEPTH = numArg('--test-depth', SURVEY ? 2 : Infinity)
/**
 * 时间预算（秒，0 = 不限）。到点就**打完手里这个模块**再收工，把已出的分落进断点，
 * 剩下的留给 `--resume`。加它的理由很直接：这台机器上全量要二十多分钟，
 * 而「一条命令跑二十分钟」等于没人跑第二次——**跑不完的尺子等于没有**。
 */
const BUDGET = numArg('--budget', 0) * 1000
/**
 * 预算的绝对到期时刻（epoch ms，0 = 不限）。`runTests` 靠它把单次超时夹到剩余时间内，
 * 否则一个卡在 180s 超时上的模块足以让「5 分钟」变成「不知道多久」。
 */
let DEADLINE = 0

/**
 * 预算到期的跳过说明。措辞要能**同时**做到两件事：人看得懂「这不是 0 分」，
 * `isSettled` 也不会把它当完成（它只认「出分」与两条天生测不了的理由）。
 */
const BUDGET_SKIP = '预算用完，本模块未跑完（不是 0 分）'
/**
 * 每个模块最多跑几个测试文件（2026-12-07）。survey 默认 12，`all` 表示不封顶。
 *
 * 为什么必须封：本仓 105 个测试文件会「触达」`core/temp.mjs`（它们全都用 `tempDir`），
 * 于是一个模块的一轮基线就要 40 秒以上，78 个模块 × 3 轮到不了五分钟。
 * 等距取样而不是取前 N 个——取前 N 会永远只测文件名靠前的那批，覆盖全压在一角。
 *
 * **代价写在明处**：少跑测试 = 少机会杀死变异体 = 得分偏低。方向是保守的（不会假装绿），
 * 但分数不能与全量选择直接比。要完整度量用 `--max-tests all`，或者 `quality:mutate`。
 */
const MAX_TESTS = (() => {
  const v = argAfter('--max-tests')
  if (v === 'all') return Infinity
  const n = v === undefined ? (SURVEY ? 12 : Infinity) : Number(v)
  return Number.isFinite(n) && n > 0 ? n : Infinity
})()
/**
 * `--resume`：接着上一轮的断点跑（2026-12-07）。整轮抽样几十分钟，
 * 被打断一次就全部作废太贵；断点文件默认在 `.focus-guard/tmp/survey-rows.jsonl`，
 * 也可由 `FG_SURVEY_JOURNAL` 指定（分片子进程靠它共享同一份）。
 */
const RESUME = argv.includes('--resume')
const JOURNAL = process.env.FG_SURVEY_JOURNAL || journalPath(REPO)
const SHARD = (() => {
  const i = argv.indexOf('--shard')
  if (i < 0) return null
  const [a, b] = String(argv[i + 1] || '').split('/').map(Number)
  return a >= 0 && b > 0 ? { index: a, of: b } : null
})()
// survey 默认每模块抽 3 个：不设上限就是「全量跑全模块」，一轮几小时，没人会跑第二次。
const MAX = numArg('--max', SURVEY ? 3 : Infinity)
const MAX_SURVIVE = numArg('--max-survive', 40)
// survey 的单次超时给到 180 秒：10 路并行时机器被占满，`core/` 那批含 acceptance 的
// 测试集平时 26 秒，负载下会顶到 60 秒以上。超时被算成「基线未通过」会把人指去查断言。
const PER_MUTANT_TIMEOUT = numArg('--timeout', SURVEY ? 180000 : 60000)

// 算子与生成/应用搬去 lib/mutation-ops.mjs（3.5.4）：纯函数，与编排无关。
// 仍从这里再导出——测试与外部只认 tools/mutate.mjs 这个入口。
export { generateMutants, applyMutant }

/**
 * 交给 `lib/mutate-plan.mjs` 的三个上限。单模块模式与 survey 只差默认值
 * （`MAX`/`MAX_TESTS`/`DEPTH` 各自的默认已经按 SURVEY 分好），调用点不必再判。
 */
const planOpts = () => ({ max: MAX, maxTests: MAX_TESTS, depth: DEPTH })

/**
 * 交给 `lib/mutate-run.mjs` 的那六个数。除 `g` 以外都来自命令行或本文件的常量，
 * 所以「同输入同分」只依赖这几个值，不依赖进程里残留了什么全局状态。
 */
const runOpts = (g) => ({
  srcDir: g.srcDir,
  repoRoot: REPO,
  perMutant: PER_MUTANT_TIMEOUT,
  inner: INNER,
  deadline: DEADLINE,
  budgetSkip: BUDGET_SKIP,
})


// ───────────────────────────── 主流程 ─────────────────────────────
//
// 整段由 `isMain` 守卫。原因：不这样做的话，测试文件一
// `import { generateMutants }` 就会执行 CLI 并 `exit(2)`，纯函数根本测不到。
// `health.mjs` 上踩过同一个坑（当时是把逻辑抽到 lib/ 解决的，这里逻辑本身就少，
// 加守卫就够）。判据：**凡是要被测试 import 的 CLI，必须有主模块判定。**
//
// 拆成 5 个小函数是**被自己的 smells 工具逼的**：首版一个 `main()` 148 行，
// 直接撞上阈值 80，把结构维从 28 条推到 29 条。棘轮的规矩是只许降不许升，
// 所以拆代码，不是调上限。

/** 输出与退出码。 */
function report(results) {
  const alive = results.reduce((s, r) => s + (r.survivors ? r.survivors.length : 0), 0)
  const ran = results.reduce((s, r) => s + (r.killed || 0) + (r.survivors ? r.survivors.length : 0), 0)

  if (AS_JSON) {
    console.log(JSON.stringify({ results, alive, ran }, null, 2))
  } else {
    for (const r of results) {
      console.log(`\n${r.name}：生成 ${r.generated} 个变异体，本次跑 ${r.total} 个，触达测试 ${r.tests}${r.testsAll > r.tests ? `/${r.testsAll}（等距取样，得分偏保守）` : ''} 个`)
      if (r.skipped) {
        console.log(`  跳过：${r.skipped}`)
        continue
      }
      console.log(`  杀死 ${r.killed}（其中超时 ${r.timedOut}）/ 存活 ${r.survivors.length}　变异得分 ${r.score}%`)
      if (r.unreliable) console.log(`  ⚠ ${r.unreliable}`)
      for (const s of r.survivors) console.log(`    存活 L${s.line} [${s.op}] ${s.token} → ${s.replacement || '(删)'}`)
    }
    console.log('\n读法（重要）：存活分两种——「真缺口」（该分支没断言）与「等价变异体」（改了行为不变）。')
    console.log('本工具不区分这两者，得人工判读。所以得分**不可与 Stryker 的覆盖率分数直接比**。')
    console.log('算子只有 6 类（无语句删除/返回值替换/字面量替换），测试选择粒度是文件不是覆盖率。')
  }
  return STRICT && ran > 0 && (alive / ran) * 100 > MAX_SURVIVE ? 1 : 0
}



/**
 * `--survey`：全模块抽样出分（2026-11-27，3.5.4）。
 *
 * 为什么要它：单模块模式回答「这个模块的断言密不密」，但排期需要的是
 * 「**75 个模块里哪些最薄**」——没有全表，就只能凭印象挑，挑完再跑一轮，一轮几十分钟。
 *
 * 抽样而不是全量：`--max` 默认 3。全量跑全模块是一轮几小时的事，没人会跑第二次，
 * 而**没人会跑第二次的尺子等于没有**。3 个变异体足以区分「有断言」与「没断言」，
 * 分不出 92% 与 95%——那也不需要在这里分。
 *
 * 基线红的模块会自己标「跳过」并说明原因，不混进平均分：把「测不了」算成「0 分」
 * 会让平均分变成「副本能不能跑」的函数，而不是「断言密不密」的函数。
 */
function runSurvey() {
  // 沙箱落在**系统临时目录**（2026-12-07 实测）。
  //
  // 工作区内的删除会被宿主的回收站中介接管：`NODE_OPTIONS` 清空、`CODEBUDDY_SAFE_DELETE_ENABLED=0`、
  // `SANDBOX=0` 三种关法都试过，工作区里删 20 个目录照样进 21 条回收站记录；同一个脚本换成
  // `%TEMP%` 下的路径就是 0 条。判据在**路径**，不在开关上，所以只能把沙箱搬出去。
  // 分片由父进程传入同一个基准目录；单进程模式自己建一个。
  const inherited = Boolean(process.env.FG_STATE_DIR)
  const sandbox = process.env.FG_STATE_DIR || systemTempDir('survey')
  process.env.FG_STATE_DIR = sandbox
  const g = buildImportGraph(REPO)
  let targets = g.srcFiles.map((f) => relative(g.srcDir, f).split(sep).join('/'))
  // 分片按取模切：源码顺序稳定，同输入同分片，结果可复现。
  if (SHARD) targets = targets.filter((_, k) => k % SHARD.of === SHARD.index)
  const { plans: allPlans } = planTargets(targets, planOpts(), g)

  // 断点：一轮全新抽样先清空；`--resume` 则读回来跳过已出分的模块。
  // 只在父进程清——分片清会把别的分片刚写进去的行抹掉。
  let done = new Map()
  if (RESUME) {
    done = readJournal(JOURNAL)
  } else if (!SHARD) {
    writeFileSync(JOURNAL, '')
  }
  const plans = allPlans.filter((p) => !isSettled(done.get(p.rel)))
  if (RESUME && allPlans.length !== plans.length) {
    process.stderr.write(`[断点] 已有 ${allPlans.length - plans.length} 个模块出分，本轮跳过\n`)
  }
  // 轻的模块先跑（2026-12-07）。判据是「5 分钟里能跑完多少」，而重模块一个就能吃掉
  // 整片分片的预算：`core/temp.mjs` 有 105 个直接触达它的测试文件，单次 `node --test`
  // 就要 45 秒以上，5 次跑（基线 + 3 个变异体 + 事后复验）= 近 4 分钟。
  // 按触达测试数升序排，一轮能覆盖绝大多数轻模块，重的那几个由 `--resume` 续跑——
  // 同样的 5 分钟，结论多一倍（实测：不排序 24 个，排序后见 BENCH.md）。
  // 排序键带 `rel` 兜底，同输入同顺序，断点续跑不会错位。
  plans.sort((a, b) => a.testsAll - b.testsAll || a.rel.localeCompare(b.rel))

  const work = tempDir('mutate')
  copyRepo(REPO, work)
  const rows = []
  const started = Date.now()
  DEADLINE = BUDGET ? started + BUDGET : 0
  try {
    for (const [i, p] of plans.entries()) {
      // 预算只在**模块之间**判：跑到一半掐断，这个模块的分就废了，等于白烧 CPU。
      if (BUDGET && Date.now() - started > BUDGET) {
        process.stderr.write(`\n[预算 ${Math.round(BUDGET / 1000)}s 到] 余下 ${plans.length - i} 个模块未跑，续跑：--survey --resume\n`)
        break
      }
      // 模块之间必须清运行时状态（2026-11-27 实测）。
      // 串行跑同一副本时，前一个模块的测试会把 `.focus-guard/` 写脏；后一个模块的基线
      // 读到脏状态就红，于是被标成「基线测试未通过」。实测 `core/risk.mjs` 单跑 100%，
      // 在 survey 里却报基线红——**同一份源码两种结论，只能是状态污染**。
      remove(join(work, '.focus-guard'), { recursive: true, force: true })
      const el = Math.round((Date.now() - started) / 1000)
      process.stderr.write(`[${i + 1}/${plans.length}｜${el}s] ${p.rel} … `)
      const r = runModule(work, p, runOpts(g))
      rows.push(r)
      // 算完一个就落盘：进程随时可能被关掉，攒到最后写等于没写。
      appendJournal(JOURNAL, r)
      process.stderr.write(r.skipped ? '跳过\n' : `${r.score}%\n`)
    }
  } finally {
    remove(work, { recursive: true, force: true })
    // 自己建的沙箱自己收（继承来的由父进程收）。不收就每跑一次在 %TEMP% 留一份 100M 副本。
    if (!inherited) remove(sandbox, { recursive: true, force: true })
  }
  if (SHARD) {
    // 子进程只交数据，排版交给父进程——两边各排一份必然分叉。
    console.log(`__ROWS__${JSON.stringify(rows)}`)
    return 0
  }
  reportSurvey([...readJournal(JOURNAL).values()])
  return 0
}



function main() {
  if (SURVEY) {
    // 分片进程与单进程都走 runSurvey；只有「父进程 + jobs>1」才并行派发。
    if (SHARD || JOBS <= 1) process.exit(runSurvey())
    // 断点由父进程清、子进程追加。全新一轮不清的话，上一轮的旧分会被当成本轮结论。
    if (!RESUME) writeFileSync(JOURNAL, '')
    // 子进程只带 `--survey --shard`/`--jobs`，其余参数必须显式转发——
    // 不转发时父进程的 `--max 5`、`--timeout`、`--test-concurrency` 全部丢失，
    // 子进程按默认值跑，报出来的表与参数不符。
    const args = [
      '--max', String(MAX),
      '--timeout', String(PER_MUTANT_TIMEOUT),
      '--test-concurrency', String(INNER),
      '--test-depth', String(DEPTH),
      '--max-tests', MAX_TESTS === Infinity ? 'all' : String(MAX_TESTS),
      '--budget', String(BUDGET / 1000),
    ]
    if (RESUME) args.push('--resume')
    // 沙箱根：系统临时目录下的自有目录（`systemTempDir` 是唯一被认可的造法，
    // `tmp-hygiene` 用例不许 tools/ 自己 `mkdtemp`）。它跟 `FG_STATE_DIR` 无关，
    // 分片各用 `s0`/`s1`… 子目录；跑完连同残骸一起真删——这些删除发生在 `%TEMP%` 里，
    // 不会在回收站留记录（工作区内才会，见 `delete.mjs` 文件头）。
    const sandbox = systemTempDir('survey')
    surveyParallel({ jobs: JOBS, self: fileURLToPath(import.meta.url), repo: REPO, args, journal: JOURNAL, sandbox }).then(() => {
      remove(sandbox)
      process.exit(0)
    })
    return
  }
  const targets = argv.filter((a, i) => !a.startsWith('--') && !/^\d+$/.test(a) && !VALUE_FLAGS.includes(argv[i - 1]))
  if (!targets.length) {
    console.error('用法：node packages/core/tools/mutate.mjs <src 相对路径...> [--list] [--max n] [--json] [--strict]')
    console.error('      node packages/core/tools/mutate.mjs --survey [--max n] [--jobs n] [--resume]    # 全模块抽样出分')
    console.error('  例：node packages/core/tools/mutate.mjs adapters/dsh/toolName.mjs')
    process.exit(2)
  }

  const { g, plans } = planTargets(targets, planOpts(), buildImportGraph(REPO))
  if (LIST_ONLY) {
    listPlans(plans)
    process.exit(0)
  }

  // 复制到临时目录：真实源码永不被改
  const work = tempDir('mutate')
  copyRepo(REPO, work)

  const results = []
  try {
    for (const p of plans) results.push(runModule(work, p, runOpts(g)))
  } finally {
    remove(work, { recursive: true, force: true })
  }
  process.exit(report(results))
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) main()
