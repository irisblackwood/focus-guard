/**
 * `ci-parity` 的判据测试（2026-11-30）。
 *
 * 这组用例要钉住的不是「工具能跑」，而是三件容易烂掉的事：
 *  1) 块提取的**行号映射**——报点偏一行，人就会去改对的那一行；
 *  2) shell 归属——按 bash 判反引号是合法的，判据必须按 CI 实际用的 shell 判；
 *  3) 空转防线——没找到块时必须红，否则「解析器不认这份 YAML」会表现为一片绿。
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { extractRunBlocks, shellOf } from '../tools/ci-parity.mjs'

const TOOL = fileURLToPath(new URL('../tools/ci-parity.mjs', import.meta.url))

const YAML = [
  'jobs:', // 1
  '  publish:', // 2
  '    runs-on: windows-latest', // 3
  '    steps:', // 4
  '      - name: 一步', // 5
  '        shell: pwsh', // 6
  '        run: |', // 7
  '          $a = 1', // 8
  '          Write-Output "x"', // 9
  '      - name: 二步', // 10
  '        run: |', // 11
  '          node -v', // 12
  '', // 13
].join('\n')

test('块提取：行号指回原文，公共缩进被剥掉', () => {
  const blocks = extractRunBlocks(YAML)
  assert.equal(blocks.length, 2)
  assert.equal(blocks[0].line, 7)
  assert.deepEqual(
    blocks[0].body.map((b) => b.text),
    ['$a = 1', 'Write-Output "x"'],
  )
  // 第 8、9 行，不是 7、8——差一行就会让人改错行
  assert.deepEqual(
    blocks[0].body.map((b) => b.line),
    [8, 9],
  )
  assert.equal(blocks[1].body[0].text, 'node -v')
})

test('块提取：尾部空行不进脚本', () => {
  const blocks = extractRunBlocks(YAML)
  const last = blocks[1].body[blocks[1].body.length - 1]
  assert.equal(last.text, 'node -v')
})

test('shell 归属：pwsh 特征优先于 runner 默认', () => {
  assert.equal(shellOf('$env:PATH = "x"', ''), 'pwsh')
  assert.equal(shellOf('Write-Error "boom"', ''), 'pwsh')
  // bash 特征即使文件里有 windows-latest 也按 bash 判
  assert.equal(shellOf('set -e\nexport A=1', 'runs-on: windows-latest'), 'bash')
  // 没有特征时跟随 runner
  assert.equal(shellOf('node -v', 'runs-on: windows-latest'), 'pwsh')
  assert.equal(shellOf('node -v', 'runs-on: ubuntu-latest'), 'bash')
})

/** 造一个只有 workflows 的临时仓库，端到端跑工具。 */
function fixture(yml) {
  const dir = mkdtempSync(join(tmpdir(), 'fg-ci-test-'))
  mkdirSync(join(dir, '.github', 'workflows'), { recursive: true })
  writeFileSync(join(dir, '.github', 'workflows', 'publish.yml'), yml, 'utf8')
  return dir
}

function runTool(dir) {
  const r = spawnSync(process.execPath, [TOOL], { cwd: dir, encoding: 'utf8' })
  return { code: r.status, out: `${r.stdout}${r.stderr}` }
}

function hasPwsh() {
  try {
    execFileSync('pwsh', ['-NoProfile', '-Command', '1'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

test('端到端：合法脚本通过', (t) => {
  if (!hasPwsh()) return t.skip('本机没有 pwsh')
  const dir = fixture(YAML)
  const r = runTool(dir)
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /PASS/)
})

test('端到端：双引号里的反引号吃掉收尾引号，判红且指到行', (t) => {
  if (!hasPwsh()) return t.skip('本机没有 pwsh')
  // 3.5.4 发布闸第三次红的原形
  const bad = [
    'jobs:',
    '  publish:',
    '    runs-on: windows-latest',
    '    steps:',
    '      - run: |',
    '          $v = "3.5.4"',
    '          Write-Error "找不到 `+ focus-guard@$v`"',
    '',
  ].join('\n')
  const r = runTool(fixture(bad))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /publish\.yml:7/)
  assert.match(r.out, /terminator/)
})

test('端到端：一个块都没有时必须红（空转防线）', () => {
  const r = runTool(fixture('jobs:\n  publish:\n    runs-on: windows-latest\n'))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /没找到任何/)
})
