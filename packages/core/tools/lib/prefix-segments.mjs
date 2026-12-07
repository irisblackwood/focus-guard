/**
 * 前缀分段的唯一测量点（tools/lib/prefix-segments.mjs，2026-12-07）
 *
 * ── 病根：0 与「没量到」在输出里同形 ─────────────────────────────
 *
 * `prefix-audit` 原先对每段都只给一个字符数。锚点一失效，`blockLen` 返回 0，
 * 那一行就打印 `0 tok · 0%`——读起来是「这段不花钱」，实际是「这段没量到」。
 * 两次真发生过：① 10-24 注入块精简，锚点从「AI履职执法模型v3.0」改成「v3.0」，
 * 旧锚点恒 -1；② 11-20 注入从首个 user 消息搬到 system/message，只查 user 的两行双双归零；
 * ③ 11-26 `决策：` 随 decisions 一起下架，于是卷宗段的**结束锚点**成了死链。
 *
 * 三次都是同一形状：**沉默的零**。所以这里的判据是——
 * 量得到才给 `chars`，量不到给 `null` 并写明原因（`missing` / `broken` / `approx`）；
 * **0 只用于「量到了，确实是零」。**
 *
 * ── 为什么结束锚点要能重试 ──────────────────────────────────────
 *
 * `[FG-WORKSPACE]` 块没有固定结尾：早先以「决策：」收尾，决策下架后就没有了。
 * 现在按「到空行为止」量（注入块之间必留空行），找不到空行就量到语料末尾并标 `approx`
 * ——近似要说出来，不能默默当成精确值。
 */

/** `start` 到 `end`（含）之间的字符数；任一锚点找不到返回 0。 */
export function blockLen(src, start, end) {
  const i = src.indexOf(start)
  if (i < 0) return 0
  const j = src.indexOf(end, i)
  return j > i ? j - i + end.length : 0
}

/** `start` 在语料里出现几次（同一段被注入两遍时，`blockLen` 只量第一处）。 */
export function countAnchors(src, start) {
  let n = 0
  let i = 0
  while ((i = src.indexOf(start, i)) >= 0) {
    n += 1
    i += start.length
  }
  return n
}

/**
 * 分段表。`corpus` 指明去哪段文本里找：
 *   `user` = 首个 user 消息（技能目录、成本行在 system-reminder 里）
 *   `sys`  = system/message 拼起来的语料
 *   `both` = 两者拼接
 * 结束锚点按顺序试 `ends`，全落空时若有 `toEnd` 就量到语料末尾并标近似。
 */
export const SEGMENTS = [
  {
    key: 'skills',
    item: '技能目录 <available_skills>',
    corpus: 'user',
    start: '<available_skills>',
    ends: ['</available_skills>'],
  },
  {
    key: 'fg-rules',
    item: 'FG 执法规则注入',
    corpus: 'both',
    start: '<focus-guard ',
    ends: ['</focus-guard>', 'docs/RULES.md'],
  },
  {
    key: 'fg-workspace',
    item: 'FG 卷宗注入',
    corpus: 'both',
    start: '[FG-WORKSPACE]',
    // 空行分隔（`JSON.stringify` 之后换行是字面量 `\n`，空行即 `\n\n`）。
    // 原结束锚点是「决策：」——11-26 decisions 下架后它已经不存在，段从此恒报 0。
    ends: ['\\n\\n'],
    toEnd: true,
  },
  {
    key: 'cost',
    item: '成本行',
    corpus: 'both',
    start: '【成本】',
    ends: ['。'],
  },
]

/**
 * 量一份前缀：返回每段的 `chars`（量不到为 null）与三张问题清单。
 *
 * @param {{ firstUserText?: string, sysCorpus?: string }} corpora
 */
export function segmentReport({ firstUserText = '', sysCorpus = '' } = {}) {
  const corpusOf = { user: firstUserText, sys: sysCorpus, both: `${firstUserText}\n${sysCorpus}` }
  const rows = []
  const missing = []
  const broken = []
  const duplicated = []
  for (const seg of SEGMENTS) {
    const text = corpusOf[seg.corpus] || ''
    const seen = countAnchors(text, seg.start)
    const row = { key: seg.key, item: seg.item, chars: null, seen, approx: false }

    if (seen === 0) {
      missing.push(row)
    } else {
      const i = text.indexOf(seg.start)
      const end = seg.ends.map((e) => ({ e, j: text.indexOf(e, i) })).find((x) => x.j > i)
      if (end) row.chars = end.j - i + end.e.length
      else if (seg.toEnd) {
        row.chars = text.length - i
        row.approx = true
      } else broken.push(row) // 起得来、收不住：结束锚点也是死链
      if (seen > 1) duplicated.push(row)
    }
    rows.push(row)
  }
  const measured = rows.filter((r) => r.chars !== null)
  return {
    rows,
    missing,
    broken,
    duplicated,
    measured: measured.length,
    totalChars: measured.reduce((a, r) => a + r.chars, 0),
  }
}
