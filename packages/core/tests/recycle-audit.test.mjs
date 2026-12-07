/**
 * 回收站反查的判据（2026-12-07）。
 *
 * 这个工具的价值全在「标得准不准」上：它说的话会被拿去解释「回收站里为什么多了这些」。
 * 所以三件事必须钉住：
 *   ① `$I` 头是**版本号**（int64），不是字面量 `$I`——第一版按字面量判，三个真实条目
 *      全被判成坏数据，工具于是信心十足地报「共 0 条」；
 *   ② v1 / v2 两种布局都要读得出来；
 *   ③ 归类只按路径，不猜进程——`$I` 里没有进程信息，猜出来的「凶手」是编的。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseRecycleInfo, classifyRecyclePath, summarizeRecycle } from '../tools/lib/recycle-info.mjs'

/** 造一条 v2 的 `$I`：版本 8 / 大小 8 / FILETIME 8 / 字符数 4 / UTF-16 路径。 */
function infoV2(path, { size = 1234, at = 1796636420740 } = {}) {
  const chars = path.length
  const buf = Buffer.alloc(28 + chars * 2)
  buf.writeBigUInt64LE(2n, 0)
  buf.writeBigUInt64LE(BigInt(size), 8)
  buf.writeBigUInt64LE(BigInt(at + 11644473600000) * 10000n, 16)
  buf.writeUInt32LE(chars, 24)
  buf.write(path, 28, 'utf16le')
  return buf
}

/** v1：路径固定 520 字节、从 24 起。 */
function infoV1(path, { size = 9 } = {}) {
  const buf = Buffer.alloc(24 + 520)
  buf.writeBigUInt64LE(1n, 0)
  buf.writeBigUInt64LE(BigInt(size), 8)
  buf.writeBigUInt64LE(BigInt(1796636420740 + 11644473600000) * 10000n, 16)
  buf.write(path, 24, 'utf16le')
  return buf
}

test('解析：v2 读出路径、原大小与删除时刻', () => {
  const p = 'E:\\DSH\\focus-guard-main\\.focus-guard\\tmp\\fg-t-x\\a.txt'
  const r = parseRecycleInfo(infoV2(p, { size: 77, at: 1796636420740 }))
  assert.equal(r.version, 2)
  assert.equal(r.size, 77)
  assert.equal(r.path, p.replace(/\\/g, '/'), '路径统一成 /，报告里不再出现反斜杠')
  assert.equal(r.deletedAt, 1796636420740)
})

test('解析：v1 的固定宽度路径也要读得出来（只认 v2 会把老记录读成乱码）', () => {
  const p = 'C:\\Users\\x\\Desktop\\old.doc'
  const r = parseRecycleInfo(infoV1(p))
  assert.equal(r.version, 1)
  assert.equal(r.size, 9)
  assert.equal(r.path, p.replace(/\\/g, '/'))
})

test('解析：头不是 1/2、太短、空缓冲一律返回 null，不抛', () => {
  const bad = Buffer.alloc(40)
  bad.writeBigUInt64LE(7n, 0)
  assert.equal(parseRecycleInfo(bad), null, '版本号不认识就不猜')
  assert.equal(parseRecycleInfo(Buffer.alloc(10)), null)
  assert.equal(parseRecycleInfo(null), null)
})

test('归类：夹具 → 私有面 → 工作区外，按路径判而不是按时间猜', () => {
  const ws = 'E:/DSH/focus-guard-main'
  const a = classifyRecyclePath(`${ws}/.focus-guard/tmp/fg-t-runSurvey-1/.focus-guard/tmp/fg-t-blast-2/.ai`, ws)
  assert.equal(a.inWorkspace, true)
  assert.equal(a.label, '测试临时产物', '最具体的那条规则优先：先认夹具，再认私有面')

  const b = classifyRecyclePath('E:/DSH/focus-guard-main/.ai/CASE_FILE.md', ws)
  assert.equal(b.label, '私有面(.ai)')

  const c = classifyRecyclePath('C:/Users/x/Downloads/movie.mp4', ws)
  assert.equal(c.inWorkspace, false)
  assert.equal(c.label, '工作区外', '工作区外的东西不许被算进「测试弄脏的」')
})

test('汇总：通道恒为 Shell 回收，分组按条数降序', () => {
  const ws = 'E:/DSH/focus-guard-main'
  const entries = [
    parseRecycleInfo(infoV2(`${ws.replace(/\//g, '\\')}\\.focus-guard\\tmp\\fg-t-a\\x`, { size: 10 })),
    parseRecycleInfo(infoV2(`${ws.replace(/\//g, '\\')}\\.focus-guard\\tmp\\fg-t-b\\y`, { size: 20 })),
    parseRecycleInfo(infoV2('C:\\Users\\x\\a.txt', { size: 5 })),
  ]
  const s = summarizeRecycle(entries, ws)
  assert.equal(s.channel, 'shell-recycle')
  assert.equal(s.total, 3)
  assert.equal(s.inWorkspace, 2)
  assert.equal(s.bytes, 35)
  assert.equal(s.groups[0].label, '测试临时产物')
  assert.equal(s.groups[0].count, 2)
})
