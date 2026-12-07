// @layer 外围 · 母版
// 临时状态目录（2026-11-01，缺陷 P0-1；2026-12-04 统一落点）
//
// 病根：状态文件原先平铺在 `tmpdir()` 根下。730 个测试每个写一份且不删，实测 11,856 个条目
// 堆在 %TEMP% 根目录——资源管理器打开即卡死，而 `cleanStaleTemp` 每次会话启动还要对它们
// 逐个 `statSync`（≈1.2 万次，纯浪费且随文件数线性增长）。
//
// 修法（当时）：独立子目录。%TEMP% 根只多 1 个条目，FG 只扫自己的目录。
// `FG_STATE_DIR` 供测试重定向到一次性目录——与 `FG_AUDIT_FILE`（audit.mjs）、
// `FG_CASE_FILE`（state.mjs::casePath）同一口径，此前唯独状态文件没有覆盖口。
//
// 独立成文件而不是塞进 constants.mjs：那边自我声明「纯数据：无逻辑、无外部依赖」，
// 加函数会破坏该契约；放 state.mjs 又会让 audit.mjs 反向依赖它，形成循环导入。
//
// 2026-11-01（P0-1 补②）：目录权限显式 0o700（建目录处见 state.mjs::saveState 与 audit.mjs）。
// 原 mkdirSync 用默认 mode（POSIX 上 0o755），而状态文件里装的是 `fused` / `probation` /
// `rejectedCmds`——**熔断决定的输入**。落在共享 /tmp 时可被同机其他用户读取（CWE-377）。
// Windows 忽略 mode，无害。
//
// 2026-12-04：**只有一个落点**——`<项目>/.focus-guard`，%TEMP% 不再有任何写入。
//
// 上一版按「有没有读者」拆成两处：状态进项目，`tempDir`/`tempFile` 的产物留在
// `%TEMP%/focus-guard/tmp`。拆完发现问题没解决只是挪了位置——那份产物在项目外，
// 排查时既要看项目又要看 %TEMP%，而 TTL 也只管得住自己那一半；用户看到的就是
// 「%TEMP% 里还是有一堆 fg 开头的」。判据改成按**生命周期**归拢，不按读者：
//
//   `stateDir()`   熔断/预算状态、审计日志、临时资源账本 → `<项目>/.focus-guard`
//   `scratchDir()` `tempDir`/`tempFile` 的产物           → `<项目>/.focus-guard/tmp`
//
// 两者同源（`scratchDir()` 就是 `stateDir()/tmp`），所以：
//   · 项目外零写入，`%TEMP%` 不再长任何东西（旧遗留由 `scratch` 区一次性清掉）；
//   · 进程退出时 `dispose()` 自删，被 kill 的由 tmp 区 TTL(7d) + 上限收——两套机制
//     作用在同一棵树上，不再各管一半；
//   · `.focus-guard/` 已被 `ignoreRules.mjs` 保证不进版本库，产物留在里面不会污染仓库。
//
// 拿不到工作区（无会话、无 env）时退 `process.cwd()`：hook 总是在某个工作目录里跑，
// 那就是它此刻的项目根。宁可落一个可能不对的项目里，也不往 %TEMP% 撒——那里的东西
// 没人负责，正是这一轮要根除的形态。
import { join } from 'node:path'
import { resolveDataDir } from './audit-writer.mjs'

/** 状态根：跟工作区走；拿不到工作区落当前目录。**永不进 %TEMP%**。 */
export function stateDir() {
  if (process.env.FG_STATE_DIR) return process.env.FG_STATE_DIR
  return resolveDataDir() || join(process.cwd(), '.focus-guard')
}

/**
 * 临时产物根：与状态同处 `<stateDir>/tmp`。
 *
 * 不再单独指定位置——两处落点意味着清理端要对同一批路径分别做「保留」和「删除」，
 * 判据只能对一半。同源之后，`dispose()` 删掉的目录与 TTL 扫的目录是同一个。
 */
export function scratchDir() {
  return join(stateDir(), 'tmp')
}
