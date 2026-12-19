/**
 * 反查契约（2026-12-04，同日升级 v2）
 *
 * 「统一入口」原来只保证「造了会在退出时删」，没保证「事后能查出是谁造的」。
 * 于是每次现场都退化成考古：`E:\DSH\.fg-tmp` 那 91 项、25 种旧前缀，
 * 最后交出的结论是「代码里零命中」——那不是答案，是没证据。
 *
 * ## 强度对齐原则
 *
 * 造的时候记了哪几列，反查就必须能按哪几列查。原来账本有 `tag`/`pid`/`site`/时间
 * 四列，查询只支持按 `name` 精确匹配——等于造了四列用了第一列。那不是"证据不足"，
 * 是自己把证据扔了。
 *
 * 所以本文件分两组：前一组钉「造记全了」，后一组钉「查都能查」。缺一条，
 * 反查就退回"只能看名字猜"。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { sandbox } from './lib/harness.mjs'

const sb = sandbox('tmpwhy')
const { tempDir, tempFile, readLedger, explainTempName, classifyTempName, tagOf, queryLedger, groupRuns, ledgerGone } =
  await import('../src/core/temp.mjs')
const { locateTemp } = await import('../src/core/tempLocate.mjs')
const { stateDir } = await import('../src/core/tempPath.mjs')

const HERE = dirname(fileURLToPath(import.meta.url))
const BOX = () => join(stateDir(), 'tmp')
/** 入口模块的地址：子进程要用它 import，不能依赖相对路径。 */
const TEMP_ENTRY = join(HERE, '..', 'src', 'core', 'temp.mjs')

test('造一个就记一行：父文件是真正的调用点，不是 temp.mjs 自己', () => {
  const d = tempDir('ledger-dir')
  const rec = readLedger().find((r) => r.name === basename(d))
  assert.ok(rec, '账本里没有这条记录')
  assert.equal(rec.kind, 'dir')
  assert.equal(rec.tag, 'ledger-dir')
  assert.equal(rec.pid, process.pid)
  // 文件名 + 行号：行号会随本文件编辑漂，所以只钉「文件对、行号是数字」
  assert.match(rec.site, /^tests\/temp-why\.test\.mjs:\d+$/, `父文件不对：${rec.site}`)
})

test('tempFile 带扩展名记 file，空扩展名记 path（后者要的是目录路径）', () => {
  const withExt = tempFile('ledger-file', 'log')
  const noExt = tempFile('ledger-path', '')
  const rows = readLedger()
  assert.equal(rows.find((r) => r.name === basename(withExt)).kind, 'file')
  assert.equal(rows.find((r) => r.name === basename(noExt)).kind, 'path')
})

test('账本命中时，反查给的是父文件——比任何 grep 都准', () => {
  const d = tempDir('why-hit')
  const e = explainTempName(basename(d), { dir: BOX() })
  assert.equal(e.kind, 'tmp-current')
  assert.equal(e.tag, 'why-hit')
  assert.match(e.record.site, /temp-why\.test\.mjs/)
  assert.match(e.why, /账本命中/)
})

test('账本还能盖过形态：现役代码可以造出"像旧代"的名字', () => {
  // `normTag` 会剥掉调用方自带的 `fg-` 前缀（`mutate.test.mjs` 曾传 `fg-mutate-e2e-`）。
  // 这条钉的是：即便名字形态可疑，有账本就以账本为准。
  // 注意这里造的是**内层**资源（本文件把 `FG_STATE_DIR` 指进了沙箱），按两层命名只剩 label
  // ——前缀有没有 `fg-t-` 与「剥没剥对」无关，见 `tmp-hygiene`「已经在临时树里造的资源用简式名」。
  const d = tempDir('fg-legacy-looking')
  assert.ok(basename(d).startsWith('legacy-looking-'), `前缀被剥错：${basename(d)}`)
  const e = explainTempName(basename(d), { dir: BOX() })
  assert.equal(e.kind, 'tmp-current')
})

test('没有账本时按落点判代次：位置就是版本号', () => {
  // 名字完全合法，但躺在 tmpdir 根 —— 只能是 12-04 前旧入口的落点
  const e = explainTempName('fg-t-pre-4FvD3F', { dir: tmpdir() })
  assert.equal(e.kind, 'tmp-retired')
  assert.match(e.why, /tmpdir 根/)
  assert.equal(e.until, '2026-12-04')
  assert.match(e.replacedBy, /stateDir\(\)\/tmp/)
})

