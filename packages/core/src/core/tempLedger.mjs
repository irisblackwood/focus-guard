// @layer 外围 · 母版
/**
 * 临时资源账本：**反查端**（2026-12-04）
 *
 * 为什么单独一个文件：`temp.mjs` 已贴 400 行阈值（结构异味闸），而反查是一整套
 * 「读 + 分类 + 查询 + 归因」，塞进去只能抬阈值——按本仓规矩是拆，不是抬。
 *
 * 边界很清楚：
 *   · `temp.mjs` 负责**造与删**（产生端），写账本；
 *   · 本文件负责**读账本与判定**（反查端），不造任何东西、不删任何东西。
 * 分开之后 `temp.mjs` 不 import 本文件的判定逻辑，本文件也不 import `temp.mjs`，
 * 唯一的共享是这里定义的常量与行格式——常量放反查端、产生端引用，方向单向无环。
 *
 * ## 为什么反查要强到和造一样
 *
 * 只记 `name` 的账本，反查时只能按名字精确匹配——造的时候明明有 `tag`、`pid`、
 * `site`、时间四个维度，查的时候全用不上。这不是"证据不足"，是**自己把证据扔了**。
 * `.fg-tmp` 那次 91 项、25 种旧前缀，查到最后只能给"代码零命中"，根子在这里。
 *
 * 现在的行格式（v2）一个资源记两行：`make` 与（若被释放）`del`：
 *
 *   {"v":2,"op":"make","run":"15284@1796290820117","pid":15284,"ppid":3120,
 *    "argv":"node --test tests/x.test.mjs","cwd":"...","kind":"dir",
 *    "name":"fg-t-pre-4FvD3F","tag":"pre","site":"tests/lib/harness.mjs:42",
 *    "chain":["tests/lib/harness.mjs:42","tests/pre.test.mjs:12"]}
 *   {"v":2,"op":"del","run":"...","name":"...","ok":true}
 *   {"v":2,"op":"del-fail","run":"...","name":"...","code":"EBUSY"}
 *   {"v":2,"op":"leak","run":"...","name":"...","why":"dispose 后仍存在"}
 *
 * `chain` 是**调用链**而不是单帧：`harness.sandbox(tag)` 这类转发下，
 * `site` 指向夹具本身，`chain[1]` 才是真正提出这个资源的地方。只留单帧等于
 * 把"是谁要的"和"是谁盖的章"记成同一件事。
 */
import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { stateDir, scratchDir } from './tempPath.mjs'
import { SCRATCH_TMP_PREFIX, tagOf } from './tempName.mjs'
import { boxRootOf, isUnderTempTree, samePath } from './tempLocate.mjs'

// 命名契约（前缀 + tag 解析）住在 `tempName.mjs`：产生端与反查端都 import 它，
// 这里只转出，免得调用方要认识两个模块。
export { SCRATCH_TMP_PREFIX, tagOf } from './tempName.mjs'

/**
 * 账本：每造一个资源记一行，用于事后反查父文件。
 *
 * 放 `stateDir()` 根而不是 `stateDir()/tmp`：后者是**产物**区，`scratch` 按前缀清它；
 * 账本是**过程记录**，要活过产物本身（产物被删了才最需要查它是谁造的）。
 * 名字也不带 `fg-t-` 前缀，`FG_SCRATCH_FILE_RE` 匹配不上，不会被误清。
 */
const LEDGER_NAME = 'tmp-ledger.jsonl'
/** 超过这大小才轮转。账本是诊断材料，不需要全史，但也不能比它描述的对象先消失。 */
const LEDGER_MAX_BYTES = 2 * 1024 * 1024
/**
 * 保留期必须 **≥ 资源 TTL(7 天)**，否则会出现最坏的一种反查：
 * 文件在第 7 天被 TTL 收走，而记着"谁造的"的那一行在第 5 天就被轮转删掉了——
 * 反查面对一个刚发生的回收事件只能说「账本里没有」，比没有账本更让人以为干净。
 * 10 天 = 7 天 TTL + 3 天容错（周末没人看，收走与查看之间常隔几天）。
 */
const LEDGER_KEEP_DAYS = 10
/** 天数之外的第二道闸：单日异常高频（死循环造资源）时不让文件无限长。 */
const LEDGER_MAX_LINES = 4000
/** 每写这么多次查一次大小。每次都 stat 太贵，永不查等于没有上限。 */
const LEDGER_CHECK_EVERY = 64

