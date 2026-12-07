/**
 * 版本真值的取法（2026-12-07）
 *
 * 锁住的是一条**边界**：攒批段（自述「未发布」）不是已推送版本，不能当真值。
 * 否则「开一段 CHANGELOG」就等于「宣布版本已升」，逼着人先还债再发版才能写文档。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changelogHeadVersion } from '../tools/lib/changelog-head.mjs'

const DOC = (head, state, body = '') => `${head}\n\n> 发布状态：**${state}**——测试夹具。\n\n${body}`

test('攒批段（发布状态：未发布）不算真值，取下一段已发布的', () => {
  const text = [
    DOC('## 3.5.6 · 2026-12-07', '未发布'),
    DOC('## 3.5.5 · 2026-12-06', '已发布'),
    DOC('## 3.5.4 · 2026-11-27', '已发布'),
  ].join('\n')
  assert.equal(changelogHeadVersion(text), '3.5.5')
})

test('首段就是已发布时，直接取它', () => {
  const text = [DOC('## 3.5.5 · 2026-12-06', '已发布'), DOC('## 3.5.4 · 2026-11-27', '已发布')].join('\n')
  assert.equal(changelogHeadVersion(text), '3.5.5')
})

test('正文深处提到「未发布」不算——只有段首元数据里的才算', () => {
  // 3.5.5 段的正文真的写过「攒批段首行写着『未发布』」这句。
  // 用全文匹配就会把这段已发布的段误判成攒批段，一路跳过到 3.5.4。
  const text = DOC('## 3.5.5 · 2026-12-06', '已发布', '> 附注：攒批段首行写着「未发布」，只要开段就被逼升号。\n')
  assert.equal(changelogHeadVersion(text), '3.5.5')
})

test('全是攒批段时返回 null，不猜一个', () => {
  const text = [DOC('## 3.5.6 · 2026-12-07', '未发布'), DOC('## 3.5.7 · 2026-12-08', '未发布')].join('\n')
  assert.equal(changelogHeadVersion(text), null)
})

test('没有带号的段时返回 null', () => {
  assert.equal(changelogHeadVersion('# 变更记录\n\n## 未发布\n\n正文\n'), null)
  assert.equal(changelogHeadVersion(''), null)
})