test('旧代名字：判定 + 承接说明 + 可抽出的 tag', () => {
  const e = explainTempName('fg-approve-scope-27368-1796290820117')
  assert.equal(e.kind, 'tmp-retired')
  assert.equal(e.tag, 'approve-scope')
  assert.match(e.why, /各文件自己/)
  assert.match(e.replacedBy, /tempDir/)
  assert.equal(e.record, null)
})

test('状态文件不是临时资源：`%TEMP%/focus-guard` 是旧目录，不是现役落点', () => {
  // 没有落点信息就不下"遗留"结论
  assert.equal(classifyTempName('focus-guard').kind, 'state')
  // 出现在 tmpdir 根 = 12-04 前的旧状态目录，整目录一次性收掉
  assert.equal(classifyTempName('focus-guard', { dir: tmpdir() }).kind, 'state-legacy')
  // 旧平铺的**文件**同样是遗留
  assert.equal(classifyTempName('focus-guard-abc.json', { dir: tmpdir() }).kind, 'state-legacy')
  assert.equal(classifyTempName('focus-guard-abc.json', { dir: join(stateDir(), 'tmp') }).kind, 'state')
})

test('外来命名要明说"不属本仓"，不能悄悄归类成垃圾', () => {
  assert.equal(classifyTempName('random.txt').kind, 'foreign')
  assert.equal(classifyTempName('.fg-tmp').kind, 'foreign')
})

test('tagOf 认四种形态（tag 自身可含横线）', () => {
  assert.equal(tagOf('fg-t-pre-4FvD3F'), 'pre') // 现役目录：mkdtemp 6 位尾
  assert.equal(tagOf('fg-t-hygiene-1234-1.log'), 'hygiene') // 现役文件：pid-seq
  assert.equal(tagOf('fg-approve-scope-27368-1796290820117'), 'approve-scope') // 旧代目录
  assert.equal(tagOf('fg-admit-12684.json'), 'admit') // 旧代文件
})

test('账本坏一行不影响其余：解析失败跳过，不整份不可用', () => {
  const before = readLedger().length
  appendFileSync(join(stateDir(), 'tmp-ledger.jsonl'), '{ 这不是 JSON\n')
  const rows = readLedger()
  assert.equal(rows.length, before, '坏行被算进来了')
  assert.ok(rows.every((r) => r && r.name), '有记录缺 name')
})

test('FG_TMP_NO_LEDGER=1 时只造不记（给"沙箱根目录"这类夹具用）', () => {
  const before = readLedger().length
  process.env.FG_TMP_NO_LEDGER = '1'
  try {
    tempDir('no-ledger')
  } finally {
    delete process.env.FG_TMP_NO_LEDGER
  }
  assert.equal(readLedger().length, before)
})

test('CLI 读同一份账本：库与命令不能各说一套', () => {
  const d = tempDir('cli')
  const r = spawnSync(process.execPath, [join(HERE, '..', 'tools', 'tmp-why.mjs'), basename(d), '--json'], {
    encoding: 'utf8',
    env: process.env,
  })
  assert.equal(r.status, 0, r.stderr)
  const [out] = JSON.parse(r.stdout)
  assert.equal(out.kind, 'tmp-current')
  assert.match(out.record.site, /temp-why\.test\.mjs/)
})

test('CLI --all 能分类真实落点，且不把现役产物数成垃圾', () => {
  const d = tempDir('scan')
  const r = spawnSync(process.execPath, [join(HERE, '..', 'tools', 'tmp-why.mjs'), '--all', '--json'], {
    encoding: 'utf8',
    env: process.env,
  })
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  const mine = out.rows.find((x) => x.name === basename(d))
  assert.ok(mine, '--all 没扫到刚造的目录')
  assert.equal(mine.kind, 'tmp-current')
  assert.equal(mine.zone, 'scratchDir()')
})

// ───────────────────────────────────────────────────────────────────────────
// v2：造的时候记全（调用链 / run / argv / cwd），删的时候也记
// ───────────────────────────────────────────────────────────────────────────

