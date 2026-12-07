// @layer 记忆
/**
 * focus-guard 原生插件 · 跨会话防污染（L4，2026-10-18）
 *
 * DCR 的替代品，但**只做一件 DCR 没做对的事**：把持久状态绑死在工作区身份上。
 * DCR 的实测缺陷（见 AGENTS.md 卸载记录）：删会话、摘工作区、甚至**改文件夹名**之后，
 * 旧状态照样注入——因为它没有"这份状态属于哪个路径"的概念。
 *
 * 本模块的身份就是路径哈希：
 *   workspace_hash = sha256(realpath(cwd)) 前 16 位
 *   读的时候 hash 对不上 → 一条都不注入（路径不匹配即彻底屏蔽，零污染）
 *
 * 纪律（对齐 DCR 死因）：
 *   · 不 cancel、不 reject、不写 surface —— 只读文件、只追加系统提示 section；
 *   · 不伪造 user 消息（DSH 0.2 的 UserMessage 走 runtime context 投影，硬塞会断）；
 *   · 写失败只 warn，绝不阻断回合。
 *
 * ⚠ 下架声明：decisions 自动落账与注入**已于 2026-11-26 下架**（功能有缺陷，非重构）。
 *
 *   缺陷：它写的不是决策。`recordWorkspaceTurn` 拿的是 `state.turnPrompt`，剥首行、
 *   限 120 字就存成一条「决策」——存进去的是**问句和训话**，不是结论。
 *   实测本仓 `.focus-guard/workspace.json` 的 10 条里，0 条是决策，4 条是提问/质疑，
 *   最短一条是 `?UI？`（4 字符）。根因是 FG 只看得见 prompt，看不见「选 A 不选 B，因为 C」；
 *   同一个病仓库自己已记过一次：`next_action` 恒为 0（MEMORY-4.5-PLAN §8.1）。
 *
 *   为什么是下架而不是就地修：正确形态需要「谁做决定谁来写结论」的显式入口 +
 *   证据可校验（`[goal]` / `[note]` 标签体系已备好，见 `tags.mjs`），属 MEMORY-4.5 的 A4/C2，
 *   不在 3.5.x 补丁位里。排期见 `VERSION-PLAN.md` §1.9「下架登记」。
 *
 *   下架后的行为：**不写**（`recordWorkspaceTurn` 不再产出 decisions）、
 *   **不注入**（`renderWorkspaceSection` 不再输出「决策：」行）。
 *   字段与 `fg case` 读取路径保留，只为存量清理与人工查看；存量原文需人工删
 *   （`fg case rm` 或直接删 `.focus-guard/workspace.json`），不自动迁移——
 *   它本来就不是决策，迁移只是给错的东西换个名字。
 *
 *   恢复条件（三条同时满足才可重新接入）：显式写入入口存在、条目带 `[goal]`/`[note]` 标签、
 *   有「结论能否被后续证据推翻」的校验。缺一条就是在重演这次的坑。
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveDataDir } from '../core/audit-writer.mjs'
import { resolveSid } from '../core/session.mjs'
import { statePath, loadState } from '../core/state.mjs'

/** 兜底落点（仅在既无 cwd、也无 provider 时使用）：包相对上溯 4 级。 */
const WORKSPACE_FILE = fileURLToPath(new URL('../../../../.focus-guard/workspace.json', import.meta.url))

/**
 * 默认落点：**工作区自己的** `.focus-guard/workspace.json`（2026-12-03 改）。
 *
 * 此前与心跳一样按包位置上溯 4 级。可这个模块**每个读写入口都带 cwd**——
 * 真值就在手上，却去猜包在哪，装进 `node_modules` 后卷宗落在包旁边，
 * 而 `workspace_hash` 校验的正是 cwd：文件在包目录、hash 属于用户项目，读回来只会
 * 一条条判「不匹配」→ 卷宗等于不存在。判据 2026-11-15 已写在 `seams/shared.mjs`
 *（「判据里缺了工作区自己」），这里补上。
 *
 * 优先级：`FG_WORKSPACE_FILE`（测试必须覆盖）→ `<cwd>/.focus-guard/` → provider 的最近工作区
 * 　　　　→ 包相对上溯（无 cwd、无 provider 时的兜底，例如裸跑工具链）。
 */
export function workspaceFilePath(cwd) {
  if (process.env.FG_WORKSPACE_FILE) return process.env.FG_WORKSPACE_FILE
  if (cwd) return join(String(cwd), '.focus-guard', 'workspace.json')
  const root = resolveDataDir()
  return root ? join(root, 'workspace.json') : WORKSPACE_FILE
}

