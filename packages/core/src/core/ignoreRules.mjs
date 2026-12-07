// @layer 外围 · 母版
/**
 * 运行时数据的忽略规则（2026-12-04；2026-12-05 收成一处）
 *
 * 为什么单独一个文件：`scratch.mjs` 贴着 400 行阈值，而这段跟「清扫」不是一件事——
 * 它管的是「写进用户仓库的东西得先被忽略」，读哪些文件、写失败怎么办，自成一套判据。
 *
 * 起因：状态根 2026-12-04 起跟工作区走（`<项目>/.focus-guard`），里面装的是
 * `fused` / `probation` / `rejectedCmds` 与带命令原文的审计行；`.ai/` 里是卷宗与
 * 侦查取证记录。没有忽略规则，一次 `git add .` 就全进仓库——可能是公开仓库。
 *
 * 2026-12-05 收拢：此前有**两套**写法——`session-start` 往 `.git/info/exclude` 写两条，
 * 这里往用户 `.gitignore` 写一条。同一件事两个落点、两个覆盖面，装出来的行为取决于
 * 哪条先跑到。现在只留这一处：写 `.git/info/exclude`（只影响本机、不进版本控制），
 * 两个目录一起挡，worktree 与子目录布局都能问到正确的文件。
 *
 * 想公开卷宗的人仍可 `git add -f .ai/CASE_FILE.md`——忽略只挡默认行为，不夺走选择。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/** 两个运行时目录：前者是状态与审计，后者是卷宗与取证。 */
const NEED = ['.focus-guard/', '.ai/']

/**
 * 问到 `info/exclude` 的真实位置。
 *
 * 为什么不拼 `.git/info/exclude`：`.git` 可能是文件（worktree / submodule 指针），
 * 那时的 GIT_DIR 不在项目根下。`git rev-parse --git-path` 是唯一说得准的答法。
 * 不是 git 仓库、没装 git、只读 → 返回 null，调用方跳过（那不在任何仓库里）。
 */
function excludePath(projDir) {
  try {
    const rel = execFileSync('git', ['-C', projDir, 'rev-parse', '--git-path', 'info/exclude'], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    if (!rel) return null
    return rel.startsWith('/') || /^[A-Za-z]:/.test(rel) ? rel : `${projDir}/${rel}`.replace(/\/+/g, '/')
  } catch {
    return null
  }
}

/**
 * 确保 `projDir` 的运行时目录已被 git 忽略。
 *
 * 幂等：已在的不重复写。失败不阻断（`onFail` 上报，会话照常继续）——
 * 忽略规则挡不住，是仓库卫生问题，不该升级成插件故障。
 *
 * @param {string} projDir 项目根（不是 `.focus-guard` 本身）
 * @param {(msg: string) => void} onFail 写不进去时的上报口
 * @returns {boolean} 是否已设防（非 git 仓库记 false，但不算错）
 */
export function ensureRuntimeIgnored(projDir, onFail = () => {}) {
  const file = excludePath(projDir)
  if (!file) return false
  let cur = ''
  try {
    cur = existsSync(file) ? readFileSync(file, 'utf8') : ''
  } catch (e) {
    onFail(`读不到 ${file}（${e.code || 'UNKNOWN'}）——请手动把 ${NEED.join(' ')} 加进 .git/info/exclude`)
    return false
  }
  const have = new Set(cur.split(/\r?\n/).map((s) => s.trim()))
  const missing = NEED.filter((line) => !have.has(line))
  if (!missing.length) return true
  try {
    mkdirSync(dirname(file), { recursive: true })
    const lead = cur === '' || cur.endsWith('\n') ? '' : '\n'
    writeFileSync(file, `${cur}${lead}# focus-guard：运行时状态与卷宗，含命令原文，勿提交\n${missing.join('\n')}\n`)
    return true
  } catch (e) {
    onFail(`.git/info/exclude 写不进去（${e.code || 'UNKNOWN'}）：${file}——请手动加 ${missing.join(' ')}`)
    return false
  }
}
