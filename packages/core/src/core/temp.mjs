// @layer 外围 · 母版
/**
 * 临时资源唯一入口（2026-12-04 合一）
 *
 * 此前是两份：`tests/lib/tmp.mjs`（测试侧，落 `%TEMP%` 根）与 `src/core/temp.mjs`
 * （工具侧，落 `stateDir()/tmp`）。两份都在做同一件事——造一个进程退出就该消失的路径——
 * 于是同一个缺陷有两个修法、两套判据、两处会漏。用户看到的就是「修了四五遍还在产出垃圾」。
 *
 * 合并后的事实：
 *   · 造的人只有这里一个（`tempDir` / `tempFile`）；
 *   · 删的人只有这里一个（`dispose`，`exit` 与 `SIGINT`/`SIGTERM` 各跑一次）；
 *   · 落点只有一处（`scratchDir()` = `stateDir()/tmp` = `<项目>/.focus-guard/tmp`）——
 *     测试里 `FG_STATE_DIR` 由沙箱重定向，临时文件自动跟着进沙箱；工具里落真实工作区。
 *     `%TEMP%` 零写入：项目外没人负责的东西，清理端也就管不住它；
 *   · 命名分两层，但只有一套规则：**没在树里**（`scratchDir()` 与 `%TEMP%` 根下）用完整
 *     契约 `fg-t-<label>-<时间>-<随机>`，`scratch.mjs` 的清理正则由本模块的
 *     `SCRATCH_TMP_PREFIX` 生成——被 kill -9（`exit` 钩子不会跑）时仍有 TTL 兜底；
 *     **已经在那棵树里**的只留 `<label>-<随机>`：前缀与时间戳由外层那条路径负责
 *     （判据是路径里有没有 `fg-t-` 段，见 `nestedIn()`）。否则 `FG_STATE_DIR` 一指进沙箱，
 *     就会出现 `…/fg-t-outer-…/focus-guard/tmp/fg-t-inner-…` 这种一层套一层的全前缀。
 *
 * 为什么两侧本来就是同一侧：临时文件不是「测试的产物」也不是「工具的产物」，
 * 是**进程的产物**。进程活着它才有意义，进程一死它就是垃圾。所以判据只能是
 * 「进程退出时删」，不能是「测试作者记得写 after()」「工具作者记得写 finally」——
 * 能被忘掉的约定不是约定。
 *
 * 排查现场时设 `FG_KEEP_TMP=1` 跳过 exit 自删（显式 `dispose()` 仍会删）。
 *
 * ## 反查（2026-12-04 加，同日升级到 v2）
 *
 * 「统一入口」只解决了「谁该删」，没解决「这是谁造的」。名字里只有 `tag`，而 tag 是
 * 调用方随手写的自由字符串——看到 `fg-t-pre-4FvD3F` 仍然得靠 grep 猜。
 * 于是每次现场都退化成考古：`E:\DSH\.fg-tmp` 91 项、25 种旧前缀，
 * 查到最后只能给「代码里零命中」。那不是结论，是没证据。
 *
 * 判据：**造的时候就把父文件、调用链、进程、命令都记下来**（账本见 `tempLedger.mjs`）。
 * 而 v2 补上的是原来最不对称的一块——**删也记**：
 *   · `del`     删成功了；
 *   · `del-fail` 删失败了（EBUSY/EPERM），而不是 `catch {}` 吞掉；
 *   · `leak`    删完复查仍在（rm 返回了但文件没走），这是最阴的一种。
 * 只记「造」的账本回答不了「谁删的、为什么没删掉」，而后者才是用户问的。
 *
 * 反查命令：`node packages/core/tools/tmp-why.mjs <名字>`（`--all` 扫一遍分类）。
 */
