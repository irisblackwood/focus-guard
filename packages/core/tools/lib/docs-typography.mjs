/**
 * 文档体例：表格单元格与加粗跨度的长度判据（2026-11-29）。
 *
 * ## 为什么单列一条判据
 *
 * 这两样不是"写得好不好"，是**排版能不能读**，而且都能数出来：
 *
 * - **表格单元格**：`ARCH-MAP` 的状态总表曾有一个 499 字的单元格、缺口清单有 900 字的，
 *   四列的表里塞进整段论证——横向扫不动，纵向又排不成段，两头都不占。
 *   实测（2026-11-29）：全仓 6,020 个单元格，>150 字的 68 个、>120 字 102 个。
 * - **加粗**：全仓 4,351 处加粗、占正文 6.9% 的字数。印刷惯例是 1%–2%——
 *   6.9% 等于"重点"覆盖了十四行里的一行。粗体超过 30 字就不再是"标一个词"，
 *   而是"把一句话涂黑"，读者只能整段跳过。
 *
 * ## 阈值为什么是 150 / 40
 *
 * - 单元格 150：一屏能放下的表宽大约容纳 30–35 个汉字/列，150 字约四五行；
 *   再长读者必然当段落读，那就不该放在表格里。
 * - 加粗 40：这是**版心行长**（38em ≈ 38 字）留两点余量。加粗的两条界线——
 *   「一行放得下」与「一行放不下」——是读者真的看得见的差别；
 *   而 `**原因**` / `**判据用文件 mtime**` 这类标签最长的常见形态在 20 字内，40 已经是宽的。
 *
 * **量长度时不数 URL**：``[文字](超长地址)`` 在屏幕上只显示"文字"，
 * 按字符数算会把它误判成长单元格。
 */
import { readFileSync } from 'node:fs'
import { relative } from 'node:path'

/** 单元格上限（字）。 */
export const CELL_MAX = 150
/** 加粗跨度上限（字）。 */
export const BOLD_MAX = 40

/** 去掉链接目标与折行标记后按字符数计——排版占位是按显示宽度算的。 */
function displayLength(text) {
  return [...text.replace(/\]\([^)]*\)/g, ']').replace(/<br\s*\/?>/gi, '')].length
}

const FENCE = /^\s*(```|~~~)/
const TABLE_ROW = /^\s*\|/
const TABLE_SEP = /^\s*\|[-: |]+\|\s*$/

/**
 * 只查「在用文档」（`docs/archive/` 已由 `listMarkdownFiles` 排除）。
 * 归档是历史证据，按当年的排版原样保留才不失真。
 */
export function checkDocTypography(root, files = []) {
  const findings = []
  for (const abs of files) {
    const rel = relative(root, abs).split('\\').join('/')
    let text = ''
    try {
      text = readFileSync(abs, 'utf8')
    } catch {
      continue
    }
    const lines = text.split('\n')
    let inFence = false
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      if (FENCE.test(line)) {
        inFence = !inFence
        continue
      }
      if (inFence) continue
      if (TABLE_ROW.test(line) && !TABLE_SEP.test(line)) {
        for (const cell of line.split('|').slice(1, -1)) {
          const n = displayLength(cell.trim())
          if (n <= CELL_MAX) continue
          findings.push({
            rule: 'table-cell-long',
            file: rel,
            line: i + 1,
            detail: `单元格 ${n} 字（上限 ${CELL_MAX}）：超出部分下沉为表后的注解条目，表内只留结论短语`,
          })
        }
      }
      for (const m of line.matchAll(/\*\*([^*\n]+)\*\*/g)) {
        const n = displayLength(m[1])
        if (n <= BOLD_MAX) continue
        findings.push({
          rule: 'bold-span-long',
          file: rel,
          line: i + 1,
          detail: `加粗 ${n} 字（上限 ${BOLD_MAX}）：加粗只标标签与术语，整句交给正文`,
        })
      }
    }
  }
  return findings
}
