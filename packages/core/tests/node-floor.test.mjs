/**
 * 不许用比 engines 下限更新的 API（2026-12-07 立）
 *
 * ## 为什么会有这条
 *
 * `packages/<pkg>/package.json` 写的是 `engines.node >= 18.17`，CI 也真跑 18.20。
 * 而 2026-12-05 写 `tempName.mjs` 时用了 `import.meta.dirname`——那是 **Node 20.11** 才有的。
 * 本机是 22，`npm run check` 全绿；CI 的 18.20 一进来就 `join(undefined, '..')`，
 * 崩在模块加载期，连一条用例都没跑到。三次推送连续红，原因都是这一行。
 *
 * ## 为什么判据是静态的
 *
 * 本机没有 18，装一个也不解决「以后又用了别的新 API」。静态扫能覆盖整棵树，
 * 而运行期测试只能覆盖被 import 到的那条链——这次 `temp.mjs` 恰好被 acceptance 链到，
 * 下次未必。
 *
 * ## 加新规则的门槛
 *
 * 只在**真的炸过一次**之后加，并写清版本与替代写法。不预先收集「所有 20+ API」——
 * 那份清单永远不全，维护它比它挡住的坑还贵。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const TREES = ['packages/core/src', 'packages/core/hooks', 'packages/core/tools', 'packages/core/tests', 'packages/extended']

/** 高于 engines 下限（18.17）的 API。每条都必须写「哪一版才有」和「该用什么」。 */
const TOO_NEW = [
  {
    re: /import\.meta\.(?:dirname|filename)\b/,
    since: '20.11',
    use: 'dirname(fileURLToPath(import.meta.url))',
  },
]

function walk(dir, out = []) {
  let entries = []
  try {
    entries = readdirSync(dir)
  } catch {
    return out
  }
  for (const e of entries) {
    if (e === 'node_modules' || e === 'fixtures') continue
    const p = join(dir, e)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (e.endsWith('.mjs') || e.endsWith('.js') || e.endsWith('.cjs')) out.push(p)
  }
  return out
}

test('不许用高于 Node 18.17 的 API：本机绿不代表 CI 绿', () => {
  const hits = []
  for (const tree of TREES) {
    for (const abs of walk(join(ROOT, tree))) {
      const rel = relative(ROOT, abs).replace(/\\/g, '/')
      const lines = readFileSync(abs, 'utf8').split('\n')
      lines.forEach((line, i) => {
        const t = line.trim()
        // 注释里提到 API 名是必要的说明（本文件自己就在提），不算违规
        if (t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) return
        for (const r of TOO_NEW) {
          if (r.re.test(line)) hits.push(`${rel}:${i + 1} 用了 ${line.match(r.re)[0]}（Node ${r.since}+）→ 改用 ${r.use}`)
        }
      })
    }
  }
  assert.deepEqual(hits, [], `engines 下限是 18.17，这些写法 CI 上会崩：\n  ${hits.join('\n  ')}`)
})
