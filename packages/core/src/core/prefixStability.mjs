// @layer 外围 · 母版
/**
 * 前缀稳定性（2026-10-29）
 *
 * 为什么需要：缓存命中要求**前缀逐字节相同**。实测（`tools/prefix-drift.mjs`，读真实会话落盘）
 * 四个会话里 `tools` / `user` 段全程 1 个版本，`system` 段却是 2 个版本，首次分歧恒定落在
 * `[FG-WORKSPACE]` 的「决策：」那一行——FG 自己往系统提示里塞了**历史**，而历史每回合都在长。
 *
 * 于是分两件事：
 *   ① 注入内容分类：**不变量**可以进前缀，**历史**不进（人类指令原文已经在会话消息里，再抄一份既重复又抖）
 *   ② 抖动可测：每步算一次 FG 段指纹，变了就写一条 `prompt-prefix-shift` 审计——
 *      下次谁再往注入里塞易变内容，AUDIT.log 里会现形，而不是靠人记得
 *
 * 边界（如实声明）：本模块只看 `focus-guard-*` 段。宿主的工具表 / 系统提示 / 技能目录不归 FG 管，
 * 它们变了这里不会报——FG 不能替宿主背这个锅，也不该假装能测。
 */

import { createHash } from 'node:crypto'

/** FG 注入段的命名前缀：只有这些算"我们的前缀"。 */
const FG_SECTION_PREFIX = 'focus-guard-'

export function isFgSection(name) {
  return typeof name === 'string' && name.startsWith(FG_SECTION_PREFIX)
}

const sha = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12)

/**
 * 段指纹：整段一个总哈希 + 每段一个。
 * 总哈希用「名字:字节数:内容哈希」拼起来再哈希——**顺序敏感**，
 * 因为段的顺序一变，前缀就不再是同一段字节（哪怕内容集合相同）。
 *
 * 2026-10-29 修：原先用 `text.length`（UTF-16 码元）却把差值写成 `B`——
 * 中文一字 3 字节，审计里的"字节差"会低估约 3 倍。现统一用 UTF-8 字节。
 */
export function fingerprintSections(sections) {
  const parts = (sections || []).map((s) => {
    const text = String((s && s.text) ?? '')
    return { name: String((s && s.name) ?? ''), bytes: Buffer.byteLength(text, 'utf8'), hash: sha(text) }
  })
  const hash = sha(parts.map((p) => `${p.name}:${p.bytes}:${p.hash}`).join('|'))
  const bytes = parts.reduce((a, p) => a + p.bytes, 0)
  return { hash, bytes, parts }
}

/** 两版指纹的差异：谁变了、变了多少字节、有没有增删。 */
export function diffFingerprints(prev, next) {
  const before = new Map(((prev && prev.parts) || []).map((p) => [p.name, p]))
  const after = new Map(((next && next.parts) || []).map((p) => [p.name, p]))
  const changed = []
  const added = []
  const removed = []
  for (const [name, p] of after) {
    const q = before.get(name)
    if (!q) added.push(name)
    else if (q.hash !== p.hash) changed.push({ name, bytes: p.bytes, delta: p.bytes - q.bytes })
  }
  for (const name of before.keys()) if (!after.has(name)) removed.push(name)
  const bytes = ((next && next.bytes) || 0) - ((prev && prev.bytes) || 0)
  // 顺序也进判据（2026-11-26 修）：段集合相同、顺序不同，前缀同样不是同一段字节；
  // 但逐段哈希全同，`changed/added/removed` 三组都是空的，证据会写成
  // 「same-sections | 总 +0B」——**那是在骗审计**：它读起来像"什么都没变"。
  // 这类只在总哈希上显形的差异单独记 `reordered`（值为新顺序），且必须让 `stable` 为 false。
  const beforeOrder = ((prev && prev.parts) || []).map((p) => p.name)
  const afterOrder = ((next && next.parts) || []).map((p) => p.name)
  const reordered =
    !changed.length &&
    !added.length &&
    !removed.length &&
    beforeOrder.join('\u0000') !== afterOrder.join('\u0000')
  return {
    changed,
    added,
    removed,
    reordered: reordered ? afterOrder : [],
    bytes,
    stable: !changed.length && !added.length && !removed.length && !reordered,
  }
}

