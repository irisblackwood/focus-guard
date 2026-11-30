/**
 * 文本相似度：词项切分、Jaccard、稀疏向量余弦（2026-11-30）。
 *
 * 从 `tools/memory-recall-eval.mjs` 拆出——那个文件加完入库判定后到 409 行，越过 400 阈值。
 * 按本仓规矩：越过阈值只许拆，不许抬阈值（抬阈值等于把尺子锯短）。
 *
 * 这三件是通用件，跟"评测怎么跑"没有关系：停用词表由调用方传（评测与生产各有一套），
 * 这里只管几何。`tfidf` 留了 `idf` 入参，是因为逆文档频率只对**当次语料**有意义，
 * 收进本模块就得把语料也搬进来，反而把通用件绑死。
 */

/** 切词：去代码块、按非字母数字切、丢单字与停用词。 */
export function terms(text, stop) {
  const t = String(text || '')
    .toLowerCase()
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[^\p{L}\p{N}_$-]+/gu, ' ')
  return t.split(/\s+/).filter((w) => w.length >= 2 && !stop.has(w))
}

/** 词项集合的 Jaccard：两边都空时算 0，不把「都没有词」当成完全相似。 */
export function jaccard(a, b) {
  const A = new Set(a)
  const B = new Set(b)
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const w of A) if (B.has(w)) inter += 1
  return inter / (A.size + B.size - inter)
}

/** 稀疏向量余弦：只走 a 的键，两边都做过 L2 归一。 */
export function cosine(a, b) {
  let s = 0
  for (const [w, v] of a) {
    const o = b.get(w)
    if (o) s += v * o
  }
  return s
}