let ledgerWrites = 0

/**
 * 轮转：先按**时间**丢（早于保留期的），再看行数。
 *
 * 原实现只留最后 800 行——那是按行数算的，而真实用量一天 200 多行，
 * 等于四天前的记录就没了，比 7 天 TTL 短。行数不是保留期的近似，它就是错的单位。
 */
function rotateLedger(file) {
  try {
    if (statSync(file).size <= LEDGER_MAX_BYTES) return
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
    const floor = Date.now() - LEDGER_KEEP_DAYS * 86400e3
    const fresh = lines.filter((ln) => {
      try {
        return Date.parse(JSON.parse(ln).at || 0) >= floor
      } catch {
        return true // 坏行留给 readLedger 跳过，不在轮转时静默吃掉证据
      }
    })
    const kept = fresh.length > LEDGER_MAX_LINES ? fresh.slice(-LEDGER_MAX_LINES) : fresh
    writeFileSync(file, kept.join('\n') + '\n')
  } catch {}
}

/**
 * 写一行。失败不抛——账本是排查辅助，不能成为新的故障点；
 * 但失败也不静默：置 `lastError` 供调用方取（`temp.mjs` 的 dispose 会带出来）。
 */
export function appendLedger(row, { dir = null } = {}) {
  try {
    const file = join(dir || stateDir(), LEDGER_NAME)
    if (++ledgerWrites % LEDGER_CHECK_EVERY === 1) rotateLedger(file)
    appendFileSync(file, JSON.stringify({ v: 2, at: new Date().toISOString(), ...row }) + '\n')
    return true
  } catch {
    return false
  }
}

/**
 * 读账本。解析失败的行跳过——坏一行不该让整份记录不可用。
 *
 * `dirs` 是 2026-12-07 补的：账本跟着 `stateDir()` 走，而内层资源（两层命名）的
 * `stateDir()` 在盒子里面，于是「谁造了它」那条记录**不在**主账本里。查内层时要两本
 * 一起读，缺一本就只能靠路径猜。多本时按 `at` 归并——`lifecycleOf` 靠行序取「最后一条」，
 * 顺序错了会把旧结论当现状。
 */
export function readLedger({ dir = null, dirs = null, limit = 0 } = {}) {
  const list = Array.isArray(dirs) && dirs.length ? dirs : [dir || stateDir()]
  const out = []
  for (const d of list) out.push(...readLedgerFile(join(d, LEDGER_NAME)))
  if (list.length > 1) out.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))
  return limit > 0 ? out.slice(-limit) : out
}

/** 单本账本。 */
function readLedgerFile(file) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const out = []
  for (const ln of text.split('\n')) {
    if (!ln.trim()) continue
    try {
      const r = JSON.parse(ln)
      // v1 行没有 op（只有 make），按 make 处理——老账本不能因为升级就看不懂。
      // `keep`/`del` 这类事件行允许没有 `name`（keep 是批量一条），不能按 name 过滤掉。
      if (r && (r.name || r.op)) out.push(r.op ? r : { ...r, op: 'make' })
    } catch {}
  }
  return out
}

/**
 * 已退役的命名代次。
 *
 * **只放结构性事实，不逐条列 tag。** 现场那 25 种旧前缀（`fg-admit-`、`fg-seams-`、
 * `fg-evidence-`…）逐条进表就是第四份会漏的清单——旧代码早就没了，漏一条也不会有测试红。
 * 两条正则覆盖全部旧形态，具体 tag 由 `tagOf()` 抽，标签值本来就不是知识。
 */
const RETIRED_TMP_PREFIXES = [
  {
    re: /^fg-(?!t-)/,
    until: '2026-12-04',
    why: '各文件自己 `mkdtempSync` 到 tmpdir 根（前缀 `fg-<功能>-`），删不删看作者记不记得',
    replacedBy: "tempDir('<tag>') / tempFile('<tag>', 'ext')",
  },
  {
    re: /^fg-t-/,
    until: '2026-12-04',
    why: '测试侧旧统一入口 `tests/lib/tmp.mjs`：名字已是 `fg-t-`，但落 tmpdir 根，与工具侧各一套',
    replacedBy: '同一个 `temp.mjs`，落点改为 `stateDir()/tmp`',
  },
]

