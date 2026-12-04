/**
 * 数据落点：审批单 / 心跳 / 卷宗 必须跟**会话工作区**走，不跟包安装位置走（2026-12-03）。
 *
 * 背景：这三处原先都按 `../../../../` 上溯 4 级，开发仓里正好是仓根所以看不出来；
 * 装进 `node_modules/.pnpm/focus-guard@x/node_modules/focus-guard/` 后落到包旁边，
 * 而审计（2026-11-15 起）落在用户工作区——同一套状态被劈成两半，重装即丢。
 *
 * 本文件锁四件事：
 *   ① 有 provider 时三处都落在 `<ws>/.focus-guard/`；
 *   ② 没有 provider 时回退包相对（不抛、不写死空路径）；
 *   ③ 心跳一旦解析就**锁死**（文件位置漂移比位置错更坏：读的人会以为插件死了）；
 *   ④ 审批按会话分流（同进程两个工作区各写各的，别把 B 的请示写进 A）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 测试必须重定向，否则会写进真实工作区（audit-isolation 守卫会抓）。
process.env.FG_APPROVAL_DIR = ''
delete process.env.FG_APPROVAL_DIR
delete process.env.FG_STATUS_FILE
delete process.env.FG_WORKSPACE_FILE
delete process.env.FG_PROJECT_DIR
// 宿主（WorkBuddy / Claude 兼容层）会设这两个，值指向**当前项目**。resolveProjectDir 从
// 2026-12-03 起把它们当 env 兜底（CLI/hooks 靠这个交工作区），所以这里必须清掉——
// 本文件测的是「一条来源都没有时不瞎猜」，带着宿主变量测的就不是这件事了。
delete process.env.CLAUDE_PROJECT_DIR
delete process.env.ZCODE_PROJECT_DIR

const { setAuditProjectDirProvider, resolveDataDir } = await import('../src/core/audit-writer.mjs')
const { createApprovalRequest, readApprovalRequest } = await import('../src/core/approvals.mjs')
const { workspaceFilePath, mergeWorkspace } = await import('../src/memory/workspace.mjs')

const box = mkdtempSync(join(tmpdir(), 'fg-data-home-'))
function wsOf(name) {
  const d = join(box, name)
  mkdirSync(d, { recursive: true })
  return d
}

/** 每个用例一个独立的 provider 映射，互不干扰。 */
function route(map) {
  setAuditProjectDirProvider((sid) => (sid ? map[sid] || '' : map.__recent || ''))
}

test('resolveDataDir：有 provider → 工作区下的 .focus-guard', () => {
  const ws = wsOf('ws-basic')
  route({ s1: ws })
  assert.equal(resolveDataDir('s1'), join(ws, '.focus-guard'))
})

test('resolveDataDir：未登记会话 → 空串（宁可回退，也别写进别人的项目）', () => {
  route({ s1: wsOf('ws-other') })
  assert.equal(resolveDataDir('s-unknown'), '')
})

test('resolveDataDir：不带 sid → 用最近工作区', () => {
  const ws = wsOf('ws-recent')
  route({ __recent: ws })
  assert.equal(resolveDataDir(), join(ws, '.focus-guard'))
})

test('审批单落在会话工作区，不在包旁边', () => {
  const ws = wsOf('ws-approval')
  route({ sess_appr: ws })
  const r = createApprovalRequest({ session: 'sess_appr', tool: 'Bash', command: 'rm -rf ./src' })
  assert.equal(r.file, join(ws, '.focus-guard', 'approvals', 'pending_request.json'))
  assert.ok(existsSync(r.file), 'pending 应真的写出来了')
  const back = JSON.parse(readFileSync(r.file, 'utf8'))
  assert.equal(back.session, 'sess_appr')
})

test('审批按会话分流：两个工作区各写各的', () => {
  const a = wsOf('ws-a')
  const b = wsOf('ws-b')
  route({ sa: a, sb: b })
  const ra = createApprovalRequest({ session: 'sa', tool: 'Bash', command: 'rm -rf ./x' })
  const rb = createApprovalRequest({ session: 'sb', tool: 'Bash', command: 'rm -rf ./y' })
  assert.ok(ra.file.startsWith(join(a, '.focus-guard')))
  assert.ok(rb.file.startsWith(join(b, '.focus-guard')))
  assert.notEqual(ra.file, rb.file, 'B 的请示不能覆盖 A 的')
})