test('v2 行带 run / argv / cwd / ppid / chain —— 单帧无法说明"谁要的"', () => {
  const d = tempDir('v2-fields')
  const rec = readLedger().find((r) => r.name === basename(d))
  assert.equal(rec.v, 2)
  assert.ok(rec.run, '缺 run：无法按「一次运行」聚合')
  assert.equal(rec.pid, process.pid)
  assert.equal(typeof rec.ppid, 'number')
  assert.ok('argv' in rec, '缺 argv：查不出"哪个命令造的"')
  // cwd 要记成**真实工作目录**，不是常量：断言写成 `/packages\/core$/` 时，
  // 从仓库根跑全量就会红——它测的是「我习惯在哪个目录敲命令」，不是「账本记了 cwd」。
  assert.equal(rec.cwd, process.cwd(), 'cwd 不是真实工作目录')
  assert.ok(isAbsolute(rec.cwd), 'cwd 不是绝对路径')
  assert.ok(Array.isArray(rec.chain) && rec.chain.length >= 1, '缺 chain：转发时无法回溯调用方')
  assert.match(rec.chain[0], /^tests\/temp-why\.test\.mjs:\d+$/)
})

/**
 * 在子进程里跑一段代码，`FG_STATE_DIR` 指到独立的 home。
 *
 * 为什么不写在本进程：本进程的 `dispose()` 会把沙箱根目录一起删掉（它也在 `created`
 * 里），账本跟着消失，就永远验不到「释放记账」。子进程只删自己造的，
 * 账本留在 `home` 根上可读。
 */
function runIn(home, code, extraEnv = {}) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import * as T from ${JSON.stringify(pathToFileURL(TEMP_ENTRY).href)}\n${code}`], {
    encoding: 'utf8',
    env: { ...process.env, FG_STATE_DIR: home, ...extraEnv },
  })
  assert.equal(r.status, 0, `子进程失败：${r.stderr}`)
  return JSON.parse(r.stdout || '{}')
}

test('dispose 写一行汇总：删了什么、失败什么、还剩什么', () => {
  const home = tempDir('lc-home')
  const out = runIn(
    home,
    `const d = T.tempDir('lifecycle')
const f = T.tempFile('lifecycle', 'log')
process.stdout.write(JSON.stringify({ d, f, rep: T.dispose() }))`,
  )
  assert.ok(out.rep.removed >= 2, `removed 计数不对：${JSON.stringify(out.rep)}`)

  const rows = readLedger({ dir: home })
  const ev = rows.find((x) => x.op === 'dispose')
  assert.ok(ev, 'dispose 没有记账：反查无法区分"删了"与"从没删"')
  assert.ok(ev.names.includes(basename(out.d)), '汇总里没有刚删的目录')
  assert.ok(ev.names.includes(basename(out.f)), '汇总里没有刚删的文件')
  assert.deepEqual(ev.failed, [])
  assert.deepEqual(ev.leaked, [])
})

test('反查能说出「已释放」而不是笼统的"账本命中过"', () => {
  const home = tempDir('gone-home')
  const { d } = runIn(
    home,
    `const d = T.tempDir('fate-gone')
