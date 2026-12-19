/**
 * 打包面判据（2026-12-08）
 *
 * 为什么单独成件：判据要能测。`install-check.mjs` 是 CLI，顶层无条件跑五项检查，
 * import 它等于跑一遍；把纯逻辑抽出来，测试才能喂构造清单、不碰真实打包。
 *
 * ## 为什么需要这条
 *
 * `files` 字段是**逐条列的**。漏一条不会让任何测试变红——源码树里文件都在，
 * `npm run check` 全绿，但用户装到的包里没有它。本仓 2026-12-08 真撞上一次：
 * `tools/lib/changelog-head.mjs` 新增后不在 `files` 里。那次无碍，因为唯一引用它的
 * `version.mjs` 也不在包内；但同样的漏配若落在**运行时模块**上，用户 `require`
 * 的那一刻就是 MODULE_NOT_FOUND，而我们本地什么都测不出来。
 *
 * ## 为什么用 npm 的清单，不自己按 `files` 推算
 *
 * npm 的打包规则有细节（`.npmignore` 优先级、默认排除、`files` 的目录展开、`bin`/`main`
 * 的隐式包含）。自己算等于第二份实现，迟早与 npm 不一致——而不一致的方向恰好是「我们算
 * 有、npm 没打」，那正是要防的那种假绿。
 */

import { readFileSync } from 'node:fs'
import { join, posix } from 'node:path'

/**
 * 从 `npm pack --dry-run --json` 的 stdout 里取文件清单（相对包根，正斜杠）。
 *
 * @param {string} stdout
 * @returns {string[]} 文件路径列表
 * @throws 输出不是预期的 JSON 形状时抛错——**不静默返回空数组**：空清单会让闭包检查
 *         全部通过（每个 import 都找不到、于是……不对，是全找不到却没人报），那是假绿。
 */
export function parsePackFiles(stdout) {
  const parsed = JSON.parse(stdout)
  const first = Array.isArray(parsed) ? parsed[0] : parsed
  const files = first && first.files
  if (!Array.isArray(files)) throw new Error('npm pack 输出里没有 files 数组')
  return files.map((f) => String(f && f.path ? f.path : f).replace(/\\/g, '/'))
}

/** `./x` 在包内的可能落点：原样、补扩展名、目录 index（与 Node 解析顺序同序）。 */
function packCandidates(fromRel, spec) {
  const base = posix.normalize(posix.join(posix.dirname(fromRel), spec))
  return [
    base,
    `${base}.mjs`,
    `${base}.js`,
    `${base}.cjs`,
    `${base}.json`,
    `${base}/index.mjs`,
    `${base}/index.js`,
  ]
}

/**
 * 打包面两条判据。
 *
 * @param {string} root 包根（`packages/core`）
 * @param {object} pkg package.json 对象
 * @param {string[]} packFiles `parsePackFiles` 的结果
 * @returns {{rule: string, detail: string}[]}
 */
export function checkPackClosure(root, pkg, packFiles) {
  const out = []
  const set = new Set(packFiles)

  // G：入口不在包里 = 装上了也加载不了，比缺依赖更前置。
  const entries = []
  if (pkg.main) entries.push(['main', pkg.main])
  if (pkg.bin) {
    const bins = typeof pkg.bin === 'string' ? { [pkg.name || 'bin']: pkg.bin } : pkg.bin
    for (const [k, v] of Object.entries(bins)) entries.push([`bin:${k}`, v])
  }
  for (const [label, rel] of entries) {
    const norm = posix.normalize(String(rel).replace(/^\.\//, ''))
    if (!set.has(norm)) {
      out.push({
        rule: 'entry-not-packed',
        detail: `${label} 指向 ${rel}，但打包清单里没有——用户加载/执行时会直接失败`,
      })
    }
  }

  // F：闭包——包内文件的相对 import 必须都能在包内解析。
  for (const rel of packFiles) {
    if (!/\.(mjs|js|cjs)$/.test(rel)) continue
    let src
    try {
      src = readFileSync(join(root, rel), 'utf8')
    } catch {
      continue // 清单里有、磁盘上读不到：交给别的判据，不在这里重复报
    }
    for (const m of src.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g)) {
      if (!packCandidates(rel, m[1]).some((c) => set.has(c))) {
        out.push({
          rule: 'pack-closure',
          detail: `${rel} 引用 ${m[1]}，但包内没有——装上去会 MODULE_NOT_FOUND`,
        })
      }
    }
  }

  return out
}
