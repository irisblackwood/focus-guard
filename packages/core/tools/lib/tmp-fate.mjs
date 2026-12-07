/**
 * 「为什么还在 / 为什么不在了」的一句话结论（2026-12-07）
 *
 * 从 `tmp-why.mjs` 搬出来：那个文件已到 407 行（阈值 400），而这段是**纯计算**——
 * 拿一行的判定结果，产出一句话，不读账本、不碰文件系统、不起进程。
 * 混在 CLI 里只能靠注释分隔，搬出来之后它可以被单独测。
 *
 * 分派依据是「最后一件发生的事」，不是固定优先级：`keep`（保留现场）与
 * `reap`（一周后被 TTL 收走）会先后出现，固定优先级会把「已经被收走」说成
 * 「还在保留」。反查给出反向结论比没有结论更糟。
 */

/** 进程还在不在。`kill(pid, 0)` 只探测不投递，Windows 上也有效。 */
export function alive(pid) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export function fateOf(r) {
  if (!r.record) return ''
  // 先看释放这一支自己带的信息（dispose 行里能同时有失败与仍存在）
  if (r.lastEvent === 'reap') return '已被 scratch 按 TTL 回收（机制正常工作；说明它当时没被 dispose 删掉）'
  if (r.lastEvent === 'reap-fail') {
    return `TTL 回收失败：${r.reapFailed || 'UNKNOWN'}（被占用或权限不足，重试无用，要查谁握着它）`
  }
  if (r.lastEvent === 'dispose') {
    if (r.deleteFailed === 'SALVAGE_CAP') {
      // 逐项删有预算：每删一项就是一条回收站记录。超了就停手，剩下的交给 TTL。
      return '没删干净：逐项删超预算已停手（每项都会在回收站留一条记录），剩下的等 TTL 收'
    }
    if (r.deleteFailed === 'BULK_CONFIRM') {
      // 宿主批量删除保护：不是权限问题，也不是句柄占用，是「一次删太多，要人确认」。
      // 说成「等 TTL 收」会让人以为机制会自己好——它不会，得人工删或分次删。
      return '没删掉：宿主的批量删除保护要人工确认（一次删太多），不是泄漏也不是权限问题'
    }
    if (r.deleteFailed) return `dispose 释放失败：${r.deleteFailed}（当时没删掉，等 TTL 收）`
    if (r.leak) return `dispose 后仍在：${r.leak}（rm 返回了但文件没走，通常是句柄占用）`
    return r.onDisk
      ? '上次已释放；磁盘上这份是同名重建（后来又有一次运行造了它）'
      : '已释放，磁盘上也没有（账本留着记录，这正是"历史旧文件"）'
  }
  // 没有任何释放事件
  if (r.kept) return '作者主动保留（FG_KEEP_TMP=1）——这是排查现场，不是泄漏'
  if (alive(r.record.pid)) return '产生它的进程仍在运行（现役产物，正常）'
  return r.onDisk
    ? '产生它的进程已退出且没有释放记录——被 kill -9 或崩溃，由 scratch 按 TTL 收'
    : '账本记过，但磁盘上已不在（可能是 ledger 轮转前被清掉的；没有释放行说明不是本进程删的）'
}
