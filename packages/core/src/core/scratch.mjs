/**
 * 临时资源统一调度（2026-11-28 重构，取代 `staleCleanup.mjs`）。
 *
 * 为什么重构而不是继续打补丁：原实现是三次事故各补一刀的产物，形态是
 * `purgeStaleIn` / `purgeLegacyRoot` / `capScratchRoot` 三个函数各自遍历、
 * 各自写判据、各自吞异常。三次事故的病根其实是同一个：
 *
 *   ① 2026-11-01 旧平铺位置误删（A2）：判据只看文件名，不看「是不是我建的」；
 *   ② 2026-11-16 测试产物从不被清：判据只认 `focus-guard-*` + 三种后缀，测试用 `fg-*`；
 *   ③ 2026-11-28 目录整类漏清：判据要求「有后缀」，`mkdtempSync` 造的目录没有后缀。
 *
 * 三次都是「判据与真实命名对不上」，而补丁每次只加一条正则。所以这里换成表：
 *
 *   契约（ZONES 表）→ 扫描（一次 readdir + 一次 lstat，按规则分桶）
 *                    → 规划（`planRule` 纯函数，只决定删哪些）
 *                    → 执行（`applyPlan` 唯一删除点，失败逐条收集）
 *                    → 报告（谁删了 / 谁失败 / 为什么）
 *
 * 三个设计约束：
 *   · **判定与执行分离**：`planRule` 无副作用，可对任意 items + now 单测；
 *     删除只在 `applyPlan` 一处发生，因此「删了什么」永远等于「plan 说删什么」。
 *   · **不吞错误**：原实现十几处 `catch {}`，任何 EPERM/EBUSY 都静默消失，
 *     于是「清理失败」与「没有可清」在外部完全同形。现在失败进 `report.failures`，
 *     由 `scratchAlert()` 交给模型判断——清理不了是环境问题还是判据问题，模型能分。
 *   · **单一入口**：命名空间常量（`SCRATCH_TMP_PREFIX` 与两条正则）由产生端直接引用，
 *     不再各写一份前缀。`tests/lib/tmp.mjs` 造的名字必须被这里的正则认得，有测试钉住。
 *
 * 判据底线不变（2026-11-01 红队）：**删的每个文件都要能证明「是我建的」**。
 */
