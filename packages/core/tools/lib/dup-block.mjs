/**
 * 重复块检测（2026-11-30 从 tools/smells.mjs 抽出）。
 *
 * 抽出的理由不是「这个文件太长」——抽完只是把行数换个位置摆，逻辑一行没改。
 * 真理由是 smells.mjs 要新增「封存层不计活跃预算」的判定，需要腾出行数；
 * 处置照 3.3.2 / 3.3.3 / 3.4.0 的先例：**拆代码，不抬阈值**。
 *
 * 取舍（与抽出前逐条一致，别当这里改了口径）：
 *   - 只比文本、不比语义。改过名的复制测不出来（已知局限）。
 *   - 同文件内的重复要求两段不重叠，否则 `}` 序列会自己跟自己「重复」。
 *   - 混合重复（src ↔ test）归测试口径——那多半是「测试抄了实现」，
 *     不是「实现里有两份逻辑」。
 *   - 两端都在封存层 → 归封存口径，不占任何预算；一端封存一端活跃 → 归活跃口径。
 *     欠债的是活跃那侧：活跃代码抄了封存代码，将来该改的是活跃代码。
 */

/** 重复块阈值：连续 8 行（去空行、去注释与字面量后）内容相同即算一块；窗口内容 ≥120 字符才计入。 */
export const DUP_THRESHOLDS = { dupWindow: 8, dupMinContent: 120 }

/**
 * 把源码切成「有内容的行」：去首尾空白、折叠内部空白、丢掉空行。
 * 行号保留原文件行号，报告时能直接跳过去。
 */
export function contentLines(plain) {
  const out = []
  const raw = plain.split('\n')
  for (let i = 0; i < raw.length; i += 1) {
    const t = raw[i].trim().replace(/\s+/g, ' ')
    if (!t) continue
    out.push({ line: i + 1, t })
  }
  return out
}

/** 一条重复块归哪个口径：两端封存 → frozen；两端都非测试 → src；其余 → test。 */
function scopeOf(a, b) {
  if (a.frozen && b.frozen) return 'frozen'
  return !a.isTest && !b.isTest ? 'src' : 'test'
}

/**
 * 重复块检测：滑动窗口 + 前后扩展。
 *
 * 做法：对每个「连续 dupWindow 行」的窗口取归一化文本当键，落进桶；桶里 ≥2 处即候选。
 * 候选再从窗口起点**向前扩到块首、向后量到块尾**，得到极大重复块——
 * 同一个重复块会由它内部的每个窗口各报一次，但扩展后起点相同，用 key 天然去重。
 *
 * @param {Array<{rel: string, isTest: boolean, frozen?: boolean, cl: Array<{line:number,t:string}>}>} entries
 */
export function findDuplicateBlocks(entries, th = DUP_THRESHOLDS) {
  const buckets = new Map()
  for (const e of entries) {
    const cl = e.cl
    for (let k = 0; k + th.dupWindow <= cl.length; k += 1) {
      let content = 0
      for (let d = 0; d < th.dupWindow; d += 1) content += cl[k + d].t.length
      if (content < th.dupMinContent) continue
      let key = ''
      for (let d = 0; d < th.dupWindow; d += 1) key += cl[k + d].t + '\n'
      let arr = buckets.get(key)
      if (!arr) buckets.set(key, (arr = []))
      arr.push({ file: e.rel, isTest: e.isTest, frozen: !!e.frozen, cl, idx: k })
    }
  }

  const seen = new Set()
  const found = []
  for (const arr of buckets.values()) {
    if (arr.length < 2) continue
    for (let a = 0; a < arr.length - 1; a += 1) {
      for (let b = a + 1; b < arr.length; b += 1) {
        const p = arr[a]
        const q = arr[b]
        let s1 = p.idx
        let s2 = q.idx
        // 向前扩到块首
        while (s1 > 0 && s2 > 0 && p.cl[s1 - 1].t === q.cl[s2 - 1].t) {
          s1 -= 1
          s2 -= 1
        }
        // 同文件两段不许重叠（否则自己套自己）
        if (p.file === q.file && Math.abs(s1 - s2) < th.dupWindow) continue
        // 向后量块尾
        let len = 0
        while (s1 + len < p.cl.length && s2 + len < q.cl.length && p.cl[s1 + len].t === q.cl[s2 + len].t) len += 1
        if (len < th.dupWindow) continue
        const lineA = p.cl[s1].line
        const lineB = q.cl[s2].line
        const key = `${p.file}:${lineA}|${q.file}:${lineB}|${len}`
        if (seen.has(key)) continue
        seen.add(key)
        // 一条重复块会被它内部的每个窗口各找到一次；扩展后起点相同，key 去重即可收敛。
        // 两侧各报一条：谁抄谁分不清，两边都是债。
        const scope = scopeOf(p, q)
        found.push({ scope, file: p.file, line: lineA, len, other: `${q.file}:${lineB}` })
        found.push({ scope, file: q.file, line: lineB, len, other: `${p.file}:${lineA}` })
      }
    }
  }

  // 同一位置可能对多个伙伴成立（三份以上共享同一段），只留最长的那条——
  // 否则一个块被拆成 3 条报，数量看着吓人，读的人反而找不到重点。
  const best = new Map()
  for (const f of found) {
    const k = `${f.file}:${f.line}`
    const prev = best.get(k)
    if (!prev || f.len > prev.len) best.set(k, f)
  }
  return [...best.values()].map((f) => ({
    kind: 'duplicate-block',
    scope: f.scope,
    file: f.file,
    line: f.line,
    value: f.len,
    detail: `与 ${f.other} 重复 ${f.len} 行`,
  }))
}