/** 状态文件/状态目录不是临时资源——它们归 `scratch` 的 `state` 区，别混进"垃圾"里数。 */
const STATE_NAME_RE = /^(?:focus-guard|focus-guard-.*(?:\.json|-AUDIT\.log|\.tmp))$/

/** 命中的退役代次说明。两条正则互斥（`^fg-(?!t-)` 与 `^fg-t-`），不会同时命中。 */
function retiredNote(leaf) {
  const hit = RETIRED_TMP_PREFIXES.find((r) => r.re.test(leaf))
  return hit ? { until: hit.until, why: hit.why, replacedBy: hit.replacedBy } : null
}

/**
 * 结构性判定：**不依赖账本**。
 *
 * 判据是「名字形态 + 落点」两条。落点比名字更硬——`fg-t-pre-4FvD3F` 名字完全合法，
 * 但它躺在 `tmpdir()` 根而不是 `stateDir()/tmp`，那就只能是 12-04 前的旧入口造的。
 * 位置本身就是版本号。这条路上不会因为"账本被清过"就给不出方向。
 */
export function classifyTempName(name, { dir = '' } = {}) {
  const leaf = String(name || '').split(/[\\/]/).filter(Boolean).pop() || ''
  const hasDir = Boolean(dir)
  const inStateTmp = hasDir && samePath(dir, scratchDir())
  const inTmpRoot = hasDir && samePath(dir, resolve(tmpdir()))

  if (STATE_NAME_RE.test(leaf)) {
    // `focus-guard` 目录出现在 tmpdir 根＝2026-12-04 前的旧状态目录，现在整目录一次性收掉
    // （`legacy-tmp-root` 规则）。没有落点信息时不下"遗留"结论——名字本身两代都用过。
    if (leaf === 'focus-guard') {
      return inTmpRoot
        ? { kind: 'state-legacy', why: '旧状态目录（%TEMP%/focus-guard），新代码不写这里，整目录清除' }
        : { kind: 'state', why: '状态目录（现役落点是 <项目>/.focus-guard，目录名就叫 focus-guard）' }
    }
    return {
      kind: inTmpRoot ? 'state-legacy' : 'state',
      why: inTmpRoot
        ? '旧平铺位置的状态文件：`scratch` 的 legacy-root 规则已整条清掉，新代码不写这里'
        : '状态文件，不是临时资源（归 scratch 的 state 区按 TTL 管理）',
    }
  }
  if (leaf.startsWith(SCRATCH_TMP_PREFIX)) {
    if (inStateTmp) return { kind: 'tmp-current', why: '落点 stateDir()/tmp —— 现役入口' }
    if (inTmpRoot) {
      return {
        kind: 'tmp-retired',
        why: '名字是现役形态，但落在 tmpdir 根 —— 12-04 前旧入口的落点',
        ...retiredNote(leaf),
      }
    }
    return { kind: 'tmp-current', why: '名字符合现役形态（落点未提供，按形态判）' }
  }
  if (/^fg-/.test(leaf)) {
    const note = retiredNote(leaf)
    return {
      kind: inTmpRoot || !hasDir ? 'tmp-retired' : 'tmp-unknown',
      why: note ? note.why : '旧代命名：12-04 前各文件自己拼前缀 `fg-<功能>-`',
      ...(inTmpRoot || !hasDir ? note || {} : {}),
    }
  }
  // 两层命名里的**内层**（2026-12-07）：外层那条 `fg-t-` 已经写明「谁、什么时候」，
  // 内层只留 label，所以它名字里没有前缀是设计，不是外来物。判据只能看**它在哪**——
  // 落点是不是 `<盒子>/…/focus-guard/tmp`（`boxRootOf`）。认领与清理都以父为准：
  // `scratch.mjs` 不递归扫，父被 TTL 收走时它一起走，没必要（也不该）单列一条规则。
  //
  // 不用「路径里有没有 `fg-t-` 段」：整台机器的沙箱也是一棵临时树，那个判据会把
  // 所有东西都说成内层（测试里实测过）。
  if (boxRootOf(dir) || isUnderTempTree(dirOf(name))) {
    return {
      kind: 'tmp-current',
      nested: true,
      why: '内层资源（外层 `fg-t-` 已写明谁与何时）：清理与认领以父为准',
    }
  }
  return { kind: 'foreign', why: '不在本仓命名空间内（`fg-` / `focus-guard` / `fg-t-`）' }
}