import { readdirSync, lstatSync, rmSync, mkdirSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { stateDir } from "./tempPath.mjs";
import { noteFail, audit } from "./audit.mjs";

/** 统一入口造的东西都带这个前缀。产生端引用它，不许各写一份。 */
export const SCRATCH_TMP_PREFIX = "fg-t-";

const EXT = "(?:log|json|md|mjs|cjs|tmp|txt|jsonl)";
/** 文件：前缀 + 任意 + 已登记后缀。后缀白名单是防误删的（`fg-` 只有 3 字符，不够独特）。 */
export const FG_SCRATCH_FILE_RE = new RegExp(`^(?:focus-guard|fg|${SCRATCH_TMP_PREFIX})-.*\\.${EXT}$`);
/** 目录：前缀 + 无点的随机尾（`mkdtemp` 生成 6 位）。必须无点，否则与同名文件混淆。 */
export const FG_SCRATCH_DIR_RE = new RegExp(`^(?:focus-guard|fg|${SCRATCH_TMP_PREFIX})-[A-Za-z0-9][A-Za-z0-9_-]{3,}$`);

const STALE_MS = 7 * 86400e3; // 状态文件只在会话存活期间有用，会话不跨周
const STATE_FILE_CAP = 500; // 一天约 20 个会话 × 7 天 ≈ 140
const SCRATCH_FILE_CAP = 200; // 手动跑一遍全量约留 100 个
const SCRATCH_DIR_CAP = 50; // 一次全量约 30 个目录；目录里有内容，比单文件贵
/** 上限淘汰的年龄下界：这个窗口内写过的东西可能属于活会话 / 正在跑的测试（R3）。 */
export const EVICT_FLOOR_MS = 3600e3;

/**
 * 状态文件与旧平铺位置同名：`focus-guard-<sid>.json` / `-AUDIT.log` / `.tmp`。
 * 现行路径是状态目录（`state` 区域按 TTL + 上限处理）；旧平铺位置是 `tmpdir()` 根下
 * （新代码永不写那里，故 `legacy-root` 规则整条一次性清掉，不留常驻判据）。
 */
const STATE_RE = /^focus-guard-.*(?:\.json|-AUDIT\.log|\.tmp)$/;
const LEGACY_MARK = ".legacy-purged";

/**
 * 契约表：**这是调度器的全部配置**。新增一类临时资源 = 加一条规则，不改调度逻辑。
 *
 * 字段：
 *   `kind`      file / dir，与 lstat 结果不符的项直接跳过（类型对不上不归我管）
 *   `ttlMs`     超过这个年龄即删，不看上限
 *   `cap`       留下来的数量上限，超出部分按 mtime 删最旧（受 `EVICT_FLOOR_MS` 制约）
 *   `expireAll` 一律删（只用于一次性迁移）
 *   `onceMark`  相对 stateDir 的标记文件：存在即整条规则跳过，跑完落标记
 *   `protectSelf` 豁免 `focus-guard-<sid>.json` 的上限淘汰——活跃会话长时间不写状态时，
 *                 它在磁盘上就是「最旧」的，删它等于清空熔断
 */
export const ZONES = [
  {
    id: "state",
    dir: () => stateDir(),
    rules: [
      { id: "state-file", kind: "file", re: STATE_RE, ttlMs: STALE_MS, cap: STATE_FILE_CAP, protectSelf: true },
    ],
  },
  {
    id: "scratch",
    dir: () => tmpdir(),
    // 测试沙箱里整个 tmpdir 都是临时的，跑完整体删；这里再扫会删到别人
    skip: () => Boolean(process.env.FG_STATE_DIR) || tmpdir() === stateDir(),
    // 两条常驻规则都带 TTL：cap 只是失控时的兜底，**不能当清理机制用**——
    // 目录上限 50 意味着「49 个残留」永远合法，实测就是这样躺了一周多没人管。
    // 我们的命名空间里活不过一周的东西一定是垃圾（没有哪个会话/测试活那么久）。
    rules: [
      { id: "legacy-root", kind: "file", re: STATE_RE, expireAll: true, onceMark: LEGACY_MARK },
      { id: "scratch-file", kind: "file", re: FG_SCRATCH_FILE_RE, ttlMs: STALE_MS, cap: SCRATCH_FILE_CAP },
      { id: "scratch-dir", kind: "dir", re: FG_SCRATCH_DIR_RE, ttlMs: STALE_MS, cap: SCRATCH_DIR_CAP },
    ],
  },
];

/**
 * 规划（纯函数）：给定一组已 lstat 的项与一条规则，返回**应当删除**的列表。
 *
 * 顺序有意义：先按 TTL 过期，再对活下来的做上限淘汰。因为上限是「留下来的数量」，
 * 若先按上限算，过期项会占掉名额，导致「该删的没删、不该删的删了」。
 *
 * 上限是**软上限**：`over` 按含 1 小时内新项的总数算，但真正淘汰时跳过新项——
 * 所以「超限」不等于「立刻降到 cap」，要等它们老去。这是 2026-11-01 的取舍：
 * 暂时超限远好过静默重置别人的熔断状态。
 */
export function planRule(items, rule, now = Date.now(), protectName = null) {
  const doomed = [];
  const alive = [];
  for (const it of items.slice().sort((a, b) => a.mt - b.mt)) {
    if (rule.expireAll || (rule.ttlMs && it.mt < now - rule.ttlMs)) doomed.push({ ...it, why: "expired" });
    else alive.push(it);
  }
  const cap = Number.isFinite(rule.cap) ? rule.cap : Infinity;
  let over = alive.length - cap;
  if (over > 0) {
    const floor = now - EVICT_FLOOR_MS;
    for (const it of alive) {
      if (over <= 0) break;
      if (protectName && it.name === protectName) continue;
      if (it.mt > floor) continue;
      doomed.push({ ...it, why: "over-cap" });
      over--;
    }
  }
  return doomed;
}

/** 一次性迁移的标记：写失败不静默——进 failures，否则「每次启动都重扫」无人察觉。 */
function markOnce(mark, report, zoneId, ruleId) {
  try {
    const dir = stateDir();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, mark), new Date().toISOString());
  } catch (e) {
    report.failures.push({ zone: zoneId, rule: ruleId, phase: "mark", path: mark, code: e.code, message: e.message });
  }
}

/** 唯一的删除执行点。任何 `rmSync` 只许出现在这里——见 tests/scratch-single-scheduler.test.mjs。 */
function applyPlan(doomed, report, zoneId, ruleId) {
  for (const it of doomed) {
    try {
      rmSync(it.path, { force: true, recursive: it.kind === "dir" });
      report.removed++;
      report.byRule[ruleId] = (report.byRule[ruleId] || 0) + 1;
    } catch (e) {
      report.failures.push({
        zone: zoneId,
        rule: ruleId,
        phase: "remove",
        path: it.path,
        code: e.code || "UNKNOWN",
        message: String(e.message || "").slice(0, 120),
      });
    }
  }
}

/**
 * 调度：扫一遍所有区域，按契约表规划并执行，返回报告。
 *
 * 一个目录只 readdir 一次、每个候选项只 lstat 一次——原实现三个函数各自遍历，
 * 同一批名字最多被 stat 三遍（`purgeLegacyRoot` + `capScratchRoot` + 状态目录）。
 */