/** 一行证据文本（写审计用；别让它长到把审计行撑爆）。 */
export function describeShift(diff) {
  const bits = []
  for (const c of diff.changed) bits.push(`${c.name}(${c.delta >= 0 ? '+' : ''}${c.delta}B)`)
  if (diff.added.length) bits.push(`+${diff.added.join(',+')}`)
  if (diff.removed.length) bits.push(`-${diff.removed.join(',-')}`)
  if (diff.reordered.length) bits.push(`reorder(${diff.reordered.join('→')})`)
  const head = bits.join(' ') || 'same-sections'
  return `${head} | 总 ${diff.bytes >= 0 ? '+' : ''}${diff.bytes}B`.slice(0, 180)
}

/**
 * 按会话跟踪前缀指纹。
 * 只在**同一会话内**比：会话 A 的基线拿去比会话 B 是两回事（换会话本来就会变）。
 *
 * `expectedSections` / `churnLimit`：已知会**合法**翻转的段（目前只有熔断告知）。
 * 只由它们引起的抖动默认不回调 audit，但**不是免检**——同一会话内累计超过
 * `churnLimit` 次判为 `churn` 照常回调（`diff.kind === 'churn'`）。
 * 理由：正常熔断是"拨一下"，连拨第四次说明它在抖（state 读错/写错），
 * 白名单不能把真故障吞掉（2026-10-30 修）。
 *
 * @param {{audit?: (evt: {sid: string, diff: object, fingerprint: object}) => void, max?: number, filter?: (section: object) => boolean, expectedSections?: Set<string>|null, churnLimit?: number}} opts
 */
/**
 * 给一次变化定性。抽在模块级是为了让 `createPrefixTracker` 保持薄壳——
 * 它只负责建账本、返回方法，判断逻辑不该长在里面。
 *
 * @returns {'real'|'expected'|'churn'}
 */
function classifyShift(diff, sid, { memo, expectedSections, churnLimit }) {
  if (!expectedSections) return 'real'
  const all = [...diff.changed.map((c) => c.name), ...diff.added, ...diff.removed]
  if (!all.length || !all.every((name) => expectedSections.has(name))) return 'real'
  // 计数挂在会话记录上，会话被淘汰就一起没了（不再单独做 LRU）。
  const entry = memo.get(sid)
  const n = entry.churn + 1
  if (n > churnLimit) {
    // 报一次就归零：连续抖动会每 churnLimit+1 次报一条，可观测但不刷屏。
    entry.churn = 0
    return 'churn'
  }
  entry.churn = n
  return 'expected'
}

/** 把计数表算成汇总。分母口径的说明在 `stats()` 上。 */
function summarize(c) {
  const comparable = c.stable + c.real + c.expected + c.churn
  return {
    injected: c.injected,
    firstSeen: c.firstSeen,
    comparable,
    stable: c.stable,
    real: c.real,
    expected: c.expected,
    churn: c.churn,
    stableRate: comparable ? Number((c.stable / comparable).toFixed(4)) : null,
  }
}

/**
 * 造一个「按会话记账」的跟踪器。
 *
 * 为什么必须按会话分开记：会话 A 的上次样子拿去比会话 B 是没意义的——换了会话，
 * 前缀本来就会变，拿它报警等于报假阳性。
 *
 * 白名单（`expectedSections` / `churnLimit`）解决另一类问题：有些段是**合法**会来回翻的
 * （目前只有熔断告知 `focus-guard-fuse`，它随熔断开/关每回合切一次）。这类抖动默认不写审计，
 * 否则长会话里每回合一条噪音，真正该看的抖动会被淹掉。
 *
 * 但白名单**不是免检**：同一会话里累计超过 `churnLimit` 次，就判成 `churn` 照常上报。
 * 理由——正常熔断是「拨一下」，连拨第四次说明它在抖（状态读错或写错），
 * 白名单不能把真故障一起吞掉（2026-10-30 修）。
 *
 * @param {{audit?: (evt: {sid: string, diff: object, fingerprint: object}) => void, max?: number, filter?: (section: object) => boolean, expectedSections?: Set<string>|null, churnLimit?: number}} opts
 */
