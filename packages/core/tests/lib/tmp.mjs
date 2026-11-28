// FocusGuard · 临时资源统一入口（2026-11-28）
//
// 问题：测试里有 **158 个 `mkdtempSync` 创建点**，各写各的前缀
// （`fg-admit-`、`fg-docs-`、`fg-ws-pull-`、`fg-case-audit-`…），命名没有标准。
// 清理只能靠 `staleCleanup` 事后按名字猜，而名字是自由发挥的——
// `rf-new-${pid}.txt` 这种前缀后缀都不匹配的，一次都没被清过。
//
// 更糟的是「谁造谁删」的约定只覆盖 78/115 个测试：剩下的 37 个造完就走，
// 靠兜底。而兜底此前把目录整类排除（`mkdtempSync` 造的目录没有后缀），
// 于是实测跑 3 个测试文件就留 8 个目录，永远清不掉。
//
// 这个模块把「造」和「删」绑在一处：
//   · 命名统一 `fg-t-<tag>-…`，与用户可能自建的文件彻底分开（`fg-t-` 比 `fg-` 独特）
//   · 进程退出时自删，不依赖测试作者记得写 `after()`
//   · 进程被 kill（不留 exit 钩子）时，由 `staleCleanup` 的 `fg-t-` 规则收尾
//
// 用法：
//   const dir = tmpDir('lite')            // %TEMP%\fg-t-lite-XXXXXX
//   const log = tmpFile('lite-audit', 'log')  // %TEMP%\fg-t-lite-audit-<pid>-0.log
//
// 排查现场时设 `FG_KEEP_TMP=1` 跳过自删。
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SCRATCH_TMP_PREFIX as P } from "../../src/core/scratch.mjs";

const created = [];
let hooked = false;
let seq = 0;

/** exit 钩子只在第一次真正造东西时才挂——空进程不该多一个监听器。 */
function arm() {
  if (hooked) return;
  hooked = true;
  process.on("exit", () => {
    if (process.env.FG_KEEP_TMP) return;
    for (const p of created) {
      try {
        rmSync(p, { recursive: true, force: true });
      } catch {}
    }
  });
}

/** tag 只留字母数字下划线横线：它会进文件名，也会进 staleCleanup 的判据。 */
function normTag(tag) {
  return String(tag || "x").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24) || "x";
}

/** 造一个临时目录，进程退出即删。 */
export function tmpDir(tag = "x") {
  arm();
  const d = mkdtempSync(join(tmpdir(), `${P}${normTag(tag)}-`));
  created.push(d);
  return d;
}

/**
 * 给一个临时文件路径（**不创建**）。
 * 不创建是有意的：多数测试要的是「交给被测代码去写」的路径。
 */
export function tmpFile(tag = "x", ext = "tmp") {
  arm();
  const p = join(tmpdir(), `${P}${normTag(tag)}-${process.pid}-${(seq++).toString(36)}.${ext}`);
  created.push(p);
  return p;
}

/** 手动清空（`FG_KEEP_TMP` 不生效——调用者明确要求删）。 */
export function cleanupTmp() {
  for (const p of created.splice(0)) {
    try {
      rmSync(p, { recursive: true, force: true });
    } catch {}
  }
}
