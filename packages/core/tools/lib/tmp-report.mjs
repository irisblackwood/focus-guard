/**
 * 临时文件反查的**输出层**（2026-12-04）
 *
 * 与 `tmp-why.mjs` 分开的原因只有一个：那个文件已越过 400 行阈值（结构异味闸）。
 * 判据（读账本、查 git、算下落）与排版是两件事，混在一起既不好读也顶阈值。
 *
 * 这里不读账本、不碰文件系统：拿到的都是已经算好的行/报告，
 * 所以每条结论只有一处产生地（`tmp-why.mjs` 的 `reportOne` / `fateOf`），
 * 排版最多把它排错，不会让两个地方给出两种答案。
 */

export const LABEL = {
  'tmp-current': '现役（统一入口造的）',
  'tmp-retired': '12-04 前旧代（现行代码不再产出）',
  'tmp-unknown': '本仓命名空间，但落点对不上任何一代',
  state: '状态文件/目录（不是临时资源）',
  'state-legacy': '旧平铺位置的状态文件（11-01 前的落点）',
  'tmpdir-alias': '`os.tmpdir()` 被指向的目录，不是本仓造的名字',
  foreign: '外来命名（不属本仓）',
}

export function printOne(r) {
  console.log(r.name)
  console.log(`  代次   ${LABEL[r.kind] || r.kind}`)
  if (r.record) {
    const at = String(r.record.at || '').replace('T', ' ').slice(0, 19)
    console.log(`  造于   ${at}`)
    console.log(`  父文件 ${r.record.site || '(栈里没取到，可能是 REPL/eval)'}`)
    if (r.chain && r.chain.length > 1) {
      // 单帧在 helper 转发时只指向夹具，第二帧才是真正提出这个资源的地方
      for (const c of r.chain.slice(1)) console.log(`        ← ${c}`)
    }
    console.log(`  进程   ${r.record.pid}${r.alive ? '（仍在运行）' : '（已退出）'}`)
    if (r.record.run) console.log(`  运行   ${r.record.run}${r.record.argv ? `  ${r.record.argv}` : ''}`)
    if (r.records > 1) console.log(`  同名   账本里共 ${r.records} 次（每次跑测试都会再造一个）`)
    if (r.fate) console.log(`  下落   ${r.fate}`)
    // 「扫不动」与「删不掉」分开说：前者那轮连目录都没列出来，删除动作没发生过。
    // 合成一句会让整改方向反掉——查占用变成查权限，或者干脆去改根本不会执行的规则。
    if (r.scanFailed) console.log(`  扫描   ${r.scanFailed} —— 那一轮没列出目录，不是它删不掉`)
  }
  console.log(`  判据   ${r.why}`)
  if (r.until) console.log(`  退役   ${r.until}`)
  if (r.replacedBy) console.log(`  现行   ${r.replacedBy}`)
  if (r.tag) console.log(`  tag    ${r.tag}`)
  if (r.record) {
    // 账本命中就是结论，不再列候选——候选只会稀释它。
  } else if (r.candidates.length) {
    console.log('  候选   现役代码里同名 tag 的调用点（不是结论，可能是转发点）：')
    for (const c of r.candidates.slice(0, 6)) console.log(`           ${c}`)
    if (r.candidates.length > 6) console.log(`           …另有 ${r.candidates.length - 6} 处`)
  } else if (r.kind.startsWith('tmp')) {
    console.log('  候选   现役代码里没有同名 tag —— 产生它的代码已删除，或来自另一台机器')
  }
  if (r.history && r.history.length) {
    console.log(`  历史   动过 \`fg-${r.tag}\` 的最近提交（产物还在，代码已删）：`)
    for (const h of r.history) console.log(`           ${h}`)
  }
  console.log('')
}

export function printAll(rows) {
  const by = {}
  for (const r of rows) by[r.kind] = (by[r.kind] || 0) + 1
  const order = ['tmp-current', 'tmp-retired', 'tmp-unknown', 'state', 'state-legacy']
  const zones = [...new Set(rows.map((r) => r.zone))]

  console.log(`扫描落点：${zones.length ? zones.join(' / ') : '(都为空)'}`)
  console.log(`合计 ${rows.length} 项`)
  for (const k of order) if (by[k]) console.log(`  ${String(by[k]).padStart(4)}  ${LABEL[k] || k}`)

  const retired = rows.filter((r) => r.kind === 'tmp-retired' || r.kind === 'tmp-unknown')
  if (retired.length) {
    console.log('\n旧代产物（12-04 前的代码产出，现行代码不会再造，可直接删）：')
    const width = Math.min(46, Math.max(...retired.map((r) => r.name.length)))
    for (const r of retired.slice(0, 40)) {
      console.log(`  ${r.name.padEnd(width)}  ${r.zone.padEnd(16)}  tag=${r.tag || '?'}`)
    }
    if (retired.length > 40) console.log(`  …另有 ${retired.length - 40} 项`)
  }

  const current = rows.filter((r) => r.kind === 'tmp-current')
  if (current.length) {
    console.log('\n现役产物（活着的进程正常；否则是被 kill 后等 TTL 收的）：')
    const width = Math.min(46, Math.max(...current.map((r) => r.name.length)))
    for (const r of current.slice(0, 20)) {
      // 下落比"谁造的"更常被问：留着不走的到底是活进程、还是删失败
      const note = r.fate ? `  ← ${r.fate}` : r.record ? `  ← ${r.record.site || '?'}` : ''
      console.log(`  ${r.name.padEnd(width)}  ${r.zone.padEnd(16)}${note}`)
    }
    if (current.length > 20) console.log(`  …另有 ${current.length - 20} 项`)
  }

  const foreign = rows.filter((r) => !/^(tmp|state)/.test(r.kind))
  if (foreign.length) {
    console.log('\n命名空间内但代次不明：')
    for (const r of foreign.slice(0, 10)) console.log(`  ${r.name}  ${r.zone}  ${r.kind}`)
  }
}

