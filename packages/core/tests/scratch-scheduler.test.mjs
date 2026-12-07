// FocusGuard · 临时资源统一调度
//
// 锁的是算法的每一层，而不是某次事故的字面症状：
//   ① `planRule` 纯函数——TTL / 上限 / 年龄下界 / 自我保护，不碰文件系统
//   ② `sweep` 端到端——类型不符跳过、目录连带内容删、失败进 failures 而不是消失
//   ③ 单一调度点——`recursive` 删除只许出现在 `scratch.mjs`
//
// 为什么这一条闸门重要：这套逻辑此前三种失效（旧平铺位置误删 / 测试产物从不被清 /
// 目录整类漏清）全部是「判据与真实命名对不上」，而每次只补一条正则。
// 有这组断言之后，改判据必须同时说清「谁还在范围内」，不能靠加一条正则蒙过去。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, utimesSync, readdirSync, readFileSync, existsSync } from "node:fs"
import { join } from 'node:path'
import {
  planRule,
  sweep,
  scratchAlert,
  ZONES,
  EVICT_FLOOR_MS,
  FG_SCRATCH_FILE_RE,
  FG_SCRATCH_DIR_RE,
  FG_SCRATCH_PATH_RE,
} from '../src/core/scratch.mjs'
import { tempDir, tempFile, readLedger, SCRATCH_TMP_PREFIX } from '../src/core/temp.mjs'
import { remove } from "../src/core/delete.mjs"
import { contractLayer } from './lib/harness.mjs'

/** 目录树里所有 .mjs 的绝对路径（不用 shell grep：跨平台引号与盘符路径都要额外处理）。 */
function walkMjs(dirUrl) {
  const out = []
  const walk = (p) => {
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const fp = join(p, e.name)
      if (e.isDirectory()) walk(fp)
      else if (e.name.endsWith('.mjs')) out.push(fp)
    }
  }
  walk(dirUrl.pathname.replace(/^\/([A-Za-z]:)/, '$1'))
  return out
}

const OLD = Date.now() - 2 * 3600e3 // 越过 EVICT_FLOOR_MS

function item(name, ageMs, kind = 'file') {
  return { path: '/x/' + name, name, mt: Date.now() - ageMs, kind }
}

/** 只跑给定规则的调度，避免扫到真实 tmpdir。 */
function sweepDir(dir, rules, now = Date.now()) {
  return sweep({ now, zones: [{ id: 't', dir: () => dir, rules }] })
}

test('规划：TTL 过期即删，不看上限', () => {
  const items = [item('a.log', 9 * 86400e3), item('b.log', 1000), item('c.log', 1000)]
  const doomed = planRule(items, { ttlMs: 7 * 86400e3, cap: 100 })
  assert.deepEqual(doomed.map((d) => d.name), ['a.log'])
  assert.equal(doomed[0].why, 'expired')
})

test('规划：超上限按 mtime 删最旧；1 小时内的一律不动（软上限）', () => {
  const items = [item('a.log', 3 * 3600e3), item('b.log', 2 * 3600e3), item('c.log', 3600e3), item('d.log', 60e3)]
  const doomed = planRule(items, { cap: 1 })
  // 4 项、cap=1 → over=3；但 d 在 1 小时内，只能删 3 个老的
  assert.deepEqual(doomed.map((d) => d.name), ['a.log', 'b.log', 'c.log'])
  assert.ok(doomed.every((d) => d.why === 'over-cap'))
  assert.equal(planRule([item('a.log', 3 * 3600e3), item('b.log', 60e3)], { cap: 1 }).length, 1, '新项不该占掉淘汰名额后再删自己')
})

test('规划：新项不占淘汰名额——over 大于老项数时也只删老的', () => {
  // 这条是**变异测试逼出来的**：前两条用例里 over 恰好等于「可删的老项数」，
  // 把 `it.mt > floor` 那行删掉照样全绿——1 小时内不删这条判据根本没被锁住。
  // 只有 over 大于老项数（cap 极小、新项又多）时，两种实现才会给出不同结果。
  const items = [item('a.log', 3 * 3600e3), item('b.log', 60e3), item('c.log', 60e3), item('d.log', 60e3)]
  const doomed = planRule(items, { cap: 0 })
  assert.deepEqual(doomed.map((d) => d.name), ['a.log'], 'over=3 但可删的只有 1 个老的，剩下的名额等它们老去')
})