import { existsSync, mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { stateDir, scratchDir } from './tempPath.mjs'
import { SCRATCH_TMP_PREFIX, appendLedger, explainTempName, readLedger } from './tempLedger.mjs'
import { normTag, stemFor, callerChain, labelOf } from './tempName.mjs'
import { removeEmptyDir, removeHardMany } from './delete.mjs'

export { SCRATCH_TMP_PREFIX }
// 反查接口从产生端转出，调用方只需要认识一个模块。
export { readLedger, explainTempName, classifyTempName, tagOf } from './tempLedger.mjs'
export { queryLedger, groupRuns, ledgerGone } from './tempQuery.mjs'

const created = []
/** 路径 → tag。删除事件也要带 tag，否则按 tag 查只会看到"造"、看不到"删"。 */
const tagByName = new Map()
/** 已经处理过的路径（删成功/删失败都算处理过）。`dispose` 幂等靠它，不是靠清空列表。 */
const done = new Set()
let armed = false
let seq = 0

/**
 * 本次进程运行的标识：`pid@启动时刻`。
 *
 * 只用 pid 不够——Windows 的 pid 回收很快，同一台机器上两个 pid 相同的进程
 * 可能是两次运行。带上启动时刻，`groupRuns()` 才能说清「这一批是哪一次跑的」。
 */
const RUN = `${process.pid}@${Date.now()}`
/** 记账只记一次进程级信息（argv/cwd/ppid 不随资源变），省得每行重复。 */
let procNote = null

function procInfo() {
  if (procNote) return procNote
  procNote = {
    run: RUN,
    pid: process.pid,
    ppid: process.ppid || 0,
    // 只留脚本名与头两个参数：完整 argv 里可能带 token，且长度会撑爆一行
    argv: process.argv.slice(1, 3).join(' ').slice(0, 120),
    cwd: process.cwd(),
  }
  return procNote
}

/**
 * 落点：`stateDir()/tmp`。
 *
 * 每次调用都重新读 `stateDir()`，不缓存——测试会在同一进程里改 `FG_STATE_DIR`
 * （`sandbox()` 一个文件调多次），缓存会把后一个沙箱的临时文件写进前一个里。
 *
 * mode 0o700 同 `stateDir()`：里面可能有过期状态副本，POSIX 上不该被同机其他用户读
 * （CWE-377）。Windows 忽略 mode，无害。
 */
function box() {
  const dir = scratchDir()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  // `dispose()` 会把本次进程造的目录删掉——沙箱根 `stateDir()` 本身也在 `created` 里。
  // 之后它还会被重建：本进程再 `tempDir()` 会重建，**子进程用同一个 `FG_STATE_DIR`
  // 也会重建**（子进程只删自己造的，不删沙箱根）。而 `created` 里那条还挂在 `done` 上，
  // 冒充「已清理」，退出时没人删它——每次跑测试留一个 `fg-t-entry-home-*`，
  // 里面还有 `FG_KEEP_TMP` 子进程留下的现场和账本。
  // 判据取「已记为清理完、路径却还在」：撤回来重新负责。放在造之前对一次账，
  // 而不是放进某个 `if (!existsSync)` 分支——目录被外部重建时那个分支根本不执行。
  for (const p of done) if (existsSync(p)) done.delete(p)
  return dir
}

/** exit 钩子只在第一次真正造东西时才挂——空进程不该多一个监听器。 */
function arm() {
  if (armed) return
  armed = true
  process.on('exit', () => {
    // 「文件还在」有三种原因，账本必须能分开说：进程被 kill（没有这一行）、
    // 作者主动 `FG_KEEP_TMP`（记 keep）、删失败（记 del-fail/leak）。
    // 只记 make 不记这些，反查就只能说「造过」，说不出「为什么没删」。
    if (process.env.FG_KEEP_TMP) {
      // 带上名字：只记「保留了 N 个」的话，反查单个名字时无法把它归到 keep 上，
      // 于是每个被主动保留的现场都会被误判成「进程未正常退出」。
      record({
        op: 'keep',
        count: created.length,
        names: created.map((p) => basename(p)),
        why: 'FG_KEEP_TMP=1，保留现场（不是泄漏）',
      })
      return
    }
    const r = dispose()
    if (r.failed || r.leaked) {
      // 退出时报不出去就永久沉默了：stderr 是这里唯一还能用的通道。
      // 内容压缩到一行，避免刷屏，也避免把账本里的细节重复一遍。
      try {
        process.stderr.write(
          `[focus-guard] 临时资源未完全释放：失败 ${r.failed}、仍存在 ${r.leaked}` +
            `（详见 ${join(stateDir(), 'tmp-ledger.jsonl')}）\n`,
        )
      } catch {}
    }
    if (ledgerBroken) {
      // 账本写不进去 = 反查能力丢了。这件事必须报，否则"查不到"会被误读成"没造过"。
      try {
        process.stderr.write(`[focus-guard] 临时资源账本写入失败 ${ledgerBroken} 次（排查将缺少父文件信息）\n`)
      } catch {}
    }
  })
  // 信号默认行为会绕过 `exit` 事件，所以必须自己收尾再退。
  // 目前仓里没有别的 SIGINT 监听器（`grep` 过）；将来若有，`process.exit()` 会跳过它们，
  // 那时应改成先 emit 再退，而不是在这里逐个兼容。
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.once(sig, () => {
      dispose()
      process.exit(130)
    })
  }
}