T.dispose()
process.stdout.write(JSON.stringify({ d }))`,
  )
  const e = explainTempName(basename(d), { ledgerDir: home })
  assert.equal(e.deleted, true)
  assert.equal(e.onDisk, false)
  assert.equal(e.lastEvent, 'dispose')
})

test('keep 与 reap 谁晚谁是结论：保留现场后来被 TTL 收走，不能还说"还在保留"', () => {
  // 直接构造账本行比跑一遍 sweep 稳定：这里钉的是判定顺序，不是调度
  const name = 'fg-t-fate-order-000001'
  const at = (s) => new Date(Date.now() - s * 1000).toISOString()
  const rows = [
    { v: 2, op: 'make', at: at(90), run: 'r1', pid: 1, name, tag: 'fate-order', site: 'x:1', chain: ['x:1'] },
    { v: 2, op: 'keep', at: at(80), run: 'r1', pid: 1, count: 1, names: [name], why: 'FG_KEEP_TMP=1' },
    { v: 2, op: 'reap', at: at(10), count: 1, names: [name], byRule: { 'tmp-dir': 1 } },
  ]
  const file = join(stateDir(), 'tmp-ledger.jsonl')
  for (const r of rows) appendFileSync(file, JSON.stringify(r) + '\n')
  const e = explainTempName(name)
  assert.equal(e.lastEvent, 'reap', '固定优先级会把它说成"还在保留"')
  assert.equal(e.reaped, true)
  assert.equal(e.kept, false)
})

test('没扫到 ≠ 没删掉：readdir 失败不能判成「TTL 回收失败」', () => {
  // 夹具故意把 scratch 目录换成一个文件，`readdir` 必然 ENOTDIR。这不是「收不掉」，
  // 是那一轮根本没列目录——删除动作一次都没发生。两类混记时，反查对这类名字给的是
  // 「查谁握着它」，而它连回收名单都没进过。整改方向反了比没结论更贵。
  const at = (s) => new Date(Date.now() - s * 1000).toISOString()
  const scanned = 'fg-t-scan-blocked-000001'
  const removed = 'fg-t-remove-busy-000001'
  const file = join(stateDir(), 'tmp-ledger.jsonl')
  for (const r of [
    { v: 2, op: 'make', at: at(90), run: 'r1', pid: 1, name: scanned, tag: 'scan-blocked', site: 'x:1' },
    // 旧账本形态：没有 `phase`，阶段记在 `rule` 里——已经在盘上的两行就是长这样
    { v: 2, op: 'reap-fail', at: at(60), count: 1, failures: [{ name: scanned, code: 'ENOTDIR', rule: 'readdir' }] },
    // 新账本：`readdir` 失败落到自己的 op
    { v: 2, op: 'scan-fail', at: at(50), count: 1, failures: [{ name: scanned, code: 'EPERM', phase: 'lstat' }] },
    { v: 2, op: 'make', at: at(40), run: 'r2', pid: 1, name: removed, tag: 'remove-busy', site: 'x:2' },
    { v: 2, op: 'reap-fail', at: at(30), count: 1, failures: [{ name: removed, code: 'EBUSY', phase: 'remove' }] },
  ]) {
    appendFileSync(file, JSON.stringify(r) + '\n')
  }

  const a = explainTempName(scanned)
  assert.equal(a.reapFailed, null, '扫不到被判成删不掉，整改方向就反了')
  assert.match(a.scanFailed || '', /EPERM@lstat/, '扫描失败要单独给出，且带阶段')
  assert.notEqual(a.lastEvent, 'reap-fail', '扫描失败不该成为这个资源的结局')

  // 真失败必须照样报出来——否则这次修正只是把问题藏进另一个桶
  const b = explainTempName(removed)
  assert.equal(b.reapFailed, 'EBUSY')
  assert.equal(b.lastEvent, 'reap-fail')
  assert.equal(b.scanFailed, null)
})

// ───────────────────────────────────────────────────────────────────────────
// 两层命名（2026-12-07）：外层 / 内层 / 内文件，三种目标都必须查得到
//
// 内层资源只叫 `<label>-<随机>`：名字里没有前缀、没有时间戳、没有项目名。
// 光看名字它与用户随手建的目录没有区别——所以「查得到」不能靠名字，只能靠
// 落点（账本记的 dir）与现场（盒子内部的嵌套落点）。
// ───────────────────────────────────────────────────────────────────────────

/**
 * 造一棵真实的两层树：外层盒子在 `home/tmp`，`FG_STATE_DIR` 指进它内部，
 * 于是内层资源落在 `home/tmp/fg-t-outer-…/.focus-guard/tmp/` 里（**带点**，与 `stateDir()` 一致）。
 *
 * 必须用子进程：本进程的 `FG_STATE_DIR` 已经是沙箱内层，造出来的东西全在同一层，
 * 测不到「账本分散在两个地方」这件事——而它正是内层查不到的原因。
 */
function nestTree(home) {
  return runIn(
    home,
    `const { join } = await import('node:path')
