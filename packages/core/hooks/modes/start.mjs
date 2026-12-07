// @layer 封存
// focus-guard 护栏脚本 v3.0.4【已封存·版本独立，不随 FG 主版本更新】—— start 模式（2026-11-28 从 guard.mjs 整段搬出）
//
// 搬迁口径：**纯搬运**。判定条件、阈值、文案、审计字段、退出码一字未改；
// 2026-11-28 二次拆分把「落卷宗 / 巡视提示 / 版本核验 / 注册表核验」各自收成具名函数——
// 它们本来就是四件互不相干的事，挤在一个 run() 里只是因为当年没有函数。
// 依据见 HANDOFF §九（guard.mjs 重构摸底）：厚文件不拆判定、只拆编排。

import { readFileSync, writeFileSync, renameSync, readdirSync } from "node:fs";
import { join, basename } from "node:path";
import { ENGINE_VERSION, SESSION_RULES } from "../../src/core/constants.mjs";
import { audit, noteFail } from "../../src/core/audit.mjs";
import { loadState, saveState, cleanStaleTemp, casePath, ensureCaseFile, loadCaseRecords, fmtTime } from "../../src/core/state.mjs";
import { projectDir } from "../protocol.mjs";
import { remove } from "../../src/core/delete.mjs";
import { detectEnv } from "../../src/core/env.mjs";

/**
 * 卷宗初始化（FG-D4）：工作区只读时 SessionStart 整体抛错违反降级哲学，降级继续。
 * 2.5.3（案一）：从卷宗重建的取证记录标「继承」——文件内容不在本会话上下文中，
 * 据此免重读拦截会挡住合法首读；本会话真读过后（post 重录指纹）自动转正。
 */
function landCaseCache(st, sid, projDir) {
  try {
    st.caseCache = loadCaseRecords(ensureCaseFile(projDir));
    for (const k of Object.keys(st.caseCache)) st.caseCache[k].inherited = 1;
  } catch {
    noteFail(sid, "卷宗初始化（工作区可能只读，降级继续）");
  }
}

/**
 * 卷宗【一】环境声明落卷（2.5.1，此前仅占位符，人类无法查阅）。
 * FG-D2：tmp+rename 原子写（同文件另两处均为原子模式，此前此处崩溃窗可损坏 CASE_FILE.md）。
 */
function landEnvRow(sid, projDir, env) {
  try {
    const cp = casePath(projDir);
    const envRow = `- OS=${env.os} / Shell=${env.shellIdKey} / 大小写=${env.caseSensitive === false ? "不敏感" : "敏感"} / 编码=${env.encoding || "-"} / 检测于 ${fmtTime(Date.now())}`;
    const t = readFileSync(cp, "utf8").replace(
      /### 【一】[\s\S]*?(?=\n### |\n## |$)/,
      () => `### 【一】环境声明（会话级检测，全程复用）\n\n${envRow}\n`,
    );
    const tmp = cp + "." + process.pid + ".tmp";
    writeFileSync(tmp, t);
    renameSync(tmp, cp);
  } catch {
    noteFail(sid, "卷宗【一】环境声明落卷");
  }
}

/** 36条 异地交叉巡视：新会话接手 → 复核前任结论。 */
function handoffNotice(sid, projDir) {
  try {
    readFileSync(join(projDir, "HANDOFF.md"), "utf8");
  } catch {
    return "";
  }
  audit(sid, "handover-inspect", { level: null, evidence: "36条 交叉巡视：发现 HANDOFF.md" });
  return "\n【异地交叉巡视·36条】发现 HANDOFF.md：先读复核前任结论，未证实标【假设】。";
}

/**
 * 42条 部署版本核验：运行引擎 vs 工作区源码。
 *
 * 2026-10-22 清假警报：候选表第一条就是本文件自己（`packages/core/hooks/guard.mjs`），
 * 于是每个会话必然命中「v3.0.8 ≠ v3.0.4」并注入 89 字告警，属确定性误报。
 * 修法：**读到的副本只要带「已封存」标记就跳过**——封存脚本本来就不跟主版本；
 * 未封存的历史部署副本仍照常核验（该告警对它们是真信号）。
 */
