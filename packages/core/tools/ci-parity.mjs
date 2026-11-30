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
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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

function have(cmd) {
  try {
    execFileSync(cmd, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { stdio: 'ignore' })
    return true
  } catch {
    try {
      execFileSync(cmd, ['-c', 'true'], { stdio: 'ignore' })
      return true
    } catch {
      return false
    }
  }
}

/**
 * 解析一段脚本。返回 `[{line, message}]`（line 是块内相对行号），语法无误返回空数组。
 * 返回 null 表示解释器不可用——调用方据此 skip，不据此判绿。
 */
function parseScript(shell, text, dir) {
  const file = join(dir, shell === 'pwsh' ? 'block.ps1' : 'block.sh')
  writeFileSync(file, `${text}\n`, 'utf8')
  try {
    if (shell === 'pwsh') {
      const script = [
        '$e = $null; $t = $null',
        `[System.Management.Automation.Language.Parser]::ParseFile('${file.replace(/'/g, "''")}', [ref]$t, [ref]$e) | Out-Null`,
        'if ($e.Count -gt 0) { $e | ForEach-Object { Write-Output ("{0}\t{1}" -f $_.Extent.StartLineNumber, $_.Message) }; exit 1 }',
      ].join('; ')
      try {
        execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' })
        return []
      } catch (e) {
        const out = String(e.stdout || '').trim()
        if (!out) return [{ line: 1, message: String(e.message || e).slice(0, 200) }]
        return out
          .split('\n')
          .map((l) => l.split('\t'))
          .filter((p) => p.length === 2)
          .map(([n, msg]) => ({ line: Number(n), message: msg.trim() }))
      }
    }
    try {
      execFileSync('bash', ['-n', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      return []
    } catch (e) {
      const msg = String(e.stderr || e.message || '').trim().split('\n').slice(0, 3).join(' ')
      return [{ line: 1, message: msg.slice(0, 200) }]
    }
  } finally {
    rmSync(file, { force: true })
  }
}

const files = existsSync(WF_DIR) ? readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f)).map((f) => join(WF_DIR, f)) : []
const dir = mkdtempSync(join(tmpdir(), 'fg-ci-'))
const findings = []
let checked = 0
const skipped = []
const havePwsh = have('pwsh')
const haveBash = have('bash')

try {
  for (const abs of files) {
    const rel = abs.slice(ROOT.length + 1).replace(/\\/g, '/')
    const text = readFileSync(abs, 'utf8')
    for (const block of extractRunBlocks(text)) {
      const src = block.body.map((b) => b.text).join('\n')
      if (!src.trim()) continue
      const shell = shellOf(src, text)
      if ((shell === 'pwsh' && !havePwsh) || (shell === 'bash' && !haveBash)) {
        skipped.push(`${rel}:${block.line}（${shell}，本机没有该解析器）`)
        continue
      }
      checked++
      for (const err of parseScript(shell, src, dir)) {
        const at = block.body[Math.max(0, err.line - 1)]?.line ?? block.line
        findings.push({ file: rel, line: at, shell, message: err.message })
      }
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}

if (AS_JSON) {
  console.log(JSON.stringify({ checked, skipped, findings }, null, 2))
  process.exit(findings.length ? 1 : 0)
}

console.log(`[ci-parity] workflow 脚本 ${checked} 块（pwsh ${havePwsh ? '有' : '无'} / bash ${haveBash ? '有' : '无'}）`)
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
