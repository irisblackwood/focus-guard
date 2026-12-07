/**
 * 抽样汇总与分片派发（2026-11-27，3.5.4 从 tools/mutate.mjs 抽出）。
 *
 * `self` 与 `repo` 走参数：搬进 lib/ 之后 `import.meta.url` 指向 lib 自己，
 * 而子进程必须重启**入口脚本**，不能指向这里。
 */
import { spawn } from "node:child_process"
import { appendFileSync, mkdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"

/**
 * 抽样断点文件（2026-12-07）。
 *
 * 加它的原因很具体：全量抽样在这台机器上要几十分钟，中途任何一次打断（关窗口、
 * 机器换页卡住、手动 Ctrl-C）都会让已跑的模块**全部作废**，下一轮从第 1 个重来。
 * 一行一个模块，跑完就落盘；`--resume` 读它跳过已出分的模块。
 *
 * 放 `.focus-guard/tmp/` 而不是临时目录：临时目录会被系统清，而这里要跨进程、
 * 跨会话存在，直到整轮抽样收口。
 */
export function journalPath(repo) {
  return join(repo, '.focus-guard', 'tmp', 'survey-rows.jsonl')
}

/** 读断点：按模块相对路径去重，后写的覆盖先写的（同一模块重跑过）。 */
export function readJournal(file) {
  const map = new Map()
  let text = ''
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return map
  }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (row && row.rel) map.set(row.rel, row)
    } catch {
      /* 半行（进程被打断时写了一半）跳过，不影响其余 */
    }
  }
  return map
}

/** 追加一条。同步写：分片随时可能被杀，缓冲写等于没写。 */
export function appendJournal(file, row) {
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${JSON.stringify(row)}\n`)
}

/**
 * 这一条算不算「已完成」。超时与基线红**不算**——它们要的是调大 `--timeout` 后重跑，
 * 当成完成会把「没测成」永久固化成结论。
 */
export function isSettled(row) {
  if (!row) return false
  if (typeof row.score === 'number') return true
  return /没有可变异算子|没有任何测试文件触达/.test(row.skipped || '')
}

/**
 * 起 `jobs` 个分片子进程，合并结果。
 *
 * 为什么不是 worker_threads：被测的是子进程（`node --test`），线程里再 spawn 进程
 * 没有任何收益，反而多一层共享状态。
 */
export async function surveyParallel({ jobs, self, repo, args = [], journal, sandbox }) {
  const runs = Array.from({ length: jobs }, (_, i) => {
    return new Promise((resolve) => {
      const cp = spawn('node', [self, '--survey', '--shard', `${i}/${jobs}`, ...args], {
        cwd: repo,
        env: {
          ...process.env,
          ...(journal ? { FG_SURVEY_JOURNAL: journal } : {}),
          // 每个分片一个独立状态根：共用会把 78 个模块的临时产物挤在一处。
          ...(sandbox ? { FG_STATE_DIR: join(sandbox, `s${i}`) } : {}),
        },
      })
      let out = ''
      cp.stdout.on('data', (d) => {
        out += d
      })
      cp.stderr.on('data', (d) => process.stderr.write(d))
      cp.on('close', () => {
        const m = out.match(/__ROWS__([\s\S]*)$/)
        if (!m) {
          process.stderr.write(`[survey] 分片 ${i} 无结果（已出分的模块已进断点文件）\n`)
          resolve([])
          return
        }
        try {
          resolve(JSON.parse(m[1]))
        } catch {
          resolve([])
        }
      })
    })
  })
  const rows = (await Promise.all(runs)).flat()
  // 分片自己的 stdout 只在正常收尾时才有；被打断的分片只能靠断点文件找回已跑的部分。
  // 合并时以断点为准，stdout 补它没有的（`--jobs 1` 之外的旧路径）。
  if (journal) {
    const merged = readJournal(journal)
    for (const r of rows) if (r && r.rel && !merged.has(r.rel)) merged.set(r.rel, r)
    reportSurvey([...merged.values()])
    return
  }
  reportSurvey(rows)
}

/** 表格按得分升序：最薄的排最前，那才是要动手的地方。 */
export function reportSurvey(rows) {
  const scored = rows.filter((r) => typeof r.score === 'number').sort((a, b) => a.score - b.score)
  const skipped = rows.filter((r) => r.skipped)
  console.log('\n模块                                     变异体  杀掉   得分')
  for (const r of scored) {
    console.log(`${r.rel.padEnd(38)} ${String(r.total).padStart(5)} ${String(r.killed).padStart(5)} ${String(r.score).padStart(6)}%`)
  }
  const avg = scored.length ? scored.reduce((a, r) => a + r.score, 0) / scored.length : 0
  console.log(`\n可测模块 ${scored.length} 个，平均得分 ${avg.toFixed(1)}%；跳过 ${skipped.length} 个`)
  for (const r of skipped) console.log(`  跳过 ${r.rel}：${r.skipped.split('，')[0].slice(0, 50)}`)
}
