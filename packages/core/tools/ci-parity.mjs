#!/usr/bin/env node
/**
 * CI 脚本离线解析（2026-11-30）
 *
 * ## 为什么需要
 *
 * 3.5.4 的发布闸连红三次，每次都不是功能问题，而是「本地绿、CI 红」。第三次最典型：
 * `publish.yml` 里 `Write-Error "… 找不到 `+ focus-guard@$v`"`，反引号被 pwsh 当成转义符，
 * 吃掉收尾引号，整段脚本 `string is missing the terminator` —— 脚本**解析阶段**就断了，
 * `npm publish` 一行都没跑。
 *
 * 那行只在发布失败时走到，平时没有任何东西看它一眼。所以「错误处理」本身成了新的错误源：
 * **失败路径没人跑过，它是不是语法正确，全靠运气。**
 *
 * ## 判据
 *
 * 每个 `run: |` 块交给对应 shell 的解析器过一遍，不执行、只看语法。
 * 解析器由环境决定（有 pwsh 用 pwsh，有 bash 用 bash）；缺哪个就跳过哪类，并说明跳过了。
 *
 * 为什么不用「任一 shell 能解析就算过」：反引号那例在 bash 里是合法的命令替换，
 * `bash -n` 会通过。**判据必须按 CI 实际会用的那个 shell 判，否则等于没判。**
 *
 * ## 不做的
 *
 * 单行 `run: node -v && …` 不查：那是 shell 命令拼接，语法由 shell 自己管，且没有块结构
 * 可供定位。块（`run: |`）才是本仓写多行逻辑的地方。
 */
import { remove } from '../src/core/delete.mjs'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tempDir } from '../src/core/temp.mjs'

const ROOT = process.cwd()
const WF_DIR = join(ROOT, '.github', 'workflows')
const AS_JSON = process.argv.includes('--json')

/** 按缩进抓 `run: |` 块；返回每块的行号与原文（保持块内相对行号可回溯）。 */
export function extractRunBlocks(text) {
  const lines = text.split(/\r?\n/)
  const blocks = []
  for (let i = 0; i < lines.length; i++) {
    // `- run: |`（列表项内联）与 `run: |`（独立一行）都是常见写法，两种都认。
    const m = /^(\s*)(?:-\s+)?run:\s*\|[-+]?\s*$/.exec(lines[i])
    if (!m) continue
    const keyIndent = lines[i].indexOf('run:')
    const body = []
    let j = i + 1
    for (; j < lines.length; j++) {
      const line = lines[j]
      if (line.trim() === '') {
        body.push({ text: '', line: j + 1 })
        continue
      }
      const indent = line.length - line.trimStart().length
      if (indent <= keyIndent) break
      body.push({ text: line, line: j + 1 })
    }
    // 去掉尾部空行，避免把块后的空行算进脚本
    while (body.length && body[body.length - 1].text === '') body.pop()
    const indent = body.length ? body[0].text.length - body[0].text.trimStart().length : 0
    blocks.push({
      line: i + 1,
      body: body.map((b) => ({ text: b.text.slice(indent), line: b.line })),
    })
    i = j - 1
  }
  return blocks
}