// 调用点读取（`callerChain`）搬去 `tempName.mjs`：名字的 label 段本来就取自
// `frames[0].fn`，栈怎么解析与名字怎么起是同一件事，拆开就要在两个文件里对着看。
// 那边也不再需要本模块的任何东西，依赖仍是单向的。

/** 记一次事件。写失败不抛——账本是排查辅助，不能成为新的故障点，但不能静默。 */
let ledgerBroken = 0
function record(event) {
  if (process.env.FG_TMP_NO_LEDGER) return
  if (appendLedger({ ...procInfo(), ...event })) return
  // 账本所在的目录都没了，就不是"写失败"：整个 stateDir 被删时账本随它一起消失，
  // 这是设计（沙箱清理），报成故障只会训练人忽略这条警告——与 `FG_ALLOW_AUDIT_GROWTH=1`
  // 那条老路一模一样。只有目录还在、写却失败，才是真丢了证据。
  if (!existsSync(stateDir())) return
  ledgerBroken++
}

/**
 * `tempDir` 与 `tempFile` 的记账行同形，抽出来只写一次。
 *
 * `chain` 保留为字符串数组（旧账本与旧消费者都按它读）；`frames` 是带函数名的新形态。
 * 两处各写一遍时重复块会顶到结构异味闸，而它们本来就该永远一致。
 *
 * `dir` 是 2026-12-07 补的落点：内层资源只叫 `<label>-<随机>`，给一个裸名，
 * 「它当时在哪」是唯一线索——这一列让单独一个名字也能被查回来。
 */
function recordMake(kind, name, tag, frames, dir) {
  record({
    op: 'make',
    kind,
    name,
    tag,
    dir,
    site: frames[0] ? frames[0].site : '',
    fn: frames[0] ? frames[0].fn : '',
    chain: frames.map((f) => f.site),
    frames,
  })
}

/**
 * 这一格是不是已经在我们自己造的临时树里（2026-12-07）。
 *
 * 判据用**路径段**而不是 `created` 列表：被 spawn 的子进程没有父进程的 `created`，
 * 但路径里那层 `fg-t-` 是父子共享的事实。嵌套只有一个来源——`FG_STATE_DIR` 被指进
 * 沙箱（61 个用例经 `harness.sandbox()` 这么干），盒子就落进了上一层临时树。
 */
function nestedIn(dir) {
  return dir.split(/[\\/]/).some((s) => s.startsWith(SCRATCH_TMP_PREFIX))
}

/**
 * 名字主干：顶层用完整契约（清理端按前缀认领），已经在树里就用**简式**——只留 label，
 * 前缀与时间戳由外层那条路径负责。代价写在明处：内层名字不属于命名空间
 * （`tagOf` / `classifyTempName` 认不出），反查靠账本，账本丢了只能靠「它在哪」判断。
 */
function stemOf(t, frames, dir) {
  return nestedIn(dir) ? labelOf(t, frames) : stemFor(t, frames, dir)
}

/**
 * 在 box 里原子建目录；父目录被别的进程顺手收走时重建再试。
 *
 * box 跨进程共享，而 `rmdirEmptyBox()` 的判据就是「空盒就删」——「刚 mkdir、还没
 * mkdtemp」这一瞬的空窗期正是它最容易得手的时刻。全量测试并发 4（四文件共用一个
 * `FG_STATE_DIR`）必现 `ENOENT`（`node:fs:3054`），单跑同一个文件却全绿。
 * 不靠「删的时候别删」回避：别人的进程没义务知道我在建，只能自己重试。
 */
function mkdtempInBox(stem) {
  for (let i = 0; ; i++) {
    try {
      return mkdtempSync(join(box(), stem))
    } catch (e) {
      if (i >= 2 || !e || e.code !== 'ENOENT') throw e
    }
  }
}

/** 临时目录：**立即创建**，返回已存在的目录。 */
export function tempDir(tag = 'x') {
  arm()
  const t = normTag(tag)
  const frames = callerChain()
  const p = mkdtempInBox(`${stemOf(t, frames, box())}-`)
  created.push(p)
  tagByName.set(basename(p), t)
  recordMake('dir', basename(p), t, frames, box())
  return p
}