test('规划：本会话状态文件豁免上限淘汰（否则会清空自己的熔断状态）', () => {  const items = [item('focus-guard-self.json', 3 * 3600e3), item('focus-guard-other.json', 2 * 3600e3)]
  const doomed = planRule(items, { cap: 1 }, Date.now(), 'focus-guard-self.json')
  assert.deepEqual(doomed.map((d) => d.name), ['focus-guard-other.json'])
  assert.equal(planRule(items, { cap: 0 }, Date.now(), 'focus-guard-self.json').length, 1, 'cap=0 也不许删自己')
})

test('调度：目录连带内容一起删，类型不符的跳过', () => {
  const dir = tempDir('sched')
  try {
    for (let i = 0; i < 4; i++) {
      const d = join(dir, `fg-t-old-${i}`)
      mkdirSync(d)
      writeFileSync(join(d, 'AUDIT.log'), 'x') // 非空：验证 recursive
      const t = new Date(OLD + i * 1000) // 递增，排序确定
      utimesSync(d, t, t) // 必须在写内容之后，否则 mtime 被覆盖
    }
    mkdirSync(join(dir, 'fg-t-fresh')) // 1 小时内 → 不删
    mkdirSync(join(dir, 'other-dir')) // 前缀不是 FG → 不删
    mkdirSync(join(dir, 'fg-looks-like-file.log')) // 名字像文件、实体是目录 → 规则类型不符，跳过

    const report = sweepDir(dir, [{ id: 'dir', kind: 'dir', re: FG_SCRATCH_DIR_RE, cap: 2 }])
    const left = readdirSync(dir)

    // 匹配 5 个（4 老 + 1 新），over = 5 - 2 = 3；新项在年龄下界内不淘汰，
    // 于是只剩 3 个老的可以删 —— 这就是「软上限」的实际形状。
    assert.equal(report.removed, 3, '4 个老目录 + 1 个新目录按 cap=2 应删 3 个老的')
    assert.deepEqual(report.failures, [], '正常删除不该有失败')
    assert.ok(!left.includes('fg-t-old-0'), '最旧的必须被删')
    assert.ok(!left.includes('fg-t-old-2'), '第 3 旧的必须被删')
    assert.ok(left.includes('fg-t-old-3'), '最新的老目录应保留')
    assert.ok(left.includes('fg-t-fresh'), '1 小时内建的不许删')
    assert.ok(left.includes('other-dir'), '前缀不是 FG 的不许删')
    assert.ok(left.includes('fg-looks-like-file.log'), '类型不符的不许删（目录规则只认目录）')
    assert.deepEqual(readdirSync(join(dir, 'fg-t-old-3')), ['AUDIT.log'], '保留下来的目录内容必须完好')
  } finally {
    remove(dir, { recursive: true, force: true })
  }
})

test('调度：无扩展名的 path 不会被目录规则遮住（类型不符要能走到下一条）', () => {
  // `tempFile(tag, '')` 造的是 `fg-t-<tag>-<pid>-<seq>`，**没有扩展名**。这个形状同时
  // 匹配目录正则；原实现只按名字取第一条规则，取了目录规则后因类型不符 `continue`，
  // 不会回退到下一条文件规则——于是这类文件永远清不掉，被 kill 一次就永久留一个。
  const dir = tempDir('path-kind')
  try {
    const stale = new Date(Date.now() - 2 * 3600e3)
    const p = join(dir, 'fg-t-shape-1234-0')
    writeFileSync(p, 'x')
    utimesSync(p, stale, stale)
    mkdirSync(join(dir, 'fg-t-shape-ABCDEF')) // 真目录：不许被 path 规则删

    const report = sweepDir(dir, [
      { id: 'dir', kind: 'dir', re: FG_SCRATCH_DIR_RE, ttlMs: 3600e3 },
      { id: 'path', kind: 'file', re: FG_SCRATCH_PATH_RE, ttlMs: 3600e3 },
    ])
    assert.equal(report.removed, 1, '只该删那个过期的 path 文件')
    assert.equal(existsSync(p), false, '无扩展名的 path 必须被清')
    assert.equal(existsSync(join(dir, 'fg-t-shape-ABCDEF')), true, '目录不该被 path 规则收走')
  } finally {
    remove(dir, { recursive: true, force: true })
  }
})