/** 判断这段块该由谁解析。特征优先，其次看 runner 默认 shell。 */
export function shellOf(blockText, fileText) {
  if (/\$env:|\bWrite-(Error|Output|Host)\b|\[ref\]|\bGet-[A-Z]|\bpwsh\b/.test(blockText)) return 'pwsh'
  if (/^#!.*\b(bash|sh)\b|^\s*set -e|\bexport [A-Z_]+=/.test(blockText)) return 'bash'
  return /windows-latest/.test(fileText) ? 'pwsh' : 'bash'
}

/**
 * 解析一段脚本（bash 用）。返回 `[{line, message}]`（块内相对行号），语法无误返回空数组。
 * 抛错表示解释器不可用——调用方据此 skip，不据此判绿。
 */
function parseBash(text, file) {
  writeFileSync(file, `${text}\n`, 'utf8')
  try {
    execFileSync('bash', ['-n', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return []
  } catch (e) {
    if (e && e.code === 'ENOENT') throw e
    const msg = String(e.stderr || e.message || '').trim().split('\n').slice(0, 3).join(' ')
    return [{ line: 1, message: msg.slice(0, 200) }]
  }
}

/**
 * 全部 pwsh 块**一次调用**解析（2026-12-05）。
 *
 * 旧写法是每块 spawn 一次 `pwsh -Command`：实测 pwsh 冷启动约 400ms，4 块就是 1.6s，
 * 占整道闸的 80%。语法解析本来是无状态纯函数，没有任何理由按块重启解释器——
 * 那是「一次一件事」的写法，不是判据要求的。
 *
 * 判据没变：仍是**每块独立** ParseFile（不是一个文件里拼起来），所以块之间的
 * 未闭合引号不会串味。只有解释器进程被复用。
 *
 * 返回 `Map<文件, [{line, message}]>`；`pwsh` 不存在时抛 ENOENT，由调用方转成 skip。
 */
function parsePwshBatch(files) {
  if (!files.length) return new Map()
  const list = files.map((f) => `'${f.replace(/'/g, "''")}'`).join(',')
  const driver = join(dirname(files[0]), 'driver.ps1')
  writeFileSync(
    driver,
    [
      '$bad = 0',
      `foreach ($f in @(${list})) {`,
      '  $e = $null; $t = $null',
      '  [System.Management.Automation.Language.Parser]::ParseFile($f, [ref]$t, [ref]$e) | Out-Null',
      '  if ($e.Count -gt 0) { $bad = 1; foreach ($x in $e) {',
      '    Write-Output ("{0}`t{1}`t{2}" -f $f, $x.Extent.StartLineNumber, ($x.Message -replace "`r?`n", " "))',
      '  } }',
      '}',
      'exit $bad',
    ].join('\n'),
    'utf8',
  )
  const out = new Map(files.map((f) => [f, []]))
  try {
    execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', driver], { encoding: 'utf8' })
  } catch (e) {
    if (e && e.code === 'ENOENT') throw e
    for (const line of String(e.stdout || '').split('\n')) {
      const [file, n, ...rest] = line.split('\t')
      if (!file || !n || !out.has(file)) continue
      out.get(file).push({ line: Number(n), message: rest.join('\t').trim().slice(0, 200) })
    }
  }
  return out
}

const files = existsSync(WF_DIR) ? readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f)).map((f) => join(WF_DIR, f)) : []
const dir = tempDir('ci')
const findings = []
const skipped = []
let checked = 0

/** 先把所有块摊平：`{ rel, line, shell, src, body }`。解析阶段一次一份，执行阶段按 shell 归堆。 */
const jobs = []
for (const abs of files) {
  const rel = abs.slice(ROOT.length + 1).replace(/\\/g, '/')
  const text = readFileSync(abs, 'utf8')
  for (const block of extractRunBlocks(text)) {
    const src = block.body.map((b) => b.text).join('\n')
    if (!src.trim()) continue
    jobs.push({ rel, line: block.line, body: block.body, src, shell: shellOf(src, text) })
  }
}

try {
  const pwshJobs = jobs.filter((j) => j.shell === 'pwsh')
  const bashJobs = jobs.filter((j) => j.shell === 'bash')

  // pwsh：写盘 → 一次调用 → 回填
  const pwshFiles = pwshJobs.map((j, i) => {
    const f = join(dir, `pw-${i}.ps1`)
    writeFileSync(f, `${j.src}\n`, 'utf8')
    return f
  })
  try {
    const errs = parsePwshBatch(pwshFiles)
    checked += pwshJobs.length
    pwshJobs.forEach((j, i) => {
      for (const err of errs.get(pwshFiles[i]) || []) {
        const at = j.body[Math.max(0, err.line - 1)]?.line ?? j.line
        findings.push({ file: j.rel, line: at, shell: 'pwsh', message: err.message })
      }
    })
  } catch {
    for (const j of pwshJobs) skipped.push(`${j.rel}:${j.line}（pwsh，本机没有该解析器）`)
  }

  // bash：`bash -n` 一次只认一个文件（多传的参数会被当成脚本入参），逐块跑，本身很便宜。
  for (const [i, j] of bashJobs.entries()) {
    const f = join(dir, `ba-${i}.sh`)
    try {
      const errs = parseBash(j.src, f)
      checked += 1
      for (const err of errs) {
        const at = j.body[Math.max(0, err.line - 1)]?.line ?? j.line
        findings.push({ file: j.rel, line: at, shell: 'bash', message: err.message })
      }
    } catch {
      skipped.push(`${j.rel}:${j.line}（bash，本机没有该解析器）`)
    } finally {
      remove(f, { force: true })
    }
  }
} finally {
  // 清理失败不许把整条闸带崩（2026-12-05）：宿主的批量删除保护按「一次工具调用累计
  // 50 次删除」判定，跑在一条长命令链里时，前面的步骤可能已经把这个额度用光——
  // 这时 `rmSync` 抛的是裸 Error，没接住就整条 gate:fast 退出，真正的结论反而看不到。
  // 删不掉只是留个临时目录（TTL 会收），不能因为留垃圾就没结论。
  if (!remove(dir)) console.log('[ci-parity] 临时目录未能删除（宿主删除保护），留给 TTL 回收')
}

if (AS_JSON) {
  console.log(JSON.stringify({ checked, skipped, findings }, null, 2))
  process.exit(findings.length ? 1 : 0)
}

console.log(`[ci-parity] workflow 脚本 ${checked} 块已解析${skipped.length ? `，跳过 ${skipped.length} 块` : ''}`)
if (skipped.length) {
  console.log(`[ci-parity] 跳过 ${skipped.length} 块（本机缺解析器，未判）`)
  for (const s of skipped) console.log(`  ${s}`)
}

// 空转防线：一个块都没找到时，绿是假的——解析器可能已经不认这份 YAML 的写法了。
if (checked === 0 && skipped.length === 0) {
  console.error('[ci-parity] ❌ 没找到任何 `run: |` 块——解析器失效，不是「没有问题」')
  process.exit(1)
}

if (findings.length) {
  console.error(`[ci-parity] ❌ ${findings.length} 处脚本解析失败（CI 上会在这里断，本地却看不出来）：`)
  for (const f of findings) console.error(`  ${f.file}:${f.line}  [${f.shell}] ${f.message}`)
  process.exit(1)
}

console.log('[ci-parity] PASS：脚本块全部可被对应 shell 解析')
