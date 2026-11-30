/**
 * 行内代码里的仓库相对路径必须能解析（3.3 A）。
 *
 * 为什么单列一条：`checkRelativeLinks` 只查 `[文字](路径)`，而本仓大量引用写成**行内代码**
 * `` `tools/lint.mjs` ``——这部分从来没被校验过。于是出现「CHANGELOG 指向
 * `docs/HOOK-ORDERING.md`、文件实际在 `packages/core/docs/`」这种悬空，读者按字面找不到。
 *
 * **基准不唯一是现状**（2026-10-30 实测 223 条）：142 条相对 `packages/core/`、
 * 74 条相对仓库根。所以两个根都试，能解析就算过；两边都不成立才算死引用。
 * 这条规则同时也是"两个 docs 根该不该合并"的尺子——等哪天真单根化了，把它收紧成单根即可。
 *
 * ## 为什么问 git 而不只问磁盘（2026-11-30）
 *
 * `existsSync` 答的是「我这台机器上有没有」，判据要答的是「**别人的检出**里有没有」。
 * 本仓有一整批本机私有文件（`docs/vault-notes/`、`HANDOFF.md`、`.focus-guard/`），
 * 引用它们时本地永远绿、CI 恒红——3.5.4 的发布闸第一次红就是这个形态。
 * 所以两个根都存在之后，再拿入库清单核一遍；非 git 环境（副本、打包树）拿不到清单，退回旧口径。
 *
 * 拆出本文的原因只是行数：`docs-core.mjs` 贴着 400 行阈值，越过阈值按本仓规矩是拆，不是抬。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { listMarkdownFiles, trackedPaths } from './docs-files.mjs'

export function checkCodePathRefs(root, files = listMarkdownFiles(root)) {
  const REF = /`([A-Za-z0-9_./-]+\.(?:md|mjs|json))`/g
  const REPO_REL = /^(?:docs|packages|tools|src)\//
  const findings = []
  const tracked = trackedPaths(root)
  for (const file of files) {
    const rel = relative(root, file).replace(/\\/g, '/')
    readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
      // 表格行里的路径是**数据**不是指针：RULES.md 有一张「蓝图路径 → 实际部署」映射表，
      // 左列写的是设想中的文件（`src/guard.mjs`），从来不存在也不该存在。
      // 只校验正文里的引用（含列表项），才是"读者会照着去找"的那类。
      if (/^\s*\|/.test(line)) return
      for (const m of line.matchAll(REF)) {
        const p = m[1]
        if (!REPO_REL.test(p)) continue
        const inTree = existsSync(join(root, p)) || existsSync(join(root, 'packages/core', p))
        if (!inTree) {
          findings.push({ rule: 'dead-code-path', file: rel, line: i + 1, detail: p })
          continue
        }
        if (tracked && !tracked.has(p) && !tracked.has(`packages/core/${p}`)) {
          findings.push({ rule: 'dead-code-path', file: rel, line: i + 1, detail: `${p}（本机有、未入库）` })
        }
      }
    })
  }
  return findings
}
