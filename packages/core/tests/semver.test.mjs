/**
 * 版本比较（2026-12-06）——预发布语义只有这一份实现，就必须有判据盯着它。
 *
 * 为什么值得单独一条：`3.5.5-vega.1` 一进发布面，三处旧比较器同时失效，且**失效方式都是静默的**：
 * `split('.').map(Number)` 得到 `NaN`，`NaN >= 0` 为假（假红），`NaN < 0` 也为假（漏报），
 * 段数不等于 3 时直接 `return 0`（当相等）。三种都表现为「闸还在，只是不判了」。
 *
 * 判据只锁顺序，不锁实现：这里写的是 semver 2.0.0 §11 的结论，不是本实现的内部结构。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cmpVersion, baseVersion, isPrerelease, parseVersion } from '../tools/lib/semver.mjs'

test('预发布顺序：同核心内按序号，且永远低于正式版', () => {
  // 序号按数值比，不是字符串比——`-10` 必须大于 `-9`。
  assert.equal(cmpVersion('3.5.5-vega.2', '3.5.5-vega.10'), -1)
  assert.equal(cmpVersion('3.5.5-vega.10', '3.5.5-vega.9'), 1)
  // 预发布 < 同核心正式版：正式版一发布，前面的预发布自动变旧。
  assert.equal(cmpVersion('3.5.5-vega.1', '3.5.5'), -1)
  assert.equal(cmpVersion('3.5.5', '3.5.5-vega.1'), 1)
  // 核心更高者更大，与预发布无关。
  assert.equal(cmpVersion('3.5.5-vega.1', '3.5.4'), 1)
  assert.equal(cmpVersion('3.5.4', '3.5.5-vega.1'), -1)
})

test('语义化细节：数字标识符低于字母；前缀相同则短的更低', () => {
  assert.equal(cmpVersion('1.0.0-1', '1.0.0-alpha'), -1)
  assert.equal(cmpVersion('1.0.0-alpha', '1.0.0-alpha.1'), -1)
  assert.equal(cmpVersion('1.0.0-alpha.1', '1.0.0-beta'), -1)
  assert.equal(cmpVersion('1.0.0-alpha', '1.0.0-alpha'), 0)
})

test('解析不了就不判：返回 0，不把解析失败当落后', () => {
  assert.equal(cmpVersion('', '3.5.5'), 0)
  assert.equal(cmpVersion('3.5', '3.5.5'), 0)
  assert.equal(cmpVersion(null, '3.5.5'), 0)
  assert.equal(parseVersion('3.5.5-vega.1').pre.length, 2)
  assert.deepEqual(parseVersion('3.5.5').pre, [])
})

test('取正式版本号与预发布判定：CHANGELOG 段标题靠它对齐', () => {
  assert.equal(baseVersion('3.5.5-vega.1'), '3.5.5')
  assert.equal(baseVersion('3.5.5'), '3.5.5')
  assert.equal(isPrerelease('3.5.5-vega.1'), true)
  assert.equal(isPrerelease('3.5.5'), false)
})