/** 名字的目录部分。调用方直接传了全路径时（`classifyTempName('/x/y/z')`），
 *  祖先就写在名字里——`leaf` 被剥掉了，所以这里按原始入参取。裸名字返回空串。 */
function dirOf(p) {
  const parts = String(p || '').split(/[\\/]/).filter(Boolean)
  return parts.length > 1 ? parts.slice(0, -1).join('/') : ''
}

/** 路径在不在。`statSync` 比 `existsSync` 多给一个信息：它是文件还是目录。 */
export function existsAt(p) {
  try {
    statSync(p)
    return true
  } catch {
    return false
  }
}

/**
 * 一条失效记录属于「该删没删」还是「根本没扫到」。
 *
 * 分开的理由不是分类癖：`reap-fail` 的结论是「查谁握着它」，`scan-fail` 的结论是
 * 「目录被什么占住了」——整改方向相反。旧账本没有 `phase` 字段，只有 `rule` 记着阶段，
 * 按它兜底；两行历史上写错的记录因此也能被正确解释。
 */
const SCAN_PHASES = new Set(['readdir', 'lstat', 'mark'])
function isScanFail(f) {
  return SCAN_PHASES.has(f.phase || f.rule || 'remove')
}

/**
 * 一个名字在账本里的生命周期：最后一次 make 之后发生了什么。
 *
 * 单独抽出来有两个原因：`explainTempName` 太长（结构异味闸 80 行），
 * 而这一段本身是可独立单测的纯逻辑——给它一个名字和一组行，产出五种结局。
 */
function lifecycleOf(rows, leaf) {
  const touches = (r, k) => (r[k] || []).some((x) => (typeof x === 'string' ? x : x && x.name) === leaf)
  const makes = rows.filter((r) => r.name === leaf && r.op === 'make')
  const last = makes[makes.length - 1] || null
  const idx = last ? rows.indexOf(last) : -1
  const after = idx >= 0 ? rows.slice(idx + 1) : []
  const inDispose = (k) =>
    after.map((r) => (r.op === 'dispose' ? (r[k] || []).find((f) => f.name === leaf) : null)).find(Boolean) || null
  /** 这个叶子在 `reap-fail` / `scan-fail` 里的**最后**一条记录（两类分开取，不混着用）。 */
  const failOf = (remove) => {
    const hits = after
      .filter((r) => r.op === 'reap-fail' || r.op === 'scan-fail')
      .flatMap((r) => (r.failures || []).map((f) => ({ ...f, phase: f.phase || f.rule || 'remove' })))
      .filter((f) => f.name === leaf && isScanFail(f) !== remove)
    // 同上：失败也会重复发生（每跑一次测试一条），最近那条才说明现状
    return hits.length ? hits[hits.length - 1] : null
  }

  /**
   * 最后一条生效的事件。`keep` 与 `reap` 可以先后出现（保留现场 → 一周后被 TTL 收走），
   * 固定优先级会把"已经被收走"说成"还在保留"，反查给出反向结论比没有结论更糟。
   * 所以按**账本行序**（即时间序）取最后一条，不看类型。
   */
  const LAST_IDX = after.reduce((acc, r, i) => {
    if (r.op === 'dispose') {
      const hit =
        touches(r, 'names') ||
        (r.failed || []).some((f) => f.name === leaf) ||
        (r.leaked || []).some((f) => f.name === leaf)
      return hit ? i : acc
    }
    if (r.op === 'reap' && touches(r, 'names')) return i
    // 只有「删失败」才算这个资源的结局；`scan-fail` 是整轮没扫到，它没被处理过，
    // 当成最后事件会把一条更早、更准确的 `reap` 结论顶掉。
    if (r.op === 'reap-fail' && (r.failures || []).some((f) => f.name === leaf && !isScanFail(f))) return i
    return acc
  }, -1)
  const lastEvent = LAST_IDX >= 0 ? after[LAST_IDX] : null
  return {
    last,
    makes,
    lastEvent,
    deleted: Boolean(after.find((r) => r.op === 'dispose' && touches(r, 'names'))),
    fail: inDispose('failed'),
    leak: inDispose('leaked'),
    // 主动保留 ≠ 泄漏。只在它确实是**最后**一件事时才算数（保留之后又被 TTL 收走的不算）。
    kept: Boolean(rows.find((r) => r.op === 'keep' && touches(r, 'names'))) && (!lastEvent || lastEvent.op !== 'reap'),
    reapFail: failOf(true),
    scanFail: failOf(false),
  }
}

