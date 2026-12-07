/**
 * 变异执行：跑测试、跑一个模块（tools/lib/mutate-run.mjs，2026-12-07）。
 *
 * 为什么从 `tools/mutate.mjs` 搬出来：那个文件被自己的棘轮判成 `file-length`（超 400 行）。
 * 搬的是「怎么跑一个模块」，留下的 `mutate.mjs` 只有「读参数、排计划、排版输出」——
 * 判据（基线红不能变异、超时按杀死算、事后复验）全在这里，改动集中在这一处。
 *
 * 所有外部量（超时、内层并行、预算到期时刻、仓根）都由调用方传入，本文件不读 `argv`：
 * 这样「同输入同分」的可复现性只依赖传进来的那五个数，不依赖进程里还留着什么全局状态。
 */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { applyMutant } from './mutation-ops.mjs'

/**
 * 跑一次测试文件集合。
 *
 * 两个环境细节不能省：① 清空三个「工作区根」变量，否则审计写脏真实 `AUDIT.log`；
 * ② 删掉 `NODE_TEST_CONTEXT`——它在 `node --test` 里是 `child-v8`，子进程继承后
 * `node --test` 会**恒 exit 0**，于是所有变异体都被判「存活」，得分是假的。
 */
export function runTests(cwd, testFiles, { perMutant, deadline, inner }) {
  const env = {
    ...process.env,
    ZCODE_PROJECT_DIR: '',
    CLAUDE_PROJECT_DIR: '',
    FG_PROJECT_DIR: '',
    FG_SHELL: '',
    // 临时落点显式指回**副本自己**的 `.focus-guard`：父分片把 `FG_STATE_DIR` 指到了系统
    // 临时目录，子进程若沿用，78 个模块的状态会挤在一处互相污染。
    FG_STATE_DIR: join(cwd, '.focus-guard'),
    // 垫片保持原样加载，只把抽样沙箱排除出回收通道：关掉整层会让 20 个模块的用例变红
    // （它们断言的正是垫片行为），而清单只让**沙箱里**的删除不进回收站。
    CODEBUDDY_SAFE_DELETE_EXCLUDED_PATHS: JSON.stringify([dirname(cwd)]),
    // 不要设 `FG_AUDIT_FILE`：有些用例断言的就是默认审计路径，改名等于让它们断言空文件。
  }
  delete env.NODE_TEST_CONTEXT

  // 单次超时夹到「剩余预算」内：只按固定超时算，预算就只在模块之间生效，
  // 一个卡在超时上的模块足以让「5 分钟」变成「不知道多久」。
  const budgetLeft = deadline ? deadline - Date.now() : Infinity
  const ms = Math.max(5000, Math.min(perMutant, budgetLeft))
  const r = spawnSync('node', ['--test', `--test-concurrency=${inner}`, ...testFiles], {
    cwd,
    encoding: 'utf8',
    timeout: ms,
    maxBuffer: 64 * 1024 * 1024,
    env,
  })
  return { ok: r.status === 0, timedOut: r.error?.code === 'ETIMEDOUT', out: `${r.stdout || ''}${r.stderr || ''}` }
}

/**
 * 跑一个模块：基线校验 → 逐个变异 → 事后复验。
 *
 * @param {string} work 仓库副本根
 * @param {{abs:string,name:string,rel:string,src:string,all:any[],mutants:any[],tests:string[],testsAll:number}} p
 * @param {{srcDir:string,repoRoot:string,perMutant:number,inner:number,deadline:number,budgetSkip:string}} o
 */
export function runModule(work, p, o) {
  const t = { perMutant: o.perMutant, deadline: o.deadline, inner: o.inner }
  const targetInCopy = join(work, 'packages/core/src', p.abs.slice(o.srcDir.length + 1))
  const testsInCopy = p.tests.map((x) => join(work, x.slice(o.repoRoot.length + 1)))
  const base = { name: p.name, rel: p.rel, total: p.mutants.length, generated: p.all.length, tests: p.tests.length, testsAll: p.testsAll }

  if (!p.mutants.length) return { ...base, skipped: '该模块没有可变异算子（纯常量表或纯声明）' }
  if (!p.tests.length) {
    return { ...base, skipped: '没有任何测试文件触达该模块，变异体全存活，测了也没意义' }
  }
  // 预算已到期：连基线都不跑。返回「没跑完」而不是 0 分——0 分是结论，这个不是。
  if (o.deadline && Date.now() > o.deadline) return { ...base, skipped: o.budgetSkip }

  // 基线：不变异先跑一次。**基线本身是红的就不能变异**——否则「杀死」是假的。
  // 重试一次只用来判定基线是否可信，不用来「重试到绿」：两次里只要有一次红就判不可信。
  const b1 = runTests(work, testsInCopy, t)
  const b2 = b1.ok ? b1 : runTests(work, testsInCopy, t)
  if (!b1.ok || !b2.ok) {
    const flaky = b1.ok !== b2.ok
    // 超时与「测试真的红了」必须分开报：并行负载下超时被报成「基线未通过」会把人指去查断言，
    // 而实际要调的是 `--timeout`。**报错指错方向，比不报还费时间。**
    const why = b1.timedOut || b2.timedOut
      ? '基线超时（单次测试跑不完，多半是并行负载下超时，调大 --timeout）'
      : flaky
        ? '基线不稳定（一次红一次绿）'
        : '基线测试未通过'
    return {
      ...base,
      skipped: `${why}，拒绝变异。偶发失败会被算成"杀死"，变异得分不可信：${b2.out.slice(-300)}`,
    }
  }

  let killed = 0
  let timedOut = 0
  const survivors = []
  for (const m of p.mutants) {
    // 每个变异体之前判一次预算：到点就停手，把「跑到第几个」写清楚。
    // 这样下一轮 `--resume` 会整块重跑，而不是把一个半截的分数当成结论。
    if (o.deadline && Date.now() > o.deadline) {
      return { ...base, skipped: `${o.budgetSkip}（只跑了 ${killed + survivors.length}/${p.mutants.length} 个变异体）` }
    }
    writeFileSync(targetInCopy, applyMutant(p.src, m))
    const r = runTests(work, testsInCopy, t)
    writeFileSync(targetInCopy, p.src) // 立刻还原，下一个变异体基于原码
    if (r.timedOut) {
      timedOut += 1
      killed += 1 // 超时按杀死算（测试没能通过）
    } else if (r.ok) {
      survivors.push({ line: m.line, op: m.op, token: m.token, replacement: m.replacement })
    } else {
      killed += 1
    }
  }
  const out = { ...base, killed, timedOut, survivors, score: Math.round((killed / p.mutants.length) * 1000) / 10 }

  // 事后校验：循环跑完、源码已还原，再跑一次基线。实测见过「杀死数虚高」——循环中某次测试
  // 因残留状态偶发失败被算成「这个变异体被杀了」，而基线只在循环前检查，抓不住循环中的污染。
  writeFileSync(targetInCopy, p.src)
  if (!(o.deadline && Date.now() > o.deadline) && !runTests(work, testsInCopy, t).ok) {
    out.unreliable = '变异循环结束后基线变红（测试有状态泄漏或偶发失败），杀死数可能虚高，本次结果不可信'
  }
  return out
}
