import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs';
import { remove } from "../src/core/delete.mjs"

// 3.5.3：legacy:audit 是「旧写法」的唯一判据，它自己必须先被证明会红。
// 活仓库零残留不等于检查有效——这是本仓反复吃亏的那一条（docs-lint.test.mjs 同款理由）。
const { scanRetired, scanAnchors, matchesAllow, walkScope } = await import('../tools/lib/legacy-core.mjs')
const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/legacy-audit.mjs')

function fixture(files) {
  const root = tempDir('legacy')
  for (const [rel, text] of Object.entries(files)) {
    const full = join(root, rel)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, text)
  }
  return { root, cleanup: () => remove(root, { recursive: true, force: true }) }
}

const ENTRY = {
  id: 'old-name',
  from: '3.5.3',
  why: '测试用',
  patterns: ['oldThing'],
  allow: ['CHANGELOG.md'],
}

test('退役名：该报的必须报；台账自豁免；allow 与 legacy:ok 就地豁免', () => {
  const { root, cleanup } = fixture({
    'packages/core/docs/RETIRED.json': '{"entries":[]}',
    'src/a.mjs': 'const x = oldThing()\n',
    'src/b.mjs': 'const y = oldThing() // legacy:ok 就地豁免\n',
    'CHANGELOG.md': '旧名 oldThing 改成了 newThing\n',
  })
  try {
    const files = ['packages/core/docs/RETIRED.json', 'src/a.mjs', 'src/b.mjs', 'CHANGELOG.md']
    const found = scanRetired(root, files, [ENTRY])
    const where = found.map((f) => `${f.file}:${f.line}`)
    assert.deepEqual(where, ['src/a.mjs:1'], '只应报 src/a.mjs:1')
  } finally {
    cleanup()
  }
})

test('行号锚点：越界必报，未越界不报，missing-file 单列', () => {
  const { root, cleanup } = fixture({
    'src/short.mjs': 'a\nb\nc\n',
    'docs/x.md': ['`short.mjs:2` 有效', '`short.mjs:99` 越界', '`gone.mjs:5` 找不到', '`short.mjs:99` 讲历史 legacy:ok'].join('\n'),
  })
  try {
    const files = ['src/short.mjs', 'docs/x.md']
    const found = scanAnchors(root, files)
    assert.deepEqual(
      found.map((f) => `${f.kind}:${f.anchor}`),
      ['line-overflow:short.mjs:99', 'missing-file:gone.mjs:5'],
    )
  } finally {
    cleanup()
  }
})

// 2026-12-07（3.5.6 · B 组第 1 条）：补两条——台账自豁免与「台账坏了宁可崩」。
// 前者是台账的定义（它必须写下旧名，否则记不住任何东西）；
// 后者是这道闸最容易退化的方式：读不动就当成空台账，于是永远报「0 处」。
test('台账自豁免：RETIRED.json 自己写下旧名不算残留', () => {
  const { root, cleanup } = fixture({
    'packages/core/docs/RETIRED.json': JSON.stringify({ entries: [] }),
    'src/a.mjs': 'const x = oldThing()\n',
  })
  try {
    const found = scanRetired(root, ['packages/core/docs/RETIRED.json', 'src/a.mjs'], [ENTRY])
    assert.deepEqual(found.map((f) => f.file), ['src/a.mjs'], '台账本身必须能写旧名')
  } finally {
    cleanup()
  }
})

test('台账损坏 → 大声失败，不许当成「空台账」报 0 处', async () => {
  const { loadLedger } = await import('../tools/lib/legacy-core.mjs')
  const { root, cleanup } = fixture({ 'packages/core/docs/RETIRED.json': '{"entries": [ 少一个括号' })
  try {
    assert.throws(() => loadLedger(root), '坏台账必须抛：静默空表 = 永远零残留')
  } finally {
    cleanup()
  }
})

test('allow 模式：精确、目录前缀、通配后缀', () => {
  assert.ok(matchesAllow('docs/archive/a.md', 'docs/archive/*'))
  assert.ok(matchesAllow('CHANGELOG.md', 'CHANGELOG.md'))
  assert.ok(!matchesAllow('docs/CHANGELOG.md', 'CHANGELOG.md'), '精确模式不得命中同名的其它路径')
  assert.ok(matchesAllow('a/b/c.md', '*.md'))
})

// 2026-11-26：walkScope 改成复用 import-graph 的 walk 后，默认扩展名是 JS 系，
// 文档整个退出扫描面，闸门却报「0 处」——扫了个空也是绿。下面这条钉住扫描面本身。
test('扫描面：md 与 json 必须在内，否则等于没扫', () => {
  const { root, cleanup } = fixture({
    'src/a.mjs': 'x\n',
    'docs/b.md': '# 标题\n',
    'conf/c.json': '{}\n',
    'docs/archive/skip.md': '旧材料\n',
  })
  try {
    const found = walkScope(root).sort()
    assert.deepEqual(found, ['conf/c.json', 'docs/b.md', 'src/a.mjs'])
  } finally {
    cleanup()
  }
})

// 2026-12-07（3.5.6 · A 组第 1 条的延伸）：入口层也要有断言。
// 上面几条测的都是 `legacy-core` 的判据；入口把仓库根指错时，那些判据全绿而闸门照样假绿
// ——「扫了别处 → 0 处 → 绿」是本仓反复吃亏的形态，所以入口要单独钉一次。
test('入口：按 FG_REPO_ROOT 扫指定仓库，有残留 → exit 1，干净 → exit 0', () => {
  const dirty = fixture({
    'packages/core/docs/RETIRED.json': JSON.stringify({ entries: [ENTRY] }),
    'src/a.mjs': 'const x = oldThing()\n',
  })
  const r1 = spawnSync('node', [TOOL, '--brief', '--strict'], {
    encoding: 'utf8',
    env: { ...process.env, FG_REPO_ROOT: dirty.root },
  })
  dirty.cleanup()
  assert.equal(r1.status, 1, `有残留必须红：${r1.stdout}${r1.stderr}`)
  assert.match(r1.stdout, /旧写法 1 处/)

  const clean = fixture({
    'packages/core/docs/RETIRED.json': JSON.stringify({ entries: [ENTRY] }),
    'src/a.mjs': 'const x = newThing()\n',
  })
  const r2 = spawnSync('node', [TOOL, '--brief', '--strict'], {
    encoding: 'utf8',
    env: { ...process.env, FG_REPO_ROOT: clean.root },
  })
  clean.cleanup()
  assert.equal(r2.status, 0, r2.stdout)
  assert.match(r2.stdout, /旧写法 0 处/)
})
