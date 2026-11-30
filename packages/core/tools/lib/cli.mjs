/**
 * 闸门入口的共用事实（tools/lib/cli.mjs，2026-11-30）——只读进程与环境，不做判定。
 *
 * 抽出来的理由不是"少写两行"，是**同一个开关在四个入口各有一套实现**：
 * `--where` 在 lint / smells 用 `argv.includes`，modules-audit 又包一层 `has()`，
 * 仓库根则一边写 `resolve(HERE, '../../..')`、另两边写 `fileURLToPath(new URL('../../../', …))`。
 * 四份实现里任意一份漏改，那个入口的开关就静默失效——失效方式是**报点照旧、只是没有原文**，
 * 从输出上看不出来。而 `smells` 自己的窗口比对早就把 lint ↔ smells 的这段样板抓成重复块：
 * 尺子先量到自己身上，先还。
 *
 * 反向约束：这里只做「从进程与环境取事实」，**不读文件、不判对错**。
 * 判据留在各自模块；取事实在这一层。混起来就又多了第五份扫描器。
 */
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const argv = process.argv.slice(2)

/** 位置参数（不含开关）：lint 用它接「只扫这几个目录」。 */
export const positionals = () => argv.filter((a) => !a.startsWith('--'))

export const has = (flag) => argv.includes(flag)

/**
 * 仓库根。`metaUrl` 传调用方自己的 `import.meta.url`——工具都在 `packages/core/tools/`，
 * 往上三级即根。**不给默认值**：不传就无从推断，静默猜错会把扫描面指到别处，
 * 而"扫了别处"的结果是零问题，看起来和全绿一样。
 *
 * `FG_REPO_ROOT` 优先，与 `FG_AUDIT_FILE` 同一思路：**测试必须能把被测对象指到别处**，
 * 否则用例会从"验证工具能检出"退化成"验证仓库当前还没修完"。
 */
export function repoRoot(metaUrl) {
  if (process.env.FG_REPO_ROOT) return resolve(process.env.FG_REPO_ROOT)
  return resolve(fileURLToPath(new URL('../../../', metaUrl)))
}