const outer = T.tempDir('outer')
process.env.FG_STATE_DIR = join(outer, '.focus-guard')
const inner = T.tempDir('inner')
const f = T.tempFile('state', 'json')
process.stdout.write(JSON.stringify({ outer, inner, f }))`,
    { FG_KEEP_TMP: '1' },
  )
}

/** 跑 CLI 查一个目标，返回 JSON 里的第一条报告。 */
function ask(home, target) {
  const tool = join(HERE, '..', 'tools', 'tmp-why.mjs')
  const r = spawnSync(process.execPath, [tool, target, '--json'], {
    encoding: 'utf8',
    env: { ...process.env, FG_STATE_DIR: home },
  })
  assert.equal(r.status, 0, r.stderr)
  const [out] = JSON.parse(r.stdout)
  return out
}

test('查外层：裸名也能落到路径，账本给出产生点', () => {
  const home = tempDir('nest-outer-home')
  const t = nestTree(home)
  const r = ask(home, basename(t.outer))
  assert.equal(r.kind, 'tmp-current')
  assert.equal(r.path, t.outer, '裸名没落到真实路径')
  assert.match(r.record.site, /\[eval/i, '外层账本里应有产生点')
})

test('查内层：裸名也查得到，并指出外层那节是谁造的', () => {
  const home = tempDir('nest-inner-home')
  const t = nestTree(home)
  const r = ask(home, basename(t.inner))
  assert.equal(r.kind, 'tmp-current')
  assert.equal(r.path, t.inner, '内层裸名没落到真实路径')
  assert.equal(r.nested, true, '内层没被认出来')
  // 父 = 最外层那节 `fg-t-`：内层自己说不出「谁造的」，那条记录在外层账本里
  assert.equal(r.parent.path, t.outer, '没指到外层那条')
  assert.match(r.parent.site, /\[eval/i, '外层账本的产生点没带出来')
  // 内层自己的记录在**盒子自己的账本**里（`FG_STATE_DIR` 指进沙箱就是这个效果）
  assert.ok(r.record, '内层没读到盒子账本里那一条')
  assert.equal(r.record.dir, BOX_OF(t.outer), '内层记录缺落点')
})

test('查内文件：磁盘上还没有它（tempFile 不创建），账本仍能回答它在哪', () => {
  const home = tempDir('nest-file-home')
  const t = nestTree(home)
  const r = ask(home, basename(t.f))
  assert.equal(r.kind, 'tmp-current')
  assert.equal(r.path, t.f, '内文件没落到路径')
  assert.equal(r.onDisk, false, 'tempFile 不该真的创建文件')
  assert.equal(r.nested, true)
  assert.equal(r.parent.path, t.outer)
  assert.equal(r.tag, 'state', '内文件的 tag 应从盒子账本里读到')
})

test('no ledger 时靠现场：内层目录还在，扫盘也要能找到', () => {
  const home = tempDir('nest-noledger-home')
  const t = nestTree(home)
  // 只把主账本藏掉：证明「账本没了」不等于「查不到」——磁盘上的嵌套落点是第二条路
  const empty = tempDir('nest-empty-ledger')
  const loc = locateTemp(basename(t.inner), {
    rows: readLedger({ dir: empty }),
    roots: [join(home, 'tmp'), home, tmpdir()],
  })
  assert.equal(loc.via, 'disk', `没走现场扫描：${loc.via}`)
  assert.equal(loc.dir, BOX_OF(t.outer), '扫到的落点不对')
})

test('ledgerGone 不把内层误报成「已不在」——它好好躺在盒子里', () => {
  const home = tempDir('nest-gone-home')
  const t = nestTree(home)
  const names = ledgerGone({ dir: home }).map((r) => r.name)
  assert.ok(!names.includes(basename(t.inner)), '内层还存在，却被报成已消失')
  assert.ok(!names.includes(basename(t.outer)), '外层还存在，却被报成已消失')
})

test('CLI --all 能看见盒子里的内层，而不只是盒子', () => {
  const home = tempDir('nest-all-home')
  const t = nestTree(home)
  const tool = join(HERE, '..', 'tools', 'tmp-why.mjs')
  const r = spawnSync(process.execPath, [tool, '--all', '--json'], {
    encoding: 'utf8',
    env: { ...process.env, FG_STATE_DIR: home },
  })
  assert.equal(r.status, 0, r.stderr)
  const rows = JSON.parse(r.stdout).rows
  assert.ok(rows.some((x) => x.name === basename(t.outer)), '--all 没扫到外层')
  const inner = rows.find((x) => x.name === basename(t.inner))
  assert.ok(inner, '--all 没扫进盒子里，内层等于不存在')
  assert.equal(inner.nested, true)
})

/** 盒子里那条临时落点：`<外层>/.focus-guard/tmp`（**带点**，与 `stateDir()` 一致）。 */
function BOX_OF(outer) {
  return join(outer, '.focus-guard', 'tmp')
}

test('多轴查询：tag / kind / run / pid / site / argv / cwd / 时间，每一列都能过滤', () => {
  const d = tempDir('axis')
  const f = tempFile('axis-file', 'log')
  const rec = readLedger().find((r) => r.name === basename(d))
  const me = { pid: process.pid, run: rec.run }

  assert.ok(queryLedger({ tag: 'axis' }).some((r) => r.name === basename(d)), 'tag 查不到')
  assert.ok(queryLedger({ kind: 'dir' }).some((r) => r.name === basename(d)), 'kind 查不到')
  assert.ok(queryLedger({ kind: 'file' }).some((r) => r.name === basename(f)), 'kind=file 查不到')
  assert.ok(queryLedger({ run: me.run }).some((r) => r.name === basename(d)), 'run 查不到')
  assert.ok(queryLedger({ pid: me.pid }).length >= 2, 'pid 查不到')
  // site 是子串：调用点漂行号后仍然命中
  assert.ok(queryLedger({ site: 'temp-why.test' }).length >= 2, 'site 子串查不到')
  // cwd 同一进程恒定，能查到本进程全部。按当前目录的**末级目录名**查，
  // 而不是写死 `packages`：从仓库根跑全量时 cwd 不含 `packages`。
  const leafDir = process.cwd().split(/[\\/]/).filter(Boolean).pop()
  assert.ok(queryLedger({ cwd: leafDir }).length >= 2, `cwd 子串「${leafDir}」查不到`)
  // 时间：未来时刻应当一条都没有（证明 since 真的在过滤，不是恒真）
  assert.equal(queryLedger({ since: Date.now() + 60e3 }).length, 0, 'since 没生效')
  assert.ok(queryLedger({ since: Date.now() - 3600e3 }).length >= 2, 'since 把该有的滤掉了')
})

test('tag 过滤要把同批的释放行一起捞回来，否则会误报"造了没删"', () => {
  const home = tempDir('axis-del-home')
  const { d } = runIn(
    home,
    `const d = T.tempDir('axis-del')