export function createPrefixTracker({
  audit,
  max = 64,
  filter = (s) => isFgSection(s && s.name),
  expectedSections = null,
  churnLimit = 3,
} = {}) {
  // 一个会话一条记录：上次的指纹 + 白名单段已经翻了几次。
  //
  // 2026-12-07 合并：原先是 `memo` / `churn` 两个 Map，各自做 LRU。后果是会话被 memo
  // 挤掉时，churn 里的计数还留着——会话再回来会带着旧账直接越过阈值，误报一次 churn。
  // 合成一条记录，淘汰即清零，那条误报路径就没了。
  const memo = new Map()

  // 计数：只累加，不存明细。`injected` 的分母口径见 `stats()`。
  const counters = { injected: 0, firstSeen: 0, stable: 0, real: 0, expected: 0, churn: 0 }
  const ctx = { memo, expectedSections, churnLimit }

  return {
    /**
     * 记一次装配。首见某会话只建基线（不报）；之后变了才回调 audit。
     * @returns {object|null} 变化描述（带 `kind`）；稳定或首见返回 null
     */
    note(sid, sections) {
      if (!sid) return null
      const fp = fingerprintSections((sections || []).filter((s) => filter(s)))
      const prev = memo.get(sid)
      const diff = prev && prev.fp.hash !== fp.hash ? diffFingerprints(prev.fp, fp) : null
      // 有界：长跑进程里会话数无上限，最老的先丢（丢掉的会话下次装配重算基线，不报）。
      // 2026-11-26 修：`set` 对已存在的键**不刷新插入序**，原先淘汰的是「最早进来的」而非
      // 「最久没动的」——长跑进程里最活跃的长会话反被先踢掉，恰好丢掉最该盯的那条基线。
      if (memo.has(sid)) memo.delete(sid)
      if (memo.size >= max) memo.delete(memo.keys().next().value)
      // **先更新基线再回调**：回调（写审计）万一抛错，基线也已经是新的，
      // 否则下一步会拿旧基线再报一次，把一次抖动变成每步都报。
      // 计数随记录一起存：被淘汰就一起清零，会话再回来从 0 开始。
      memo.set(sid, { fp, churn: prev ? prev.churn : 0 })
      // 计数：**这次装配里有没有 FG 段**决定它算不算一次注入。
      // 一次装配可能只装宿主的段（FG 段不是每步都有），那种不算我们的注入，不进分母。
      const counted = fp.parts.length > 0
      if (counted) {
        counters.injected += 1
        if (!prev) counters.firstSeen += 1
        else if (!diff) counters.stable += 1
      }
      if (diff) {
        diff.kind = classifyShift(diff, sid, ctx)
        if (counted) counters[diff.kind] += 1
        if (diff.kind !== 'expected' && typeof audit === 'function') audit({ sid, diff, fingerprint: fp })
      }
      return diff
    },
    /** 取某会话当前基线（诊断/测试用）。对外形状仍是指纹本身，不是内部记录。 */
    get(sid) {
      const entry = memo.get(sid)
      return entry ? entry.fp : null
    },
    size() {
      return memo.size
    },
    /**
     * 计数汇总。
     *
     * **分母是可比较次数，不是装配次数**：首见没有可比对象，把它算进分母会稀释稳定率。
     * 一次都没比过时 `stableRate` 返回 `null` 而不是 0——0 读起来像「每次都抖」，
     * 那是假红，和假绿一样有害。
     */
    stats() {
      return summarize(counters)
    },
    reset() {
      memo.clear()
      for (const k of Object.keys(counters)) counters[k] = 0
    },
  }
}