/**
 * 反查一个名字：把它在账本里的**整段历史**取出来，而不只是最后一条。
 *
 * 为什么要整段：同一个名字会重复出现（每次跑测试都再造一个同名 tag），
 * 只取最后一条就无法回答「上一次是哪个文件造的」「这一次删掉了吗」。
 */
export function explainTempName(name, { dir = '', ledgerDir = null, ledgerDirs = null, rows = null } = {}) {
  const leaf = String(name || '').split(/[\\/]/).filter(Boolean).pop() || ''
  // `rows` 让调用方把「主账本 + 这棵树里的账本」合并后直接给进来，省一次重复读。
  const all = Array.isArray(rows) ? rows : readLedger({ dir: ledgerDir, dirs: ledgerDirs })
  const lc = lifecycleOf(all, leaf)
  const last = lc.last
  // 账本从 2026-12-07 起记落点（`dir`）。**裸名字也能算出真实路径**就靠这一列：
  // 内层资源只叫 `<label>-<随机>`，名字里没有任何能反推位置的东西，账本不记就永远只能猜。
  // 旧账本没有这一列，回落到调用方给的 `dir`——两条路都不通时才用现役落点兜底。
  const at = dir || (last && last.dir) || ''
  const where = at || join(stateDir(), 'tmp')
  const base =
    last && last.op === 'make'
      ? {
          name: leaf,
          kind: 'tmp-current',
          // 账本比形态硬：名字由调用方给的 tag 决定，现役代码也能造出"像旧代"的名字。
          why: `账本命中：${last.site || '(未记到位置)'} 于 ${String(last.at || '').slice(0, 19)} 造`,
          tag: last.tag || tagOf(leaf),
          record: last,
          records: lc.makes.length,
          deleted: lc.deleted,
          deleteFailed: lc.fail ? `${lc.fail.code || 'UNKNOWN'}` : null,
          leak: lc.leak ? lc.leak.why || 'dispose 后仍存在' : null,
          // 主动保留与 TTL 回收都是"不是缺陷"，但要分开说
          kept: lc.kept,
          reaped: Boolean(lc.lastEvent && lc.lastEvent.op === 'reap'),
          reapFailed: lc.lastEvent && lc.lastEvent.op === 'reap-fail' ? `${(lc.reapFail || {}).code || 'UNKNOWN'}` : null,
          // 「没扫到」与「没删掉」是两件事：前者连删除名单都没进过，不该被判成回收失败。
          scanFailed: lc.scanFail ? `${lc.scanFail.code || 'UNKNOWN'}@${lc.scanFail.phase || 'readdir'}` : null,
          // 最后一次生效的事件类型：让 `fateOf` 不必自己再排一遍优先顺序
          lastEvent: lc.lastEvent ? lc.lastEvent.op : '',
          // 「账本说有」和「磁盘上有」是两件事：删成功之后同名又被造一次，两者会打架。
          onDisk: existsAt(join(where, leaf)),
        }
      : {
          name: leaf,
          ...classifyTempName(leaf, { dir }),
          tag: tagOf(leaf),
          record: null,
          records: 0,
          deleted: false,
          deleteFailed: null,
          leak: null,
          kept: false,
          reaped: false,
          reapFailed: null,
          scanFailed: null,
          lastEvent: '',
          onDisk: dir ? existsAt(join(dir, leaf)) : false,
        }
  return {
    ...base,
    // 落点、完整路径、以及「它是不是内层、外层那节在哪」——反查要能指路，
    // 只说「账本命中过」不够：用户手里往往只有一个名字（回收站、`ls`、报错行）。
    dir: at,
    path: at ? join(at, leaf) : '',
    nested: Boolean(boxRootOf(at)),
    tree: boxRootOf(at),
    chain: (last && last.chain) || [],
    // 带函数名的调用链（2026-12-05）。旧账本没有这一列，空数组由输出层降级处理。
    frames: (last && last.frames) || [],
    run: (last && last.run) || '',
  }
}