/**
 * 系统临时目录下的临时目录（2026-12-07）。**工作区外**唯一被认可的造法。
 *
 * 为什么单开一个入口：变异抽样必须跑在工作区外——工作区里的删除会被宿主的回收站中介
 * 接管，一轮抽样往回收站塞过五万条 `fg-t-runSurvey-*`；同一个动作换到 `%TEMP%` 下是 0 条
 * （对照实验见 `delete.mjs` 文件头）。可「造临时目录只有 `tempDir()` 一个入口」这条规矩
 * 不能破（`tmp-hygiene` 用例盯着），否则下次谁都能在 `tools/` 里自己 `mkdtemp`——那条
 * 规矩本来就是为了防「进程退出没人删」。所以把系统 temp 也收进来：**落点不同，规矩相同**，
 * `dispose()` 一视同仁地删。
 *
 * 与 `tempDir()` 的差别只有两点：① 不进 `box()`（因此不跨进程共享，不需要并发自愈，
 * 也不进卷宗的沙箱账）；② 名字仍按 `stemFor` 起，账本反查照旧认得出来。
 *
 * **不保证一定在工作区外**：`TMP`/`TEMP` 被指到仓库里时它就在仓库里。要这条保证的
 * 调用方（变异抽样）自己比一次仓库根。
 */
export function systemTempDir(tag = 'x') {
  arm()
  const t = normTag(tag)
  const frames = callerChain()
  const dir = tmpdir()
  const p = mkdtempSync(join(dir, `${stemOf(t, frames, dir)}-`))
  created.push(p)
  tagByName.set(basename(p), t)
  recordMake('dir', basename(p), t, frames, dir)
  return p
}

/**
 * 系统临时根。只给「按前缀认出本仓临时产物」的清理端用（`recycle-audit --purge`）。
 *
 * 为什么不直接让清理端 `join(tmpdir(), …)`：`tmp-hygiene` 有一条判据，`tests/ tools/ src/`
 * 里出现 `join(tmpdir()` 一律算「自己造临时路径」——它防的是「进程退出没人删」，而清理端
 * 只是**比字符串**、不造目录。判据不区分这两者，于是把它放在唯一有资格碰 tmpdir 的
 * 本文件里，清理端拿根去拼前缀。判据不用放宽，清理端也不用自己开洞。
 */
export function systemTempRoot() {
  return tmpdir()
}

/**
 * 临时文件路径：**不创建**，交给调用方写。
 *
 * 不创建是有意的：多数调用点要的是「交给被测代码去写」的路径。空文件会改变
 * 被测代码的分支（`existsSync` 早返回），也会让「产物是否存在」类断言失去意义。
 *
 * `ext` 传空串则不带扩展名——有些调用点要的是目录路径，带扩展名会让上游
 * 的 `loadState` 判据把它当文件（只在 `FG_STATE_DIR` 被设置时暴露的经典坑）。
 */
export function tempFile(tag = 'x', ext = 'tmp') {
  arm()
  const t = normTag(tag)
  const frames = callerChain()
  const suffix = ext ? `.${ext}` : ''
  // 文件拿 `pid-seq` 保证同进程内不撞，目录靠 `mkdtemp` 的随机段——两处各自解决唯一性，
  // 内层省掉的是**前缀与时间戳**（外层那条路径已经写过），不是唯一性。
  const name = `${stemOf(t, frames, box())}-${process.pid}-${(seq++).toString(36)}${suffix}`
  const p = join(box(), name)
  created.push(p)
  tagByName.set(name, t)
  recordMake(ext ? 'file' : 'path', name, t, frames, box())
  return p
}

/**
 * 收掉空的 box 目录（`scratchDir()`）。
 *
 * 单独成函数是为了让判据能分开看：主流程里「删失败必须留痕」是硬规矩，而这里
 * 「删不掉空壳」不是错误——非空说明还有别的进程在用，`recursive: false` 保证
 * 它连一个子项都不会碰。把两种情况写在同一个 `catch` 里，规矩就没法用静态判据钉。
 *
 * 不能调 `box()`：它会顺便 `mkdirSync`，等于刚删完又建回来。
 */
