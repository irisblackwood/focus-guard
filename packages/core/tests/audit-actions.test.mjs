// 审计 action 词汇表的对账测试（2026-11-29）
//
// 这张表要挡的是三件事，每一件在此之前都发生过：
//   ① 新写一个 action 名字不登记 —— 表就成了摆设，日志里多一种没人认识的记录；
//   ② 表里留着代码已不写的名字 —— 面板照着表画，画出一栏永远为零；
//   ③ 节律事件进了图表 —— `reset-fired` 853 行会把所有分类统计压成一根柱子。
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AUDIT_ACTIONS,
  AUDIT_GROUPS,
  HEARTBEAT_ACTIONS,
  LEVELED_ACTIONS,
  RETIRED_ACTIONS,
  isChartable,
  isKnownAction,
} from "../src/core/auditActions.mjs";
import { scanActions } from "./_action-scan.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

describe("审计 action 词汇表", () => {
  const { found, dynamic } = scanActions(ROOT);
  const declared = new Set(Object.keys(AUDIT_ACTIONS));

  test("代码里每个 action 字面量都已登记", () => {
    const missing = [...found.keys()].filter((a) => !declared.has(a)).sort();
    assert.deepEqual(
      missing,
      [],
      `这些 action 写在代码里但没进词汇表：${missing.join(", ")}\n` +
        `登记到 src/core/auditActions.mjs，并在注释里写清它属哪一组。`,
    );
  });

  test("表里每个 action 在代码里都有出处", () => {
    const dead = [...declared].filter((a) => !found.has(a)).sort();
    assert.deepEqual(
      dead,
      [],
      `表里有、代码里没有：${dead.join(", ")}\n` +
        `若是改名，旧名移进 RETIRED_ACTIONS 并写明被谁取代；若是笔误，删掉。`,
    );
  });

  test("组名合法且每组非空", () => {
    const bad = [...declared].filter((a) => !AUDIT_GROUPS.includes(AUDIT_ACTIONS[a]));
    assert.deepEqual(bad, [], `组名不在白名单里：${bad.join(", ")}`);
    for (const g of AUDIT_GROUPS) {
      const n = [...declared].filter((a) => AUDIT_ACTIONS[a] === g).length;
      assert.ok(n > 0, `组 ${g} 是空的——空组说明分类失效，删掉它`);
    }
  });

  test("心跳组完整且不进图表", () => {
    const derived = [...declared].filter((a) => AUDIT_ACTIONS[a] === "heartbeat");
    assert.deepEqual([...HEARTBEAT_ACTIONS].sort(), derived.sort(), "HEARTBEAT_ACTIONS 必须由组推导，不能手写第二份");
    for (const a of HEARTBEAT_ACTIONS) assert.equal(isChartable(a), false, `${a} 属节律，不该进图表`);
    const chartable = [...declared].filter((a) => !HEARTBEAT_ACTIONS.includes(a));
    for (const a of chartable) assert.equal(isChartable(a), true, `${a} 应可进图表`);
  });

  test("退役名不与现行表重叠", () => {
    const dup = Object.keys(RETIRED_ACTIONS).filter((a) => declared.has(a));
    assert.deepEqual(dup, [], `同名的既算现行又算退役：${dup.join(", ")}`);
    for (const [old, why] of Object.entries(RETIRED_ACTIONS)) {
      assert.ok(String(why).length >= 8, `退役名 ${old} 必须写明被谁取代`);
    }
  });

  // 退役是「以后不再写这个名字」。测试里的断言如果还盯着它，只有两种结局：
  // 要么红（谁都看得出来），要么恰好有一条历史行蒙对——第二种更坏。
  // 实测两次：`start-fired` 退役后 lifecycle / seams 仍断言它，全量跑红时才被发现。
  test("测试不许断言已退役的动作", () => {
    const TESTS = dirname(fileURLToPath(import.meta.url));
    const retired = new Set(Object.keys(RETIRED_ACTIONS));
    const SELF = new Set(["audit-actions.test.mjs", "_action-scan.mjs", "lib"]);
    const hits = [];
    for (const f of readdirSync(TESTS)) {
      if (!f.endsWith(".mjs") || SELF.has(f)) continue;
      const lines = readFileSync(join(TESTS, f), "utf8").split("\n");
      lines.forEach((ln, i) => {
        if (/^\s*(\*|\/\/)/.test(ln)) return; // 注释里提旧名是解释，不是断言
        for (const m of ln.matchAll(/action\s*(?:===|==|:)\s*['"]([a-z][a-z0-9-]*)['"]/g)) {
          if (retired.has(m[1])) hits.push(`${f}:${i + 1} → ${m[1]}`);
        }
      });
    }
    assert.deepEqual(
      hits,
      [],
      `这些断言指向已退役的动作：\n  ${hits.join("\n  ")}\n` +
        `退役时同步改断言，指向承接它的那个名字（见 RETIRED_ACTIONS 里写的「由谁承接」）。`,
    );
  });

  test("动态转发点数量没有意外增长", () => {
    // 这些是"action 由参数传进来"的位置——它们本身扫不出字面量，
    // 实参在调用方。新增一个转发点意味着多了一条可能绕过词汇表的路，必须人工看一眼。
    const KNOWN = 10;
    assert.equal(
      dynamic.length,
      KNOWN,
      `动态转发点从 ${KNOWN} 变成 ${dynamic.length}：\n${dynamic.join("\n")}\n` +
        `确认新的这处不会让未登记的 action 溜进日志，再把 KNOWN 改掉。`,
    );
  });

  test("未登记的名字一律不可进图表", () => {
    assert.equal(isChartable("no-such-action"), false);
    assert.equal(isChartable("reset-fired"), false);
    assert.equal(isChartable("deny"), true);
    assert.equal(isKnownAction("no-such-action"), false);
    assert.equal(isKnownAction("start-fired"), true, "退役名仍算已知，否则历史日志无法解释");
  });
});

describe("词汇表与真实日志一致", () => {
  const LOG = resolve(ROOT, ".focus-guard/AUDIT.log");

  test("日志里出现的 action 要么现行、要么已退役", { skip: !existsSync(LOG) && "本机没有 AUDIT.log" }, () => {
    const seen = new Set(
      readFileSync(LOG, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l).action;
          } catch {
            return null;
          }
        })
        .filter(Boolean),
    );
    const unknown = [...seen].filter((a) => !isKnownAction(a)).sort();
    assert.deepEqual(
      unknown,
      [],
      `日志里有这些没登记的名字：${unknown.join(", ")}\n` +
        `可能是手搓写入（绕过 row 构造器）或改名时漏登记。`,
    );
  });

  test("带 level 的 action 已逐个登记", { skip: !existsSync(LOG) && "本机没有 AUDIT.log" }, () => {
    const leveled = new Set(
      readFileSync(LOG, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          try {
            const r = JSON.parse(l);
            return r.level === null || r.level === undefined ? null : r.action;
          } catch {
            return null;
          }
        })
        .filter(Boolean),
    );
    const stray = [...leveled].filter((a) => !LEVELED_ACTIONS.includes(a)).sort();
    assert.deepEqual(
      stray,
      [],
      `这些 action 带了 level 但没登记：${stray.join(", ")}\n` +
        `level 有两个语义（违规累计级 / 判定层级），登记时写清是哪一种。`,
    );
    // 不做"登记的都在日志里出现过"的反向断言：低频路径（降权、越权绕行）本机可能一次都没触发，
    // 拿日志当覆盖率基线会把"没跑过"误判成"已改名"。防死名靠上面那条静态反向断言（代码里有没有出处）。
  });
});