function versionNotice(sid, projDir) {
  for (const rel of ["packages/core/hooks/guard.mjs", "hooks/guard.mjs", "focus-guard/hooks/guard.mjs", "plugins/focus-guard/hooks/guard.mjs"]) {
    let head;
    try {
      head = readFileSync(join(projDir, rel), "utf8").slice(0, 400);
    } catch {
      continue;
    }
    if (head.includes("已封存")) continue; // 封存脚本：版本独立，不参与部署核验
    const m = head.match(/v(\d+\.\d+\.\d+)/);
    if (!m || m[1] === ENGINE_VERSION) return "";
    audit(sid, "version-check", { level: null, evidence: `42条 引擎 v${ENGINE_VERSION} vs 源码 v${m[1]} (${rel})` });
    return `\n【部署版本核验·42条】运行引擎 v${ENGINE_VERSION} ≠ 工作区源码 v${m[1]}（${rel}），疑似升级后未同步部署，请核验一致性。`;
  }
  return "";
}

/**
 * 立法法·第七章 / 监督办法第九章 部署核验：注册表 ↔ 市场源 ↔ 运行引擎。
 *
 * 2026-10-22 清假警报：ZCode 通道已退役，但 `~/.zcode/cli/plugins/installed_plugins.json`
 * 里仍留着按版本号命名的旧安装路径（basename 恒为旧版），于是每个会话都注入
 * 「引擎v3.0.8 ≠ 注册表v3.0.4」——确定性误报，且不可行动（没人会为让告警消失去改旧注册表）。
 * 现改为**显式开启**：仅当 `FG_ZCODE_DEPLOY_CHECK=1`（真的还在跑 ZCode 部署）时才核验。
 */
function zcodeDeployNotice(sid) {
  if (process.env.FG_ZCODE_DEPLOY_CHECK !== "1") return "";
  try {
    const home = process.env.USERPROFILE || process.env.HOME || "";
    const reg = JSON.parse(readFileSync(join(home, ".zcode", "cli", "plugins", "installed_plugins.json"), "utf8"));
    const entry = (reg.plugins || []).find((p) => String(p.id || "").startsWith("focus-guard"));
    if (!entry) return "";
    const regVer = String(basename(String(entry.installPath || "")));
    const srcVer = marketplaceVersion(home);
    const drift = [];
    if (regVer && regVer !== ENGINE_VERSION) drift.push(`注册表v${regVer}`);
    if (srcVer && srcVer !== ENGINE_VERSION) drift.push(`市场源v${srcVer}`);
    if (!drift.length) return "";
    audit(sid, "deploy-mismatch", { level: null, evidence: `立法法第七章 引擎v${ENGINE_VERSION} vs ${drift.join(" / ")}` });
    return `\n【部署版本核验】引擎v${ENGINE_VERSION} ≠ ${drift.join(" / ")}，存在部署漂移，请核验。`;
  } catch {
    return "";
  }
}

/** 2.5.1：扫描全部工作区取市场源版本（不再写死 "default" 工作区名）。 */
function marketplaceVersion(home) {
  try {
    const wsRoot = join(home, ".zcode", "workspace");
    for (const ws of readdirSync(wsRoot)) {
      try {
        const v = JSON.parse(readFileSync(join(wsRoot, ws, "plugins", "focus-guard", "marketplace.json"), "utf8")).version || "";
        if (v) return v;
      } catch {}
    }
  } catch {}
  return "";
}

export async function run({ input, sid, path }) {
  // 2026-12-06：改走 `remove()`——裸 `rmSync` 在宿主垫片下会「挪进回收站」，
  // 每开一次会话就在盘上留一条死记录（E 盘曾积到数千条）。删除只走一个出口。
  remove(path, { force: true });
  cleanStaleTemp(sid); // 2.5.3（61条落地）：清扫临时目录 30 天未动的残留状态/档案
  const projDir = projectDir(input);
  const env = detectEnv(projDir); // 2.0 环境检测：会话级一次，写入 state.envCache（总纲三）
  const st = loadState(path); // 2.0 卷宗载入：重建 readSetCache 与 TTL 表（总纲七）
  st.envCache = env;
  st.taskChain = "S" + Date.now().toString(36); // 3.0.0 因果链：会话根链
  if (projDir) {
    landCaseCache(st, sid, projDir);
    landEnvRow(sid, projDir, env);
  }
  saveState(path, st);

  // 立法法·第七章 规则备案：生效规则集登记（名称/版本/生效时间）
  audit(sid, "rules-registered", {
    level: null,
    evidence: `立法法(试行)v1.0 生效2026-09-29; 监督办法v1.0(docs/RULES.md); 引擎v${ENGINE_VERSION}`,
  });

  const ctx =
    SESSION_RULES +
    (projDir ? handoffNotice(sid, projDir) + versionNotice(sid, projDir) : "") +
    zcodeDeployNotice(sid);

  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: ctx } }),
  );
  process.exit(0);
}
