/**
 * 积木文件名解析（tools/lib/parse-block.mjs，2026-10-31 建，2026-11-29 降级）
 *
 * 这是**纯函数库**，不写盘、不产索引。调用方只有 `knowledge.mjs`。
 *
 * ## 为什么从「索引工具」降成「解析库」
 *
 * 原文件（`tools/library-index.mjs`）会扫 `.ai/output/library` 落一份 `index.json`。
 * 2026-11-29 实测：`knowledge.json` 里 `block:*` 条目的字段是
 * `{ ns, id, file, grade, topic, source, chars, path }`，而 `index.json` 的条目是
 * `{ id, file, grade, topic, source, chars }`——**知识索引是它的严格超集**，
 * 后者不再被任何代码读取。
 *
 * 而 `library-index.mjs` 的首版注释里自己写着：「两套索引源 = 两个真相源，那是 3.3 修过的病」。
 * 它防住了「内容索引 vs 文件名索引」，却没防住自己与 `knowledge` 撞车——因为两个工具
 * 扫的是同一个目录。所以不是再抽一层，是把其中一个的职责收窄到它唯一还被需要的那一半：
 * `parseBlock`——`knowledge` 复用它的解析，不另写一套。
 *
 * 目录 `INDEX.md`（人读的清单）仍由 `library-build.mjs` 生成，与本文件无关。
 *
 * ## 命名规律（实测 28 块）
 *
 *   B001-s-级-改改措辞就能进-rules-注入前缀.md   分级结论：s/a/b 级
 *   B006-核心机制-anthropic.md                    主题 + 来源
 *
 * 认不出的写法不猜：整段原样进 `topic`，`grade`/`source` 留 null。
 */

const SOURCES = ['anthropic', 'google', 'misc', 'openai', 'others', 'xai']

/**
 * 「什么算一块积木」：`B001-….md`。
 *
 * `knowledge.mjs` 的源过滤与 `lib/index-registry.mjs` 的落后检查都用这一条，
 * 不各写一份——2026-11-29 之前那里是 `/^B\d{3}-.+\.md$/` 的副本，
 * 改命名规则时必有一处漏改。
 */
export const BLOCK_RE = /^B(\d{3})-(.+)\.md$/

/** 文件名 → 索引项。认不出的一律不猜，整段当 topic。 */
export function parseBlock(file, chars) {
  const m = BLOCK_RE.exec(file)
  if (!m) return null
  const [, num, rest] = m
  const item = { id: `B${num}`, file, grade: null, topic: rest, source: null, chars }
  const graded = /^([sab])-级-(.+)$/.exec(rest)
  if (graded) {
    item.grade = graded[1]
    item.topic = graded[2]
    return item
  }
  const tail = new RegExp(`^(.+)-(${SOURCES.join('|')})$`).exec(rest)
  if (tail) {
    item.topic = tail[1]
    item.source = tail[2]
  }
  return item
}