test('卷宗落在 cwd 自己的 .focus-guard（hash 校验的前提）', () => {
  const ws = wsOf('ws-case')
  assert.equal(workspaceFilePath(ws), join(ws, '.focus-guard', 'workspace.json'))
  mergeWorkspace(ws, { constraints: ['先看后改'] })
  assert.ok(existsSync(join(ws, '.focus-guard', 'workspace.json')))
})

test('无 cwd、无 provider → 回退包相对（开发仓内的老行为，不能抛）', () => {
  setAuditProjectDirProvider(null)
  const f = workspaceFilePath()
  assert.ok(f.endsWith(join('.focus-guard', 'workspace.json')), `实际：${f}`)
})

test('心跳：解析一次后锁死，位置不随会话漂移', async () => {
  const first = wsOf('ws-beat-first')
  const second = wsOf('ws-beat-second')
  route({ __recent: first })
  // 用 query 绕开模块缓存，拿一个干净的实例（lockedFile 是模块级状态）
  const hb = await import(`../src/dsh/heartbeat.mjs?lock=${Date.now()}`)
  const p1 = hb.statusFilePath()
  assert.equal(p1, join(first, '.focus-guard', 'status.json'))
  route({ __recent: second })
  assert.equal(hb.statusFilePath(), p1, '第二个会话不能把心跳文件搬走')
})

test('心跳：无 provider 时回退包相对，而不是空串', async () => {
  setAuditProjectDirProvider(null)
  const hb = await import(`../src/dsh/heartbeat.mjs?fallback=${Date.now()}`)
  const f = hb.statusFilePath()
  assert.ok(f.endsWith(join('.focus-guard', 'status.json')), `实际：${f}`)
})

test('心跳：先无工作区（回退值不锁定），后有工作区必须切过去', async () => {
  // 回归锁：`apply()` 里第一次调用发生在 agent/created 之前，那时没有工作区。
  // 旧实现把那次回退值一起锁死 → 心跳永远写包旁，后面有会话也不改（probe5 实拍到的 bug）。
  setAuditProjectDirProvider(null)
  const hb = await import(`../src/dsh/heartbeat.mjs?late=${Date.now()}`)
  assert.ok(hb.statusFilePath().endsWith(join('.focus-guard', 'status.json')), '此时只能给回退值')
  const ws = wsOf('ws-late')
  route({ __recent: ws })
  assert.equal(
    hb.statusFilePath(),
    join(ws, '.focus-guard', 'status.json'),
    '有了工作区就该切过去——回退值不是结论',
  )
})

test('CLI 侧：没有 provider 时认 FG_PROJECT_DIR（probe7 抓到的半步）', async () => {
  // 插件进程靠 provider，CLI 进程没有会话、只能自己把「我在谁的项目里」写进 env
  // （`tools/focusguard.mjs` 从 cwd 向上找 `.focus-guard`）。
  // 2026-12-03 之前母版只读 provider → CLI 设了 env 也白设：
  // 插件把 pending 写进用户项目，人在同一个项目里敲 `focusguard pending` 读到空队列，
  // `approve` 报「没有待批请求」。链断在两个进程对同一句话的解析不一致上。
  setAuditProjectDirProvider(null)
  const ws = wsOf('ws-cli-env')
  const saved = process.env.FG_PROJECT_DIR
  process.env.FG_PROJECT_DIR = ws
  try {
    assert.equal(resolveDataDir(), join(ws, '.focus-guard'), 'CLI 交进来的工作区必须被认')
  } finally {
    if (saved === undefined) delete process.env.FG_PROJECT_DIR
    else process.env.FG_PROJECT_DIR = saved
  }
})

test('provider 注册后是唯一权威：它说不认识这个 sid，就不许退 env 猜', async () => {
  // 多会话宿主里「provider 不认识这个 sid」= 该会话没登记。此时退 env 才是把别人的日志写脏。
  const saved = process.env.FG_PROJECT_DIR
  process.env.FG_PROJECT_DIR = wsOf('ws-orphan-env')
  try {
    setAuditProjectDirProvider(() => '')
    assert.equal(resolveDataDir('never-registered'), '', '未登记会话应回空，不许退 env')
  } finally {
    setAuditProjectDirProvider(null)
    if (saved === undefined) delete process.env.FG_PROJECT_DIR
    else process.env.FG_PROJECT_DIR = saved
  }
})
