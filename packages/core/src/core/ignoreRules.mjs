/**
 * 运行时数据的忽略规则（2026-12-04）
 *
 * 为什么单独一个文件：`scratch.mjs` 贴着 400 行阈值，而这段跟「清扫」不是一件事——
 * 它管的是「写进用户仓库的东西得先被忽略」，读哪些文件、写失败怎么办，自成一套判据。
 *
 * 起因：状态根 2026-12-04 起跟工作区走（`<项目>/.focus-guard`），里面装的是
 * `fused` / `probation` / `rejectedCmds` 与带命令原文的审计行。没有忽略规则，
 * 一次 `git add .` 就把拦截记录和一串命令提交进仓库——这是"装完往用户项目写
 * `.focus-guard/` 却不写忽略规则"那条未修问题的正面堵口。
 */
import { readFileSync, appendFileSync } from 'node:fs'
import { join, basename, dirname } from 'node:path'

const IGNORE_MARK = '.focus-guard/'

/**
 * 已经在某处被忽略了吗？`.gitignore` 与 `.git/info/exclude` 都算。
 *
 * 两个都查的理由：本仓自己把私有路径放在 `.git/info/exclude`（不入库）。只看
 * `.gitignore` 就会再往那里写一条，等于把"这里有个私有目录"公开出去——而这一类
 * 信息按本仓规矩只留在 exclude 里。
 */
function ignoredSomewhere(root, mark) {
  for (const f of [join(root, '.gitignore'), join(root, '.git', 'info', 'exclude')]) {
    let text = ''
    try {
      text = readFileSync(f, 'utf8')
    } catch {
      continue
    }
    const hit = text.split('\n').some((l) => {
      const t = l.trim()
      return t === mark || t === '.focus-guard'
    })
    if (hit) return true
  }
  return false
}

/**
 * 确保 `dir`（形如 `<项目>/.focus-guard`）已被 git 忽略。
 *
 * 落点不是项目内（`%TEMP%` 回退）时什么都不做：那不在任何人仓库里。
 *
 * @param {string} dir 状态目录
 * @param {(msg: string) => void} onFail 写不进去时的上报口——**不阻断存储**，
 *   但静默就等于仓库污染，得让人知道。
 */
export function ensureDataIgnored(dir, onFail = () => {}) {
  if (basename(dir) !== '.focus-guard') return
  const root = dirname(dir)
  if (ignoredSomewhere(root, IGNORE_MARK)) return
  const file = join(root, '.gitignore')
  try {
    appendFileSync(file, `\n# focus-guard 运行时状态（拦截决定、命令原文），不入库\n${IGNORE_MARK}\n`)
  } catch (e) {
    onFail(`项目 .gitignore 写不进去（${e.code || 'UNKNOWN'}）：${file}——请手动加一行 ${IGNORE_MARK}`)
  }
}
