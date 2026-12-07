/**
 * CHANGELOG 里**已推送**那一段的版本号（2026-12-07）
 *
 * 为什么单独成件：判据要能测。`version.mjs` 是 CLI，顶层无条件 `main()`，import 它等于跑一遍；
 * 把纯逻辑抽出来，测试才能喂构造文本、不碰真实文件。
 *
 * 为什么不能取「第一个带号的 `##`」：那样**只要开一段攒批记录就被逼升号**——
 * 开了 `## 3.5.6`，版本工具立刻认为真值已是 3.5.6，逼着 `ENGINE_VERSION` 与八份清单一起升；
 * 升完 `smells:gate` 的 `no-ledger-entry` 又要台账有 3.5.6 行，而台账规则②要求「每版至少还 1 条债」。
 * 串起来就是：**写一行文档 → 先还债 → 再发版**。开发期开段被当成发版，边界形同虚设。
 *
 * 同一口径 `docs-lint` 的版本面早在 2026-11-30 就改成比「已发布段」（见 CHANGELOG 3.5.5 段 note），
 * 本工具漏改——同一个口径两个工具改了一个，就是这个缝。
 *
 * 判据只认段首元数据里的「发布状态：未发布」，正文深处提到这四个字不算：
 * 3.5.5 段的正文就写过「攒批段首行写着『未发布』」这句，用全文匹配会把已发布段误判成攒批段。
 */

/** 段首元数据窗口：标题 + 紧随的 `>` 引用块。600 字符足够装下发布状态与影响面。 */
const HEAD_WINDOW = 600

/**
 * @param {string} text CHANGELOG 全文
 * @returns {string|null} 已推送段的版本号；一段都没有返回 null
 */
export function changelogHeadVersion(text) {
  for (const block of String(text || '').split(/^## /m).slice(1)) {
    const m = block.match(/^(\d+\.\d+\.\d+)/)
    if (!m) continue
    const head = block.slice(0, HEAD_WINDOW)
    if (/^>\s*发布状态[：:].*未发布/m.test(head)) continue
    return m[1]
  }
  return null
}