test('调度：目录不存在算跳过，真失败才进 failures', () => {
  // 不存在 = 没有东西可清，不是清理失败。此前两种都进 failures，于是新装环境首次运行
  // 必然报一条 ENOENT，把真正的 EPERM/EBUSY 埋进噪音（2026-12-04 加 tmp 区时暴露）。
  const missing = join(tempDir('gone'), 'not-there')
  const skipped = sweepDir(missing, [{ id: 'f', kind: 'file', re: FG_SCRATCH_FILE_RE, cap: 0 }])
  assert.equal(skipped.failures.length, 0, '不存在的目录不该记成失败')
  assert.ok(skipped.skipped.length > 0, '应记为跳过')

  // 真失败：路径被同名文件占住 → readdir 抛 ENOTDIR
  const blocked = tempFile('blocked', 'txt')
  writeFileSync(blocked, 'x')
  try {
    const report = sweepDir(blocked, [{ id: 'f', kind: 'file', re: FG_SCRATCH_FILE_RE, cap: 0 }])
    assert.equal(report.removed, 0)
    assert.equal(report.failures.length, 1, 'readdir 失败必须被记录')
    assert.equal(report.failures[0].phase, 'readdir')
    // 扫不动 ≠ 收不掉。`readdir` 失败时一次删除都没发生过，落 `scan-fail`；
    // 记成 `reap-fail` 会让反查给出「TTL 回收失败，要查谁握着它」——而它根本不在回收名单里。
    const mine = (op) =>
      readLedger().filter((r) => r.op === op && (r.failures || []).some((f) => f.path === blocked))
    assert.equal(mine('scan-fail').length, 1, 'readdir 失败必须落 scan-fail')
    assert.equal(mine('reap-fail').length, 0, '扫不动不能记成收不掉')
    assert.equal(mine('scan-fail')[0].failures[0].phase, 'readdir', '阶段要跟着记，否则事后无法区分')
    const line = scratchAlert(report)
    assert.match(line, /清理失败 1 项/, '必须能生成给模型看的告警')
    assert.match(line, /EPERM\/EBUSY/, '必须给出可执行的下一步，而不是只报「失败了」')
  } finally {
    remove(blocked, { force: true })
  }
})

test('调度：干净时告警为空串——正常路径零注入成本', () => {
  const dir = tempDir('clean')
  try {
    writeFileSync(join(dir, 'notes.txt'), 'x') // 不在白名单
    const report = sweepDir(dir, [{ id: 'f', kind: 'file', re: FG_SCRATCH_FILE_RE, cap: 10 }])
    assert.equal(report.removed, 0)
    assert.equal(report.scanned, 0, '不匹配的不该进桶')
    assert.equal(scratchAlert(report), '')
  } finally {
    remove(dir, { recursive: true, force: true })
  }
})

