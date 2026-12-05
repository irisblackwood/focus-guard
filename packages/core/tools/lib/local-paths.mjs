/**
 * 本机路径的唯一解析点（2026-12-05）。
 *
 * 病根：9 个工具各写一份 `process.env.FG_SESSIONS_DIR || 'E:/DSH/.dsh/sessions'`——
 * 那是**开发机的路径**，跟着代码上了 GitHub，其中 3 个还随 npm 分发
 *（`log-audit` / `schema-fingerprint` / `selftest`，前两个连兜底都是硬编码）。
 * 别人的机器上没有 E 盘：工具会静默扫一个不存在的目录，报「0 条」。
 * **空集全绿是最难发现的一种假绿**——`docs-scope` 那次已经栽过一次（`ROOT` 退错一级，
 * 扫描面变空，闸门照样报绿），这里不重犯。
 *
 * 口径（先显式、再环境、最后按仓位置推，都落空就明说，不猜盘符）：
 *   `FG_SESSIONS_DIR` > `DSH_HOME`（指向 `.dsh` 本身或它的父目录都认）> 仓同级的 `.dsh/sessions`
 *
 * 为什么保留「仓同级」这一级：开发机上 DSH 就装在仓库旁边（`<repo>/../.dsh`），
 * 而这是**相对**推导，不是写死盘符。且只认真实存在的目录——不存在就返回空串，
 * 由调用方决定是「跳过」还是「报错退出」，两种语义不能由 lib 替它选。
 */
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)) // <root>/packages/core/tools/lib

/** 仓库根：从本文件上溯 4 级（lib → tools → core → packages → root）。 */
export const REPO_ROOT = resolve(HERE, '..', '..', '..', '..')

/** `DSH_HOME` 去掉尾部分隔符；未设置返回空串（不编默认值）。 */
export function dshHome() {
  const raw = process.env.DSH_HOME
  return raw ? raw.replace(/[\\/]+$/, '') : ''
}

/**
 * DSH 会话目录；解析不出来返回空串。
 * @returns {string}
 */
export function sessionsDir() {
  if (process.env.FG_SESSIONS_DIR) return process.env.FG_SESSIONS_DIR
  const home = dshHome()
  if (home) return home.endsWith('.dsh') ? join(home, 'sessions') : join(home, '.dsh', 'sessions')
  const sibling = resolve(REPO_ROOT, '..', '.dsh', 'sessions')
  return existsSync(sibling) ? sibling : ''
}

/**
 * CLI 用：取不到就**明说并退出**。
 *
 * 这些工具都是「扫会话 → 出报告」的形态，扫不到目录时如果照常输出，
 * 得到的是一份「0 条问题」的漂亮报告——比报错更糟。
 */
export function sessionsDirOrExit() {
  const dir = sessionsDir()
  if (dir) return dir
  console.error('[local-paths] 找不到 DSH 会话目录：设 FG_SESSIONS_DIR 或 DSH_HOME 后重试。')
  console.error('[local-paths] 本工具不猜盘符——猜错的代价是静默扫空目录、报「0 条」。')
  process.exit(1)
}