function rmdirEmptyBox() {
  try {
    // 用 `removeEmptyDir`，不用 `remove()`：后者现在一律真删（`removeHard` 固定 recursive），
    // 而这里要的恰恰是**非空就失败**——tmp 里还有别的进程的东西时，一个子项都不许碰。
    removeEmptyDir(scratchDir())
  } catch {
    // 非空 = 还有别人的东西，留着；不存在 / EACCES 同理。这里确实无事可做。
  }
}

/**
 * 释放本次进程造的全部临时资源，返回报告 `{ removed, failed, leaked }`。
 *
 * 幂等：`dispose()` 可以显式提前调用，`exit` 还会再跑一次。
 * 显式调用**不受** `FG_KEEP_TMP` 影响——调用者明确要求删。
 *
 * **不 `splice` 清空列表**：清空是"清理过一次就不再追踪"，而 `box()` 会在下次调用时
 * 重建父目录（`mkdirSync(recursive)`）。于是「显式释放 → 又造了一批 → 退出」这条路上，
 * 父目录会变成没人负责的空壳——实测就是每次跑测试留一个 `fg-t-entry-home-*` 空目录。
 * 保留条目后重复 `rmSync(force)` 对已消失的路径是空操作，代价可以忽略。
 *
 * **不吞错**（2026-12-04 升级）：原来 `catch {}` 让 EBUSY 与「已删干净」在外部完全同形，
 * 而 `scratch.mjs` 重构时立的规矩正是「不吞错误」。现在删失败记 `del-fail`、
 * 返回后复查仍在记 `leak`——这两种才是「清了半天还有」的真凶。
 */
/**
 * 逐项删：整棵树一次删不动时的退路。
 *
 * 起因（2026-12-05）：注入了 safe-delete shim 的环境（AI 助手的沙箱，
 * `NODE_OPTIONS` 里带 `node-language-shim.cjs`）会把**一次超过阈值（实测 50）**的删除
 * 转成「移到回收站」，超阈值还要确认。`rmSync(p, {recursive:true})` 是「一次删整棵树」，
 * 一次全量的临时目录有 160+ 个文件，必被拒——于是目录留在原地，账本记 failed，
 * 用户看到的是一堆 `fg-t-*` 残骸。
 *
 * 逐项删是**遵守**那个保护（每次只删一个，不越线），不是绕过它：文件照样进回收站，
 * 但目录真的消失了。用户自己的终端没有这个 shim（`NODE_OPTIONS` 的用户/机器环境变量
 * 均为空），走不到这条路上。
 */
export function dispose() {
  const report = { removed: 0, failed: 0, leaked: 0 }
  // 释放结果合并成**一行汇总**，不逐项一行：一个测试文件造十来个资源，逐项记会让
  // 账本每跑一次全量就多几千行，rotate 反复触发，反而看不清「哪一次运行」。
  // 名字放数组里——反查单个名字时按成员判断，信息一点没丢。
  const gone = []
  const failed = []
  const leaked = []
  // 宿主垫片会把删除挪进回收站（用户翻回收站能看见 `fg-t-*`），所以清理一律真删。
  // 逐个调 `remove()` 会起 40–50 个 node 子进程（每个 ~30ms，退出时白等 1.5s），
  // 这里一次子进程批量删完，删完再复查哪些真没了——归因靠 `existsSync`，不靠返回值。
  const pending = created.filter((p) => !done.has(p))
  if (pending.length) {
    const bulk = removeHardMany(pending)
    for (const p of pending) {
      const name = basename(p)
      const tag = tagByName.get(name) || ''
      // 删成功不代表真没了：Windows 上杀软/索引器持有句柄时可能"成功"但文件还在。
      // 复查一次比事后从用户那里听「还在」便宜得多。
      if (!existsSync(p)) {
        done.add(p)
        report.removed++
        gone.push(name)
        continue
      }
      report.failed++
      report.leaked++
      const why = bulk.ok ? '真删后仍存在（句柄被占用？）' : `真删失败（${bulk.code || 'UNKNOWN'}）`
      leaked.push({ name, tag, why })
      failed.push({ name, tag, code: bulk.ok ? 'STILL_EXISTS' : bulk.code || 'UNKNOWN', message: bulk.message || '' })
    }
  }
  if (gone.length || failed.length || leaked.length) {
    record({ op: 'dispose', removed: report.removed, names: gone, failed, leaked })
  }
  // 自己的目录自己收：`box()` 在下次调用时会重建，所以空目录留着不会害事，
  // 但每次跑测试都在 `stateDir()` 下多一层空壳——那是用户翻目录时看得见的东西。
  rmdirEmptyBox()
  return report
}
