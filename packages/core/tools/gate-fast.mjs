#!/usr/bin/env node
/**
 * 静态闸串行执行（tools/gate-fast.mjs，2026-12-04）
 *
 * 与 `npm run a && npm run b && …` 是同一条链，只是不再套 npm 外壳。
 * 实测：十六步里 npm 的进程启动与脚本解析约占 0.6 秒/步，合计十秒——比闸门本身还贵。
 *
 * 参数不在这里重抄：每一步的 `scripts` 定义仍是唯一真源，本文件只按它取命令行。
 * 形如 `node <文件> <参数…>` 的脚本直接 spawn；带 shell 拼接、管道、`&&` 的（如
 * `npm run x && npm run y`）原样交回 `npm run`，不为省这一下把语义改掉。
 *
 * 与 `gate:fast` 的失败语义一致：任一步非零即停，退出码透传。
 */
import { spawnSync } from 'node:child_process'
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

const { scripts = {} } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

/** `node x.mjs --a b` → `[x.mjs, --a, b]`；其余形态（含 `&&`、变量、管道）返回 null。 */
function directArgs(cmd) {
  const m = /^node\s+(\S+)((?:\s+[^\s|&;<>]+)*)$/.exec(cmd ?? '')
  if (!m) return null
  return [m[1], ...m[2].split(/\s+/).filter(Boolean)]
}

for (const step of STEPS) {
  const cmd = scripts[step]
  if (!cmd) {
    console.error(`[gate-fast] package.json 里没有 ${step}`)
    process.exit(1)
  }
  const args = directArgs(cmd)
  const r = args
    ? spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' })
    : spawnSync('npm', ['run', '--silent', step], { cwd: ROOT, shell: true, stdio: 'inherit' })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