import { CASE_TAGS, parseTag, stripTag, isHiddenTag } from './tags.mjs'
export { CASE_TAGS, parseTag, stripTag, isHiddenTag } from './tags.mjs'

/**
 * 条目上限：每类最多 10 条、每条 ≤200 字。
 *
 * 2026-10-30 人类批示：删除原先的渲染闸（1200 字）——超预算不再裁剪。
 * 「半句比不写危害大得多」：切半句会让模型把半截指令当真，丢整条等于那条对新会话不存在。
 * 真正的上限由 10 × 200 = 2000 字兜底。
 */
const MAX_ITEMS = 10
const MAX_CHARS = 200

/** 工作区身份：realpath 的 sha256 前 16 位。路径不存在时退回 cwd 原样。 */
export function workspaceHash(cwd) {
  const raw = String(cwd || '')
  if (!raw) return null
  let real = raw
  try {
    real = realpathSync(raw)
  } catch {
    /* 路径还不存在：用原字符串，仍然稳定 */
  }
  return createHash('sha256').update(real.replace(/\\/g, '/').toLowerCase()).digest('hex').slice(0, 16)
}

/** 读卷宗；hash 不匹配或文件缺失返回 null（= 不注入）。 */
export function readWorkspace(cwd) {
  const file = workspaceFilePath(cwd)
  const hash = workspaceHash(cwd)
  if (!hash || !existsSync(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (!parsed || parsed.workspace_hash !== hash) return null
    return parsed
  } catch {
    return null
  }
}

/**
 * 清洗条目：去重 + 截断 + **只保留最新**。
 *
 * 2026-10-22 修：旧实现 `for…break` 在满 10 条时停止，等于保留**最早**的 10 条——
 * 于是卷宗里塞满会话开头的废话（报错复制、骂人话），最近的决策反而进不来。
 * 现改为取尾部（最新）再反转回时间正序。
 */
function clean(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const kept = []
  for (const item of list) {
    const text = String(item ?? '').trim().slice(0, MAX_CHARS)
    if (!text || seen.has(text)) continue
    seen.add(text)
    kept.push(text)
  }
  if (kept.length <= MAX_ITEMS) return kept
  // 上限淘汰：从**最老的**开始，但跳过 `[goal]`。
  // 原先直接 slice(-10)：说十句闲话就能把"本科→普通级→高级"这种长期目标挤掉，
  // 而被挤掉的恰好是唯一一句像"人"的话（2026-10-30 实测，真实卷宗正好顶格 10 条）。
  const out = [...kept]
  const need = out.length - MAX_ITEMS
  let removed = 0
  for (let i = 0; i < out.length && removed < need; i += 1) {
    if (parseTag(out[i]) === 'goal') continue
    out.splice(i, 1)
    i -= 1
    removed += 1
  }
  return out
}

/**
 * 指令质量筛选（2026-10-22）：只留"像一条人类指令"的文本。
 * 剔掉：多行/表格/代码块粘贴、终端报错、超长转述、子代理回执。
 * 判据保守——宁可少记，也不要让卷宗变成垃圾桶。
 *
 * @deprecated 2026-11-26 起**无生产调用**（decisions 已下架，见文件头「下架声明」）。
 * 保留原因：`workspace-quality.test.mjs` 仍锁它的行为，且 4.5 若恢复显式写入入口，
 * 这套「什么算一条指令」的判据可复用。**但别把它当作可用的决策抽取器**——
 * 它做的是过滤 prompt，不是从对话里提炼结论；七条规则再多也变不出「选 A 因为 C」。
 */
export function pickDecisionText(raw) {
  const text = String(raw ?? '').replace(/\r/g, '').trim()
  if (!text) return ''
  const firstLine = text.split('\n')[0].trim()
  if (/^[|#>`]/.test(firstLine)) return '' // 表格 / 标题 / 引用 / 代码块
  if (/```/.test(text)) return ''
  if (/^(npm (error|warn)|Error:|ERR!|Traceback)/i.test(firstLine)) return ''
  if (/^Background subagent|^Its closing message/i.test(firstLine)) return ''
  const one = firstLine.replace(/\s+/g, ' ')
  if (one.length < 4 || one.length > 120) return ''
  return one
}

/** 合并写入（去重、截断、原子替换）。返回写入后的记录。 */
export function mergeWorkspace(cwd, patch = {}) {
  const file = workspaceFilePath(cwd)
  const hash = workspaceHash(cwd)
  if (!hash) throw new Error('workspaceHash: cwd 为空')
  let prev = {}
  try {
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (parsed && parsed.workspace_hash === hash) prev = parsed
    }
  } catch {
    /* 损坏就重建，不阻断 */
  }
  const next = {
    schema: 1,
    workspace_hash: hash,
    workspace_path: String(cwd || ''),
    updated_at: new Date().toISOString(),
    decisions: clean([...(prev.decisions || []), ...(patch.decisions || [])]),
    constraints: clean([...(prev.constraints || []), ...(patch.constraints || [])]),
    next_action: clean([...(prev.next_action || []), ...(patch.next_action || [])]),
    // 2026-10-22（主图 L4「跨会话快速交接」）：状态快照**覆盖式**保存，不追加。
    // 只存 FG 亲眼看得到的计数与最近被拦命令，不推断"做到哪了"。
    snapshot: patch.snapshot === undefined ? prev.snapshot || null : patch.snapshot,
  }
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`)
  renameSync(tmp, file)
  return next
}

/** 渲染成系统提示 section；无内容返回 null（正常路径零注入）。 */
export function renderWorkspaceSection(record, opts = {}) {
  if (!record) return null
  const s = record.snapshot
  // 快照行只在"换会话"时出现：同一会话里重复自己的快照纯属噪音。
  const showSnapshot = s && (opts.sid === undefined || shouldInjectHandoff(record, opts.sid))
  const snap = showSnapshot
    ? `上次会话：${s.sid ? String(s.sid).slice(0, 12) : '-'} · ${s.at || '-'} · 工具调用 ${s.toolCalls ?? '-'} · 被拦 ${s.denies ?? '-'} · KPI ${s.kpi ?? '-'} · 委托 ${s.delegateBudget ?? '-'}`
    : ''
  // 「决策：」行已于 2026-11-26 下架（缺陷与恢复条件见文件头「下架声明」）。
  // 这里保留一条历史注记，免得后人又从 `prefix-drift.mjs` 的旧曲线里把结论倒推回去：
  // 它当初是系统段抖动的**唯一**来源（每回合长一条，实测每会话 2 个版本，分歧点恒在这一行），
  // 处置方式曾是「冻结到换会话」——那是在给一个不该存在的数据打补丁。
  // 真正的处置是让它不存在：指令原文本来就在会话消息里，再抄一份既重复又抖。
  const head = `[FG-WORKSPACE] 本工作区跨会话卷宗（hash=${record.workspace_hash}，仅当前路径可见）：`
  /** 组装可见条目：`[done]` / `[note]` 不注入，`[goal]` 剥掉标记。 */
  const parts = []
  const push = (label, items) => {
    const shown = (items || []).filter((x) => !isHiddenTag(x)).map((x) => stripTag(x))
    if (shown.length) parts.push({ label, shown })
  }
  // 注意：**不 push 决策**。存量 workspace.json 里的旧条目也不再注入（2026-11-26 下架）。
  // 约束（人类否决过的命令）保留实时：它是安全信息、只在真被否决时变，不是每回合的噪音。
  push('约束', record.constraints)
  push('下一步', record.next_action)
  // 2026-12-07 修：原先 `if (!parts.length) return null` 把 `snap` 一起吞了。
  // `parts` 只装约束/下一步，**快照不在其中**——于是「只有快照、没有约束」的真实卷宗
  // （decisions 下架后这是常态：workspace.json 里 constraints 全空、只有 snapshot）
  // 渲染成 null，`fg_workspace` 工具兜底成「本工作区暂无卷宗」，**交接快照永远出不来**。
  // 判空要把 `snap` 算进去：两者都没有才不注入。
  if (!parts.length && !snap) return null
  const compose = () => {
    const body = parts.map((p) => `${p.label}：${p.shown.map((x) => `「${x}」`).join('、')}`).join('\n')
    // 空行不能留：`body` 为空时拼出 `head\nsnap\n` 的尾随换行，字节数白涨。
    return [head, snap, body].filter(Boolean).join('\n')
  }
  let text = compose()
  // 超预算**不裁剪**（2026-10-30 人类批示）：半句比不写危害大得多。
  // 原先按 MAX_RENDER 切，会把最老的决策腰斩成半句，模型读到半截指令会当真；
  // 改成"丢整条"也只是换一种丢法——被丢的那条对新会话就是"不存在"。
  // 真正的上限由 MAX_ITEMS × MAX_CHARS 兜底（10 × 200 = 2000 字），不再另设渲染闸。
  return text
}

/**
 * 会话首步冻结（2026-10-29）
 *
 * 为什么必须冻结：`workspace.json` 是**每工作区一份**，而同一工作区常有多个并发会话。
 * 每个会话在回合结束都会写自己的快照，于是 A 会话的系统提示里会忽而出现 B 的快照、
 * 忽而变回自己的——实测两个真实会话的卷宗段都是 2 个版本，分歧点就在「上次会话」这一行。
 * 代价口径（2026-11-11 更正）：宿主 `systemPromptUpdate: "in-history"`，系统段变了是**追加**
 * 一条新 system 消息而非改写前缀，所以不是"整段历史按未缓存价重付"，而是每次多背一份完整
 * 系统提示（约 2.5k tok/次）并在历史里堆出多条 system 消息。冻结把 N 次压成 1 次。
 *
 * 冻结的语义：**本会话首步渲染出什么，整场会话就是什么**。换会话自然是新的一份（交接信息还在）。
 * 代价如实说：本会话内新增的约束不会出现在提示里——但约束由闸门实时执行，
 * 提示里那份只是提示，不是执法依据。
 *
 * 只冻结**非空**渲染：首步还没有卷宗（新工作区）时不缓存，等第一次真的有内容再冻。
 */
const onceCache = new Map()
const ONCE_MAX = 64

export function renderWorkspaceSectionOnce(record, opts = {}) {
  const sid = opts && opts.sid
  const key = sid ? `${(record && record.workspace_hash) || '-'}|${sid}` : null
  if (key && onceCache.has(key)) return onceCache.get(key)
  const text = renderWorkspaceSection(record, opts)
  if (key && text) {
    if (onceCache.size >= ONCE_MAX) onceCache.delete(onceCache.keys().next().value)
    onceCache.set(key, text)
  }
  return text
}

/** 测试/诊断用：清空冻结缓存（进程重启等价于此）。 */
export function resetWorkspaceSectionCache() {
  onceCache.clear()
}

/**
 * 快速交接：新会话是否需要注入"上次会话快照"。
 * 判据只有两条：① 存在快照；② 快照来自**别的**会话（本会话已开始就不重复注入）。
 * @param {object|null} record 卷宗记录
 * @param {string} sid 当前会话 id
 */
export function shouldInjectHandoff(record, sid) {
  const s = record && record.snapshot
  if (!s || !s.sid) return false
  return String(s.sid) !== String(sid || '')
}

/**
 * 回合结束落账：只记 FG **亲眼数得出来**的事实，不推断、不转抄。
 *   constraints← 人类明确否决过的命令（state.rejectedCmds 的键）
 *   next_action← FG 不知道，留空（宁可空，不猜）
 *   decisions  ← **已下架（2026-11-26），不再写入**。缺陷见文件头「下架声明」：
 *               它抄的是本轮人类指令首行，而指令原文本来就在会话消息里；
 *               抄出来的条目 0 条是决策、多为问句与训话。
 */
export function recordWorkspaceTurn(agent) {
  const cwd = agent && agent.session && agent.session.header && agent.session.header.cwd
  if (!cwd) return null
  // 哨兵用 `dsh-native` 而不是母版的中性值 `unknown`（`audit-writer` 用的是后者）：
  // 这里要读的是宿主缝写下的 state 文件，键必须与写方一致，否则读不到。**这是取值不是代言。**
  // 解析链仍走 `core/session.mjs::resolveSid`，不自己拼。
  const sid = resolveSid(agent, 'dsh-native')
  let state = {}
  try {
    state = loadState(statePath(sid)) || {}
  } catch {
    state = {}
  }
  const rejected = Object.keys(state.rejectedCmds || {})
  // 快速交接快照（主图 L4）：只存 FG 亲自数得出来的量，不推断"做到哪了"。
  const snapshot = {
    at: new Date().toISOString(),
    sid,
    toolCalls: Number(state.turnCalls || state.effectiveCalls || 0) || 0,
    denies: Number(state.denyCount || state.turnDenies || 0) || 0,
    kpi: Number.isFinite(state.kpi) ? state.kpi : 0,
    delegateBudget: Number.isFinite(state.delegateBudget) ? state.delegateBudget : null,
  }
  return mergeWorkspace(cwd, {
    constraints: rejected.slice(0, MAX_ITEMS),
    next_action: [],
    snapshot,
  })
}
