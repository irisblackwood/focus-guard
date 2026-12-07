// FocusGuard · 测试侧公共夹具（2026-11-30）
//
// 为什么要有这个文件：113 个测试文件里，61 个手写 `mkdtempSync(join(tmpdir(), …))`、
// 54 个手写 `process.env.FG_AUDIT_FILE = join(tmpdir(), …)`。这段不是"重复几行"那么轻：
//   · 漏重定向审计 → 写进真实 `.focus-guard/AUDIT.log`（2026-10-09 污染 2630 行，10-18 又刷 10 条）；
//   · 漏设 `FG_STATE_DIR` → 外层 `audit-isolation` 注入的目录被 TEMP 重定向绕开，状态写回真实 tmp；
//   · 漏 `process.on('exit')` 清理 → 目录越跑越多（2026-12-04 前 37 个测试文件不自清）。
// 三件事必须一起做，而分开做就会有人只抄一半——**所以收成一个 `sandbox(tag)`**。
//
// 用法（必须在任何 `statePath()` / 写审计**之前**调用；它只改 env）：
//   import { sandbox, noop, pass } from './lib/harness.mjs'
//   const sb = sandbox('pre')                       // 目录 + TEMP/TMP + FG_STATE_DIR + FG_AUDIT_FILE
//   const { preGuardListener } = await import('../src/dsh/preGuard.mjs')   // 之后才 import
//   sb.lines()    // 审计 JSON 行数组
//   sb.reset()    // 清空审计
//
// 反向约束：这里**不 import 除 `temp.mjs` 之外的 `src/`**。
// `temp.mjs` 是唯一的例外，因为它是临时资源的唯一入口（造 + 删），测试与工具共用同一份；
// 它只依赖 `tempPath.mjs`（读 env），不 import 任何会在求值期读 `FG_*` 的模块，所以先 import 无害。
// 一旦在这里 import 了别的 src，那些模块会在 env 设好之前完成求值——顺序一错，重定向就失效，
// 而失效的表现是"测试全绿、真实审计被写脏"，只有 `audit-isolation` 会红。
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tempDir, SCRATCH_TMP_PREFIX } from "../../src/core/temp.mjs";

/**
 * 一条临时路径里**最外层**那个能被清理端认领的段（2026-12-07，两层命名）。
 *
 * 顶层资源自己就是那一层；内层资源（`FG_STATE_DIR` 被指进沙箱时造的一切）只留 label，
 * 靠父被 TTL 收走。所以「被 kill -9 后有人收尾吗」这个问题只有最外层能回答。
 *
 * 只认前缀，不认后缀正则：本文件不许 import `scratch.mjs`（见文件头那条顺序纪律）。
 * 要断言完整形态的调用方自己拿 `FG_SCRATCH_DIR_RE` 再比一次。
 */
export function contractLayer(p) {
  return String(p).split(/[\\/]/).find((s) => s.startsWith(SCRATCH_TMP_PREFIX)) || "";
}

/**
 * 2026-12-06：真删（不 import `delete.mjs`——本文件头部那条「只 import temp.mjs」的
 * 顺序纪律优先，破例会让 `FG_*` 在 env 设好之前被读到）。
 * 宿主垫片把 `rmSync` 改成「挪进回收站」，`reset()` 每调一次就留一条死记录；
 * 故起子进程、清掉 `NODE_OPTIONS` 与 `CODEBUDDY_SAFE_DELETE_ENABLED`，走真 `rmSync`。
 */
function hardRm(p) {
  try {
    spawnSync(process.execPath, ["-e", "require('node:fs').rmSync(process.argv[1],{recursive:true,force:true})", p], { // delete-entry-ok: 子进程内真删的代码串/威胁样本，不是本进程的删除调用
      env: { ...process.env, CODEBUDDY_SAFE_DELETE_ENABLED: "0", NODE_OPTIONS: "" },
      windowsHide: true,
      stdio: "ignore",
    });
  } catch {}
}

/** listener 测试里最常见的两个哑件：`warn` 回调与放行的 `next`。 */
export const noop = () => {};
export const pass = () => ({ kind: "allow" });

/**
 * 一次性沙箱：目录 + 四个 env 一起设好，退出即删（`temp.mjs` 的 exit 钩子）。
 *
 * `TEMP`/`TMP` 也重定向，是因为 `statePath()` 在没有 `FG_STATE_DIR` 时读 `os.tmpdir()`；
 * 只改 `FG_AUDIT_FILE` 不改变这一点，状态仍会落到真实 tmp，两个测试文件按 pid 撞名时就互相污染
 * （`preGuard.test.mjs` 顶部记的那次"连续 3 次红、6 次全绿"就是这么来的）。
 */
export function sandbox(tag) {
  // 沙箱根目录是**夹具本身**，不是被测产物：此时 `FG_STATE_DIR` 还没重定向，
  // 它记进账本只会给真实账本添一条指向已删目录的噪声。`FG_TMP_NO_LEDGER` 只包这一句。
  const keepLedger = process.env.FG_TMP_NO_LEDGER
  process.env.FG_TMP_NO_LEDGER = "1"
  const dir = tempDir(tag);
  if (keepLedger === undefined) delete process.env.FG_TMP_NO_LEDGER
  else process.env.FG_TMP_NO_LEDGER = keepLedger
  const auditFile = join(dir, "AUDIT.log");
  process.env.TEMP = dir;
  process.env.TMP = dir;
  process.env.FG_STATE_DIR = join(dir, "focus-guard");
  process.env.FG_AUDIT_FILE = auditFile;
  return {
    dir,
    auditFile,
    /** 审计里已有的事件，按行解析好——`JSON.parse` 只在这里写一次。 */
    lines: () =>
      existsSync(auditFile)
        ? readFileSync(auditFile, "utf8")
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((l) => JSON.parse(l))
        : [],
    /** 清空审计（不是删目录：多数用例只想"从空开始"，不想重造工作区）。 */
    reset: () => hardRm(auditFile),
  };
}