export function sweep({ sid = "", now = Date.now(), zones = ZONES } = {}) {
  const report = { at: now, scanned: 0, planned: 0, removed: 0, byRule: {}, failures: [], skipped: [] };
  for (const zone of zones) {
    if (zone.skip && zone.skip()) {
      report.skipped.push(zone.id);
      continue;
    }
    const dir = zone.dir();
    const active = zone.rules.filter((r) => !(r.onceMark && existsSync(join(stateDir(), r.onceMark))));
    let names;
    try {
      names = readdirSync(dir);
    } catch (e) {
      report.failures.push({ zone: zone.id, phase: "readdir", path: dir, code: e.code, message: e.message });
      continue;
    }
    const buckets = new Map(active.map((r) => [r.id, []]));
    for (const name of names) {
      // 规则顺序即优先级：一次性迁移必须排在常驻的 file 规则之前，否则旧位置的
      // `focus-guard-*.json` 会先被常驻规则按上限处理，迁移就成了半截。
      const rule = active.find((r) => r.re.test(name));
      if (!rule) continue;
      const path = join(dir, name);
      let st;
      try {
        st = lstatSync(path); // lstat：符号链接按自身处理，绝不跟随进目标目录
      } catch (e) {
        report.failures.push({ zone: zone.id, rule: rule.id, phase: "lstat", path, code: e.code, message: e.message });
        continue;
      }
      if ((rule.kind === "dir") !== st.isDirectory()) continue; // 类型不符：不归我管
      buckets.get(rule.id).push({ path, name, mt: st.mtimeMs, kind: rule.kind });
    }
    for (const rule of active) {
      const items = buckets.get(rule.id);
      report.scanned += items.length;
      const protect = rule.protectSelf && sid ? `focus-guard-${sid}.json` : null;
      const doomed = planRule(items, rule, now, protect);
      report.planned += doomed.length;
      applyPlan(doomed, report, zone.id, rule.id);
      if (rule.onceMark) markOnce(rule.onceMark, report, zone.id, rule.id);
    }
  }
  return report;
}

/**
 * 状态目录健康检查（R1 / R2，2026-11-01 红队）。
 *
 * R1：`mkdirSync(mode:0o700)` 只对新建生效，已存在的目录既不报错也不改权限。
 * 修法不是引入属主校验（插件背不动），而是**显式 chmod**。
 * R2：目录被同名文件占住时 `saveState` 每写必败，而熔断等于没装——这里把原因说清楚。
 */
function ensureStateDirHealthy(sid) {
  const dir = stateDir();
  let st;
  try {
    st = lstatSync(dir);
  } catch {
    return true; // 不存在 = 首次运行，saveState 会按需创建
  }
  if (!st.isDirectory()) {
    noteFail(
      sid,
      `状态目录 ${dir} 被同名${st.isSymbolicLink() ? "符号链接" : "文件"}占用——` +
        "熔断/预算状态无法跨调用持久化，本次会话的拦截判定不会累积",
    );
    return false;
  }
  try {
    chmodSync(dir, 0o700); // POSIX 有效；Windows 忽略 mode，无害
  } catch {}
  return true;
}

/**
 * 面向模型的整改提示（**唯一**的失败出口）。
 *
 * 原实现把失败全吞进 `catch {}`：清理不动和没有可清在外部完全同形，于是这个模块
 * 三次失效（旧位置误删 / 测试产物不清 / 目录漏清）都是靠人翻 TEMP 才发现的。
 * 现在失败上来，且给出可执行的下一步——判定问题还是环境问题，模型能分。
 */
export function scratchAlert(report) {
  if (!report || !report.failures || !report.failures.length) return "";
  const codes = [...new Set(report.failures.map((f) => f.code || "UNKNOWN"))].join("/");
  const first = report.failures[0];
  const sample = `${first.zone}/${first.rule || first.phase} → ${first.path || "-"}`;
  return (
    `【临时资源】清理失败 ${report.failures.length} 项（${codes}），首个 ${sample}。` +
    "EPERM/EBUSY 多为文件被占用：先确认没有遗留的测试进程；" +
    "若同一路径反复出现，说明判据与真实命名不符，需要改 ZONES 表而不是重试。"
  );
}

/**
 * 会话启动时的清理入口（唯一调度点）。
 *
 * 返回报告而不是数字：调用方需要知道「删了什么」与「什么删不掉」。
 * 旧实现返回计数，于是唯一能传给模型的信息是「清了 N 个」——
 * 失败的那部分永远消失在这个数字里。
 */
export function cleanStaleTemp(sid) {
  ensureStateDirHealthy(sid);
  const report = sweep({ sid });
  if (report.removed) {
    const detail = Object.entries(report.byRule)
      .map(([k, v]) => `${k}=${v}`)
      .join(" ");
    audit(sid, "stale-cleaned", {
      level: null,
      evidence: `清理 ${report.removed} 个陈旧临时资源（${detail}；≤7天过期 + 文件${SCRATCH_FILE_CAP}/目录${SCRATCH_DIR_CAP}/状态${STATE_FILE_CAP} 上限）`,
    });
  }
  if (report.failures.length) {
    const codes = [...new Set(report.failures.map((f) => f.code || "UNKNOWN"))].join("/");
    const first = report.failures[0];
    noteFail(sid, `临时资源清理 ${report.failures.length} 项失败（${codes}）：${first.path || first.phase}`);
    audit(sid, "stale-clean-failed", {
      level: null,
      evidence: `${report.failures.length} 项失败（${codes}）首个:${first.path || first.phase} 规则:${first.rule || first.phase}`,
    });
  }
  return report;
}