T.dispose()
process.stdout.write(JSON.stringify({ d }))`,
  )
  const rows = queryLedger({ tag: 'axis-del', dir: home })
  assert.ok(rows.some((x) => x.name === basename(d)), 'make 行没被捞到')
  const ev = rows.find((x) => x.op === 'dispose')
  assert.ok(ev && ev.names.includes(basename(d)), '释放行没被捞回来——输出会变成"1 次创建 / 0 次释放"')
})

test('groupRuns 按 run 聚合：造了几个、删了几个、留了几个', () => {
  const home = tempDir('axis-run-home')
  const { run } = runIn(
    home,
    `const d = T.tempDir('axis-run')
const rec = T.readLedger().find((r) => r.name === d.split(/[\\\\/]/).pop())
T.dispose()
process.stdout.write(JSON.stringify({ run: rec.run }))`,
  )
  const g = groupRuns(readLedger({ dir: home })).find((x) => x.run === run)
  assert.ok(g, 'run 没被聚合出来')
  assert.ok(g.made >= 1)
  assert.ok(g.deleted >= 1)
  assert.ok(g.made - g.deleted - g.kept >= 0)
})

test('ledgerGone 只看 make 行：删干净之后仍能列出"曾经存在过"', () => {
  const home = tempDir('axis-gone-home')
  const { d } = runIn(
    home,
    `const d = T.tempDir('axis-gone')
T.dispose()
process.stdout.write(JSON.stringify({ d }))`,
  )
  const gone = ledgerGone({ dir: home }).map((r) => r.name)
  assert.ok(gone.includes(basename(d)), '已删除的资源没有出现在 gone 列表里')
})

test('CLI 的每个查询轴都能跑通（命令与库同源，不许各说一套）', () => {
  const d = tempDir('cli-axis')
  const rec = readLedger().find((r) => r.name === basename(d))
  const tool = join(HERE, '..', 'tools', 'tmp-why.mjs')
  for (const args of [['--tag', 'cli-axis'], ['--run', rec.run], ['--pid', String(process.pid)], ['--kind', 'dir'], ['--since', '5m'], ['--runs'], ['--gone']]) {
    const r = spawnSync(process.execPath, [tool, ...args, '--json'], { encoding: 'utf8', env: process.env })
    assert.equal(r.status, 0, `${args.join(' ')} 失败：${r.stderr}`)
    assert.doesNotThrow(() => JSON.parse(r.stdout), `${args.join(' ')} 输出的不是 JSON`)
  }
})