test('删除只有一个入口：除 core/delete.mjs 外不许出现删除调用', () => {
  // 2026-12-05 收口：原来只禁「带 recursive 的 rmSync」，于是同一个宿主拒绝
  // （`BULK_CONFIRM`）在不同模块表现成「抛错崩掉」「静默吞掉」「记成 UNKNOWN」三种。
  // 现在判据是**删这个动作本身**：`rmSync` / `unlinkSync` / `rmdirSync` 只许出现在
  // `core/delete.mjs`，其余模块（含 tools）一律调 `remove()`——它不抛，并把
  // 「删没删掉、为什么」写在返回值里。
  //
  // 覆盖 `src/`、`tools/`、`tests/` 三棵树：工具的零散删除正是把 gate 崩掉的元凶
  // （`ci-parity` 删一个 `block.ps1` 失败，整条 gate:fast 退出）。
  //
  // 2026-12-06 扩到测试：此前只扫 `src/`+`tools/`，于是 40 个测试文件、约 200 处裸
  // `rmSync` 一直是「规则之外」——它们跑在宿主垫片下就把真删改成「挪回收站」，
  // E 盘实测积了 3756 条。规则覆盖不到的地方，等于没有规则；现在测试也一律 `remove()`。
  //
  // 两处豁免，都靠行尾标记 `delete-entry-ok` 显式声明（可 grep、须在 review 里看见）：
  //   · 子进程里的真删代码串（`spawnSync(node -e "...rmSync...")`）——那不是本进程的调用；
  //   · 威胁样本/命令字符串（被测数据本身要长得像 `fs.rmSync(...)`）。
  const CALL = /\b(?:rmSync|unlinkSync|rmdirSync)\s*\(/
  const hits = []
  for (const root of ['../src', '../tools', '../tests', '../../extended/tests']) {
    for (const f of walkMjs(new URL(root, import.meta.url))) {
      const rel = f.split(/[\\/]packages[\\/]/).pop().replace(/\\/g, '/')
      if (rel === 'core/src/core/delete.mjs') continue
      const text = readFileSync(f, 'utf8')
      // 注释里讲「为什么不用 rmSync」是必要的说明，不算违规：只看非注释行
      const offending = text.split('\n').filter((ln) => {
        const t = ln.trim()
        if (t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) return false
        if (ln.includes('delete-entry-ok')) return false
        return CALL.test(ln)
      })
      if (offending.length) hits.push(`${rel}:${offending.length}`)
    }
  }
  assert.deepEqual(hits, [], `删除只能走 core/delete.mjs 的 remove()，实际还有：${hits.join(', ')}`)
})

test('契约：常驻规则都必须带 TTL——否则残留要等到超上限才清', () => {
  // 实测教训：`scratch-dir` 原来只有 cap=50，于是「49 个残留」永远合法，
  // 一批测试产物在 TEMP 里躺了一周多，而报告里写着「≤7天过期」。
  // cap 是失控时的兜底，TTL 才是「陈旧即清」。两者都要，缺 TTL 就是假清理。
  const missing = ZONES.flatMap((z) => z.rules.filter((r) => !r.expireAll && !r.ttlMs).map((r) => `${z.id}/${r.id}`))
  assert.deepEqual(missing, [], `这些规则没有 TTL，残留只能等超上限：${missing.join(', ')}`)
})

test('注入：失败告警只报一次——不刷屏，但下次仍然失败会重新写', async () => {
  // 这条锁的是「失败上报模型」这一整段接线：session-start 写 state.scratchAlert →
  // prompt-rules 取出并清空。原实现失败全进 `catch {}`，模型永远不知道，
  // 所以三次失效全靠人翻 %TEMP%。缺这条断言，接线断了也没人发现（段名被删仍是全绿）。
  const prev = process.env.FG_STATE_DIR
  process.env.FG_STATE_DIR = tempDir('alert')
  try {
    const { systemPromptRulesListener } = await import('../src/dsh/seams/prompt-rules.mjs')
    const { saveState, statePath } = await import('../src/core/state.mjs')
    const sid = 'sid-scratch-alert'
    saveState(statePath(sid), { scratchAlert: '【临时资源】清理失败 1 项（EPERM）' })

    const listen = systemPromptRulesListener({})
    const ctx = { agent: { session: { header: { id: sid } } } }
    const asm = { sections: [] }

    const first = await listen(asm, ctx, async () => asm)
    const sec = first.sections.find((s) => s.name === 'focus-guard-scratch')
    assert.ok(sec, '有告警时必须注入 focus-guard-scratch 段')
    assert.match(sec.text, /清理失败 1 项/)

    const second = await listen(asm, ctx, async () => asm)
    assert.equal(
      second.sections.find((s) => s.name === 'focus-guard-scratch'),
      undefined,
      '同一条告警只许报一次，否则每步复述会变成背景噪声',
    )
  } finally {
    if (prev === undefined) delete process.env.FG_STATE_DIR
    else process.env.FG_STATE_DIR = prev
  }
})

test('契约：统一入口造的名字必须被调度器认得', () => {
  const dir = tempDir('probe')
  const base = dir.split(/[\\/]/).pop()
  // 契约（2026-12-05）：`fg-t-<函数名/tag>-<时区时间>-<原子随机段>`。
  // 名字里不带父文件哈希——那一段与函数名是同一件事，账本里有，名字不必重复占位。
  // 两层命名（2026-12-07）：`test:all` 里落点自己就在 `fg-t-test-…` 里，这里造的是内层，
  // 只留 `<label>-<随机>`；「调度器认得吗」看最外层那一层。
  if (base.startsWith(SCRATCH_TMP_PREFIX)) {
    assert.match(base, /^fg-t-probe-\d{8}T\d{6}-[A-Za-z0-9]+$/, `临时目录命名不符：${base}`)
    assert.match(base, FG_SCRATCH_DIR_RE, '产生端与清理端必须共用同一个前缀常量')
  } else {
    assert.match(base, /^probe-[A-Za-z0-9]+$/, `内层命名不符：${base}`)
    assert.match(contractLayer(dir), FG_SCRATCH_DIR_RE, `整条路径没有任何一层被认领：${dir}`)
  }
  // 文件命名规则同样要自洽，否则 tempFile 造的东西只能靠 exit 钩子
  assert.match(`fg-t-x-1-a.log`, FG_SCRATCH_FILE_RE)
  assert.ok(EVICT_FLOOR_MS >= 600e3, '年龄下界过小会让正在跑的测试被删')
})
