#!/usr/bin/env node
/**
 * 生成物刷新入口（2026-12-01）——钩子只调它，不再自己排顺序。
 *
 * 为什么不把两步写在钩子里：`.githooks/pre-commit` 是 sh，判据写成 sh 就只能靠人读；
 * 这里的「跑到不动为止」有单测（`tests/refresh-loop.test.mjs`），而顺序有没有写对
 * 不该靠读脚本确认——这个 bug 正是「顺序写对了读起来也没错，只是顺序本身是错的」。
 *
 * 依赖序（只是建议，保证靠定点循环）：
 *   `modules:sync` → `docs/MODULES.md` 的状态头日期 → `docs:status` → `docs/STATUS.md`
 *
 * 退出码：0 收敛；1 跑满上限仍在变（有环或生成器带秒级时间戳），钩子据此提示。
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { refreshToFixedPoint } from './lib/refresh-loop.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')

const STEPS = ['modules:sync', 'docs:status']
const OUTPUTS = ['docs/MODULES.md', 'docs/STATUS.md']

const snapshot = () =>
  OUTPUTS.map((rel) => {
    const abs = join(ROOT, rel)
    return existsSync(abs) ? readFileSync(abs, 'utf8') : ''
  }).join('\u0000')

const run = (step) => {
  const r = spawnSync('npm', ['run', '--silent', step], { cwd: ROOT, shell: true, encoding: 'utf8' })
  if (r.status !== 0) {
    process.stderr.write(`[gate-refresh] ${step} 未跑通（退出 ${r.status}）：${String(r.stderr || '').trim().slice(0, 200)}\n`)
  }
}

const { passes, converged } = refreshToFixedPoint({ steps: STEPS, run, snapshot })

if (converged) {
  process.stdout.write(`[gate-refresh] 生成物已收敛（${passes} 趟）\n`)
  process.exit(0)
}
process.stderr.write(`[gate-refresh] ${passes} 趟仍在变：生成物之间有环，或某个生成器每次都写新时间戳\n`)
process.exit(1)
