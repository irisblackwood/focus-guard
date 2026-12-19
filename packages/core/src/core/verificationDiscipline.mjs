// @layer 内核 · 母版
/**
 * 验证纪律闸（硬规则校验，2026-12-15）
 *
 * 病根：模型靠「再跑一次 / 再多写一个脚本」代替判断，用重复执行弥补没想清楚。
 * 实测表现：同一验证会话内反复进入桌面模式、反复启动/关闭 app、反复改动同一片 UI，
 * 每次都说「再看一次」，但多数运行无论结果如何都不改变下一步做法。
 *
 * 规则只认可观测事实，不猜意图：
 *   ① 同一会话内，同一工具同一目标的调用累计达到阈值（默认 3）→ 判「重复验证」；
 *   ② 判「重复验证」前，必须能答出一句「这次验证会改变什么决定」；说不出来即拒绝；
 *   ③ 被拒后重试同一条调用不放行第二次，必须换方法或先给判断。
 *
 * 开关：FG_VERIFY_GUARD=0 关闭。阈值：FG_VERIFY_GUARD_AT=N（默认 3，最小 2）。
 */

const OFF = process.env.FG_VERIFY_GUARD === '0'
const DEFAULT_AT = 3
const MAX_ENTRIES = 256
const TTL_MS = 30 * 60 * 1000

const seen = new Map()
const denied = new Set()

function atOf() {
  const n = Number(process.env.FG_VERIFY_GUARD_AT)
  return Number.isInteger(n) && n >= 2 ? n : DEFAULT_AT
}

function sidOf(exec) {
  return (
    (exec && ((exec.agent && exec.agent.session && exec.agent.session.header && exec.agent.session.header.id) || exec.sessionId)) ||
    'unknown'
  )
}

function targetOf(exec) {
  const a = (exec && exec.arguments) || {}
  const p = a.file_path ?? a.filePath ?? a.path ?? a.notebook_path ?? a.command
  if (typeof p !== 'string' || !p.trim()) return String((exec && exec.name) || '')
  const s = p.trim()
  return s.length > 160 ? s.slice(0, 160) : s
}

function keyOf(exec) {
  return `${sidOf(exec)}::${String((exec && exec.name) || '')}::${targetOf(exec)}`
}

function isVerificationTool(exec) {
  const name = String((exec && exec.name) || '').toLowerCase()
  return name === 'pwsh' || name === 'bash' || name === 'shell' || name === 'powershell' || name === 'pwsh-persistent' || name === 'bash-persistent'
}

function hasJustification(exec) {
  const a = (exec && exec.arguments) || {}
  const text = String(a.justification ?? a.why ?? a.decision ?? a.purpose ?? '')
  return /决定|判据|通过条件|验证通过|会改变|否则|等价|成功即|失败即/.test(text)
}

/** 记录一次工具调用；达到阈值返回 deny，否则 null。 */
export function verificationGuard(exec) {
  if (OFF || !exec || !isVerificationTool(exec)) return null
  const key = keyOf(exec)
  const now = Date.now()
  const cur = seen.get(key)
  if (!cur || now - cur.at > TTL_MS) {
    if (seen.size >= MAX_ENTRIES) seen.delete(seen.keys().next().value)
    seen.set(key, { count: 1, at: now })
    denied.delete(key)
    return null
  }
  if (denied.has(key)) {
    if (!hasJustification(exec)) return deny(cur.count)
    denied.delete(key)
    cur.count = 1
    cur.at = now
    return null
  }
  cur.count += 1
  cur.at = now
  if (cur.count < atOf()) return null
  if (hasJustification(exec)) return null
  denied.add(key)
  return deny(cur.count)
}

function deny(count) {
  return {
    kind: 'deny',
    reason:
      `focus-guard-native: [验证纪律闸] 同一会话对同一目标的验证已累计 ${count} 次。` +
      '停止重复执行：先给出判断（这次验证会改变什么决定、什么结果算通过），换验证方法，或直接说明为什么上次结果不够。' +
      `（开关 FG_VERIFY_GUARD=0；阈值由 FG_VERIFY_GUARD_AT 控制）`,
  }
}

/**
 * 成功改动（write/edit/multiedit）后清掉本会话计数：
 * 代码/文件已经变了，再跑验证属于「新条件」，不是重复验证。
 */
export function noteVerificationProgress(exec, result) {
  if (OFF || !exec) return
  const name = String(exec.name || '').toLowerCase()
  if (name !== 'write' && name !== 'edit' && name !== 'multiedit') return
  if (result && (result.isError === true || result.error || result.ok === false)) return
  const sid = sidOf(exec)
  for (const key of [...seen.keys()]) if (key.startsWith(`${sid}::`)) seen.delete(key)
  for (const key of [...denied]) if (key.startsWith(`${sid}::`)) denied.delete(key)
}

/** 测试钩子。 */
export function resetVerificationGuard() {
  seen.clear()
  denied.clear()
}
