/**
 * 卷宗从 system 前缀改 pull（2026-11-21）：fg_workspace 工具能取到卷宗文本，并已注册。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs';
import { remove } from "../src/core/delete.mjs"

const { buildWorkspaceTool, registerGateTools } = await import('../src/dsh/tools.mjs')
const { workspaceHash } = await import('../src/memory/workspace.mjs')

function workspaceFor(dir, record) {
  const hash = workspaceHash(dir)
  mkdirSync(join(dir, '.focus-guard'), { recursive: true })
  const file = join(dir, '.focus-guard', 'workspace.json')
  writeFileSync(file, JSON.stringify({ workspace_hash: hash, ...record }))
  return file
}

// 2026-11-26：记忆未竣工这件事必须让模型看见（它不读 MEMORY-4.5-PLAN）。
// 这条锁住描述里的三句边界，防止下次改文案时被顺手删掉。
test('fg_workspace 描述声明「未竣工 / 只作线索 / 需重新取证」', () => {
  const { description } = buildWorkspaceTool()
  assert.match(description, /未竣工/, description)
  assert.match(description, /只作线索/, description)
  assert.match(description, /重新取证/, description)
})

test('fg_workspace 工具返回本工作区卷宗文本', () => {
  const dir = tempDir('ws-pull')
  try {
    const file = workspaceFor(dir, {
      // decisions 留在夹具里当**存量脏数据**：用它验证「下架后不再注入」，
      // 比删掉它更有价值（旧 workspace.json 就是这样带着一堆问句的）。
      decisions: ['本轮：把卷宗移出 system'],
      constraints: ['不要改判定'],
    })
    const prev = process.env.FG_WORKSPACE_FILE
    process.env.FG_WORKSPACE_FILE = file
    const tool = buildWorkspaceTool()
    const out = tool.execute({}, { agent: { session: { header: { cwd: dir } } } })
    assert.match(out.text, /\[FG-WORKSPACE\]/)
    assert.match(out.text, /不要改判定/)
    assert.doesNotMatch(out.text, /把卷宗移出 system/, '决策已下架（2026-11-26），存量不得注入')
    if (prev === undefined) delete process.env.FG_WORKSPACE_FILE
    else process.env.FG_WORKSPACE_FILE = prev
  } finally {
    remove(dir, { recursive: true, force: true })
  }
})

test('registerGateTools 注册表包含 fg_workspace', () => {
  const names = []
  const ctx = { tools: { register: (t) => names.push(t.name) } }
  const done = registerGateTools(ctx)
  assert.ok(done.includes('fg_workspace'))
  assert.ok(names.includes('fg_workspace'))
})

/**
 * 2026-12-07：只有快照、没有约束的卷宗，必须能取到快照。
 *
 * 这是 `decisions` 下架（11-26）之后的**真实常态**：`workspace.json` 里
 * `constraints` / `next_action` 全空，只剩 `snapshot` 一行。
 *
 * 旧实现 `if (!parts.length) return null` 把 `snap` 一起吞了——`parts` 只装约束/下一步，
 * 快照不在其中。于是工具兜底成「本工作区暂无卷宗」，**交接功能整个失效**，
 * 而 `handoff-quick.test.mjs` 的夹具恰好带了 `constraints: ['npm publish']`，
 * 一直绿着，把这条路径盖住了。夹具带一件不该带的配料，就能让一个死掉的功能看起来活着。
 */
test('只有快照没有约束时，fg_workspace 仍能取到交接快照', () => {
  const dir = tempDir('ws-snap-only')
  try {
    const file = workspaceFor(dir, {
      constraints: [],
      next_action: [],
      snapshot: { at: '2026-11-24T14:00:17.709Z', sid: 'sess-prev', toolCalls: 1, denies: 0, kpi: -390, delegateBudget: 0 },
    })
    const prev = process.env.FG_WORKSPACE_FILE
    process.env.FG_WORKSPACE_FILE = file
    const tool = buildWorkspaceTool()
    const out = tool.execute({}, { agent: { session: { header: { cwd: dir, id: 'sess-new' } } } })
    assert.match(out.text, /上次会话：sess-prev/, `换会话应看到交接快照，实际：${out.text}`)
    assert.doesNotMatch(out.text, /暂无卷宗/)
    // 同会话不该重复自己的快照（原语义不变），但**也不能说"暂无卷宗"**——
    // 文件在、快照在，只是按设计不重复自己。两种"没东西"必须分得清。
    const self = tool.execute({}, { agent: { session: { header: { cwd: dir, id: 'sess-prev' } } } })
    assert.doesNotMatch(self.text, /上次会话：sess-prev/, '同会话不重复自己的快照')
    assert.doesNotMatch(self.text, /暂无卷宗/, `有文件就不能说"暂无卷宗"，实际：${self.text}`)
    assert.match(self.text, /无本会话需要的交接信息/, `应说清是"不重复自己"，实际：${self.text}`)
    if (prev === undefined) delete process.env.FG_WORKSPACE_FILE
    else process.env.FG_WORKSPACE_FILE = prev
  } finally {
    remove(dir, { recursive: true, force: true })
  }
})

/**
 * 2026-12-07：锁住「卷宗不得回流到 system 前缀」。
 *
 * 上一轮实测（`prefix-lab.mjs`，134 个真实会话）发现：卷宗段是 FG 注入里**唯一**会抖的段
 * （61 次抖动 100% 落在它身上），根因是 `workspace.json` 每工作区一份、并发会话互相覆盖。
 * 11-21 的处置是 pull 化——**不是让它少变，是让它不进前缀**。
 *
 * 但此前只有「工具能返回卷宗」的测试，没有「前缀里没有卷宗」的测试。
 * 缺口在于：谁哪天顺手把 `renderWorkspaceSection` 加回 assemble 链，测试全绿，前缀却又开始抖。
 *
 * 判据取**段名白名单**而不是「搜 FG-WORKSPACE 字样」：后者会被注释和工具返回里的文案命中，
 * 前者只认真正 push 进 sections 的那一行。新增任何注入段都必须来这里登记。
 */
test('system 注入链只允许三段，卷宗不得回流前缀', () => {
  const ROOT = fileURLToPath(new URL('..', import.meta.url))
  const FILES = ['src/dsh/index.js', 'src/dsh/seams/prompt-rules.mjs', 'src/dsh/seams/runtime.mjs']
  const found = new Set()
  for (const rel of FILES) {
    const text = readFileSync(join(ROOT, rel), 'utf8')
    for (const m of text.matchAll(/name:\s*['"](focus-guard-[a-z-]+)['"]/g)) found.add(m[1])
  }
  assert.deepEqual(
    [...found].sort(),
    ['focus-guard-cost', 'focus-guard-fuse', 'focus-guard-rules'],
    '注入段白名单变了。卷宗（FG-WORKSPACE）已于 2026-11-21 改为 pull，' +
      '不得再进 system 前缀；新增段请先确认它不会随回合变化，再来这里登记。',
  )
})
