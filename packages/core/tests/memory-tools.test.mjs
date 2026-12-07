/**
 * 记忆三件工具的成对用例（2026-12-07，3.5.6 · B 组第 4 条）。
 *
 * 覆盖 `memory-audit` 与 `memory-recall-eval`。两条共同的判据是——
 * **没有数据时工具必须敢报红**：`OK` 只代表文件在，召回率只在有标注时才算。
 * 这一条是本仓栽过的坑：空语料上的 100% 被读成「检索方案已验证」。
 *
 * 夹具走 `FG_REPO_ROOT` / `FG_WORKSPACE_FILE` / `FG_CASE_FILE` / `FG_SESSIONS_DIR`：
 * 真仓库的 `.focus-guard/` 是私有面，测试既不该读它，更不该往里面写。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zstdCompressSync } from 'node:zlib'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const AUDIT = join(HERE, '../tools/memory-audit.mjs')
const RECALL = join(HERE, '../tools/memory-recall-eval.mjs')

/** 一份最小仓库：三个载体齐全，卷宗内容由调用方给。 */
function repo(decisions) {
  const dir = tempDir('memory')
  mkdirSync(join(dir, '.focus-guard'), { recursive: true })
  mkdirSync(join(dir, '.ai/library'), { recursive: true })
  writeFileSync(
    join(dir, '.focus-guard', 'workspace.json'),
    JSON.stringify({ workspace_hash: 'abc123', decisions, constraints: [], next_action: [] }),
  )
  mkdirSync(join(dir, '.ai'), { recursive: true })
  writeFileSync(join(dir, '.ai', 'CASE_FILE.md'), '# 卷宗\n\n## 【一】目标\n\n前缀稳定。\n')
  writeFileSync(join(dir, '.ai/library', 'README.md'), '# 库\n')
  return dir
}

test('卷宗只剩无标签存量 → STALE 并 exit 2；干净卷宗 → OK 并 exit 0', () => {
  const dirty = repo(['这轮人类指令原文 abc', '?UI？'])
  const r1 = spawnSync('node', [AUDIT], { encoding: 'utf8', env: { ...process.env, FG_REPO_ROOT: dirty } })
  remove(dirty, { recursive: true, force: true })
  assert.equal(r1.status, 2, `存量待清理要 exit 2（≠ 坏了）：${r1.stdout}`)
  assert.match(r1.stdout, /STALE/)
  assert.match(r1.stdout, /存量指令原文 2/)

  const clean = repo(['[goal] 发布 3.5.6', '[note] 测试先于实现'])
  const r2 = spawnSync('node', [AUDIT], { encoding: 'utf8', env: { ...process.env, FG_REPO_ROOT: clean } })
  remove(clean, { recursive: true, force: true })
  assert.equal(r2.status, 0, r2.stdout)
  assert.match(r2.stdout, /带标签结论 2/)
  assert.doesNotMatch(r2.stdout, /STALE/)
})

test('召回评测：语料为空 → 结论无效并 exit 2，绝不打印召回率', () => {
  const dir = repo([])
  const empty = join(dir, 'empty')
  mkdirSync(empty, { recursive: true })
  const r = spawnSync('node', [RECALL], {
    encoding: 'utf8',
    env: { ...process.env, FG_WORKSPACE_FILE: join(empty, 'none.json'), FG_CASE_FILE: join(empty, 'none.md'), FG_SESSIONS_DIR: empty },
  })
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 2, `空语料必须 exit 2：${r.stdout}`)
  assert.match(r.stdout, /结论无效/)
  assert.doesNotMatch(r.stdout, /Recall@/, '没有标注就不许给数——空集上的 100% 会被读成「已验证」')
})

test('召回评测：有带标签结论 + 有查询 → 指标可复算（同输入两次同值）', () => {
  const dir = repo(['[goal] 前缀稳定 注入块 锚点 失效 修复'])
  writeFileSync(join(dir, '.ai/library', 'README.md'), '# 库\n')
  // 查询来自会话记录：与卷宗条目共享词项，标注应 ≥1 条
  const sess = [dir, 's-q']
  mkdirSync(join(...sess), { recursive: true })
  const text = [
    { type: 'session', id: 's-q' },
    { type: 'user/message', data: { message: { content: '前缀稳定 注入块 锚点 失效 应该怎么修复' } } },
  ]
    .map((l) => JSON.stringify(l))
    .join('\n')
  writeFileSync(join(...sess, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(text + '\n')))
  const env = {
    ...process.env,
    FG_WORKSPACE_FILE: join(dir, '.focus-guard', 'workspace.json'),
    FG_CASE_FILE: join(dir, '.ai', 'CASE_FILE.md'),
    FG_SESSIONS_DIR: dir,
  }
  const a = spawnSync('node', [RECALL, '--json'], { encoding: 'utf8', env })
  const b = spawnSync('node', [RECALL, '--json'], { encoding: 'utf8', env })
  remove(dir, { recursive: true, force: true })
  assert.equal(a.status, 0, a.stdout)
  const ja = JSON.parse(a.stdout)
  const jb = JSON.parse(b.stdout)
  // 两条 unit：卷宗里的那条结论 + CASE 的「【一】目标」段；两者都与查询共享词项。
  assert.equal(ja.units, 2)
  assert.ok(ja.labelled >= 1, '查询与语料共享五个词项，标注不该是 0')
  assert.equal(ja.conclusionInvalid, null)
  assert.deepEqual(
    ja.methods.map((m) => [m.name, m.recallAtK]),
    jb.methods.map((m) => [m.name, m.recallAtK]),
    '同输入同输出：指标必须可复算',
  )
})