export function printRuns(runs, ledgerPath) {
  if (!runs.length) {
    console.log(`账本为空（${ledgerPath}）`)
    return
  }
  console.log(`账本共 ${runs.length} 次运行（按 run 聚合，时间正序）：\n`)
  for (const g of runs) {
    const left = g.made - g.deleted - g.kept
    // `keep` 是主动保留，不该打警告——否则每次排查现场都被标成异常，警告就没人看了
    const mark = left > 0 && g.failed + g.leaked === 0 ? '⚠' : ' '
    const extra =
      `${g.kept ? ` / 保留 ${g.kept}` : ''}` +
      `${g.failed ? ` / 失败 ${g.failed}` : ''}` +
      `${g.leaked ? ` / 仍在 ${g.leaked}` : ''}`
    console.log(
      `${mark} ${String(g.first).replace('T', ' ').slice(0, 19)}  pid=${g.pid}  ` +
        `造 ${g.made} / 删 ${g.deleted}${extra}`,
    )
    if (g.argv) console.log(`    ${g.argv}`)
    // 造了没删、没保留、也没记失败 —— 进程没走到 dispose（被 kill / 崩溃），不是缺陷但要知道
    if (left > 0 && g.failed + g.leaked === 0) console.log(`    ${left} 个没有释放记录（进程未正常退出）`)
  }
}

export function printQuery(rows, title) {
  if (!rows.length) {
    console.log(`${title}：账本里没有匹配项`)
    return
  }
  const makes = rows.filter((r) => r.op === 'make')
  // 释放行是整批汇总的，里面可能混着不匹配本次过滤的名字（`--tag demo` 时
  // 同一批还删了 `other`）。只数与本次创建集合的交集，否则会报「2 造 / 3 删」。
  const made = new Set(makes.map((r) => r.name))
  const disposed = rows.flatMap((r) => (r.op === 'dispose' ? (r.names || []).filter((n) => made.has(n)) : []))
  // 回收与保留同样按交集数：它们也是整批汇总行。
  const reaped = rows.flatMap((r) => (r.op === 'reap' ? (r.names || []).filter((n) => made.has(n)) : []))
  const kept = rows
    .filter((r) => r.op === 'keep')
    .reduce((n, r) => n + (r.names || []).filter((x) => made.has(x)).length, 0)
  const bad = rows.flatMap((r) =>
    r.op === 'dispose'
      ? [
          ...(r.failed || []).filter((f) => made.has(f.name)).map((f) => ({ ...f, how: `失败 ${f.code || 'UNKNOWN'}` })),
          ...(r.leaked || []).filter((f) => made.has(f.name)).map((f) => ({ ...f, how: '释放后仍在' })),
        ]
      : r.op === 'reap-fail'
        ? (r.failures || []).filter((f) => made.has(f.name)).map((f) => ({ ...f, how: `回收失败 ${f.code || 'UNKNOWN'}` }))
        : [],
  )
  // 「扫不动」不按资源计：它意味着整轮没列出目录，与某一个名字无关。
  // 按名字摊到每个资源上会得出「这些都没被处理」——而事实是这一轮根本没看。
  const scans = rows.filter((r) => r.op === 'scan-fail').flatMap((r) => r.failures || [])
  const parts = [`${makes.length} 次创建`, `${disposed.length} 次释放`]
  if (reaped.length) parts.push(`${reaped.length} 次 TTL 回收`)
  if (kept) parts.push(`${kept} 次主动保留`)
  parts.push(`${bad.length} 次异常`)
  console.log(`${title}：${parts.join(' / ')}`)
  for (const r of makes.slice(-30)) {
    console.log(
      `  ${String(r.at).replace('T', ' ').slice(0, 19)}  ${r.name}  ${r.site || '?'}${r.tag ? `  tag=${r.tag}` : ''}`,
    )
  }
  if (makes.length > 30) console.log(`  …另有 ${makes.length - 30} 条`)
  for (const b of bad.slice(0, 10)) console.log(`  ! ${b.name}  ${b.how}`)
  if (scans.length) {
    const codes = [...new Set(scans.map((f) => `${f.code || 'UNKNOWN'}@${f.phase || f.rule || '?'}`))].join('/')
    console.log(`  · 另有 ${scans.length} 次扫描失败（${codes}）：那一轮没列出目录，不代表这些资源没被处理`)
  }
}

export function printGone(gone) {
  if (!gone.length) {
    console.log('账本里记过的名字都还在磁盘上（或账本为空）')
    return
  }
  console.log(`账本记过、磁盘上已不在：${gone.length} 项（这就是"历史旧文件"的可查形态）\n`)
  const width = Math.min(46, Math.max(...gone.map((r) => r.name.length)))
  for (const r of gone.slice(-40)) {
    console.log(`  ${r.name.padEnd(width)}  ${String(r.at).replace('T', ' ').slice(0, 19)}  ${r.site || '?'}`)
  }
  if (gone.length > 40) console.log(`  …另有 ${gone.length - 40} 项`)
}
