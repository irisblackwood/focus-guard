#!/usr/bin/env node
/**
 * 挂上仓库自带的 git 钩子（2026-12-05，`npm install` 的 `prepare` 调起）
 *
 * 病根：`.githooks/` 里躺着 pre-commit（静态闸）与 pre-push（全量），
 * 但 git 默认只认 `.git/hooks`，要人手动 `git config core.hooksPath .githooks` 才生效。
 * 仓根没有任何脚本去装它——于是**换一台机器 clone 下来，十二道闸一次也不会跑**，
 * 而 `INSTALL.md` 还写着「pre-commit 跑的就是它」。
 *
 * 实测来源：2026-12-05 在一份干净检出上逐条核对，`.githooks/` 存在、`core.hooksPath` 为空、
 * `npm install` 之后依旧为空。所有质量闸都住在这道门后面，门没装，等于全都没有。
 *
 * 纪律三条：
 *   ① 装不上不阻断安装——`npm install` 失败比没有钩子更糟；
 *   ② 不覆盖用户自己配的 hooksPath（可能是 husky 或别的），只在自己这一档为空或已是 `.githooks` 时动手；
 *   ③ 非 git 检出（tarball、CI 解包目录）静默跳过，不打红字。
 */
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { REPO_ROOT } from './lib/local-paths.mjs'

const HOOKS = '.githooks'

const git = (args) => spawnSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' })

function main() {
  // `.git` 也可能是文件（worktree / submodule），existsSync 两种情况都为真。
  if (!existsSync(join(REPO_ROOT, '.git'))) {
    console.log('[install-hooks] 不是 git 检出，跳过')
    return
  }
  if (!existsSync(join(REPO_ROOT, HOOKS))) {
    console.log(`[install-hooks] 没有 ${HOOKS}/，跳过`)
    return
  }
  const probe = git(['config', '--get', 'core.hooksPath'])
  const current = probe.status === 0 ? probe.stdout.trim() : ''
  if (current === HOOKS) {
    console.log(`[install-hooks] 已挂 ${HOOKS}`)
    return
  }
  // 别人配的（husky 等）不动：抢走它会让人家的钩子静默失效，比不装更坏。
  if (current) {
    console.log(`[install-hooks] core.hooksPath 已指向 ${current}，不覆盖`)
    return
  }
  const set = git(['config', 'core.hooksPath', HOOKS])
  if (set.status !== 0) {
    console.warn(`[install-hooks] 设置失败（不阻断安装）：${(set.stderr || '').trim()}`)
    return
  }
  console.log(`[install-hooks] 已挂 ${HOOKS}：pre-commit 跑静态闸，pre-push 跑全量`)
}

main()
