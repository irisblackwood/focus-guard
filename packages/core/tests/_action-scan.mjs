// 测试夹具：从源码里刮出所有审计 action 字面量。**不是产品代码**，只被 audit-actions.test.mjs 引用。
//
// 为什么单独一份而不是内联在测试里：扫描要覆盖五种调用形态，写一遍已经够长；
// 再复制到第二个断言里就是典型的"抄两份"，改一处漏一处。
//
// 被扫的形态（2026-11-29 实测全部存在）：
//   ① audit(sid, 'x', opts)
//   ② audit(sid, cond ? 'a' : 'b', opts)      —— 两臂都是 action
//   ③ penalize(state, sid, 'x', evidence)
//   ④ buildAuditRow(session, 'x', opts)
//   ⑤ auditEligibility({ action: 'x' })
// 第六种不在 src 下：`.githooks/pre-push` 用 printf 手搓整行 JSON，单独扫。
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** `audit` 是**注入回调**而非 audit.mjs 那个函数的文件——它们不产 action。 */
const NOT_AUDIT_SOURCES = new Set([
  "packages/core/src/core/checkEligibility.mjs",
  "packages/core/src/core/prefixStability.mjs",
]);

/**
 * 只提供定义、不产生字面量的文件。
 *
 * `auditActions.mjs` 必须在列——它是词汇表本身。不排除的话，退役名单里的名字
 * 会被当成"代码里还在用"，反向断言永远绿（2026-11-29 实测踩到）。
 */
const DEFINITIONS_ONLY = new Set([
  "packages/core/src/core/audit.mjs",
  "packages/core/src/core/auditActions.mjs",
]);

function walk(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith(".mjs") || p.endsWith(".js")) out.push(p);
  }
  return out;
}

/** 从 `(` 起返回括号内文本，认得引号与嵌套。 */
function callArgs(src, open) {
  let depth = 0;
  let q = null;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === "\\") i++;
      else if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") q = c;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return src.slice(open + 1, i);
  }
  return "";
}

/** 顶层逗号切分：括号/引号里的逗号不算分隔。 */
function splitTop(args) {
  const out = [];
  let depth = 0;
  let q = null;
  let cur = "";
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (q) {
      cur += c;
      if (c === "\\") cur += args[++i] ?? "";
      else if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      q = c;
      cur += c;
    } else if ("([{".includes(c)) {
      depth++;
      cur += c;
    } else if (")]}".includes(c)) {
      depth--;
      cur += c;
    } else if (c === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const ACTION_RE = /^[A-Za-z0-9_-]+$/;

/**
 * @param {string} root 仓库根
 * @returns {{ found: Map<string, Set<string>>, dynamic: string[] }}
 *   `found` 是 action → 出现的文件名集合；`dynamic` 是第二参数为变量、扫不出字面量的调用点。
 */
export function scanActions(root) {
  const found = new Map();
  const dynamic = [];
  const add = (a, file) => {
    if (!ACTION_RE.test(a)) return;
    if (!found.has(a)) found.set(a, new Set());
    found.get(a).add(file);
  };

  const norm = (p) => p.replace(/\\/g, "/");
  const abs = (rel) => join(root, rel);

  for (const dir of ["packages/core/src", "packages/core/hooks"]) {
    for (const file of walk(abs(dir))) {
      const key = norm(file.slice(root.length + 1));
      if (NOT_AUDIT_SOURCES.has(key) || DEFINITIONS_ONLY.has(key)) continue;
      const src = readFileSync(file, "utf8");
      const base = key.split("/").pop();

      for (const [name, slot] of [
        ["audit", 1],
        ["penalize", 2],
        ["buildAuditRow", 1],
        // 下面三个是可选的包装：eligibility-gate 的 auditEligibility / grantAndAudit、
        // DSH 侧的 appendAudit。写入口不止一处这个事实本身，就是这张表要记的东西。
        ["auditEligibility", 0],
        ["grantAndAudit", 0],
      ]) {
        const re = new RegExp(`\\b${name}\\(`, "g");
        let m;
        while ((m = re.exec(src))) {
          const args = splitTop(callArgs(src, m.index + name.length));
          const expr = args[slot];
          if (!expr) continue;
          if (expr.startsWith("{")) {
            // 对象式：只在 action 字段上认
            for (const x of expr.matchAll(/action:\s*["']([A-Za-z0-9_-]+)["']/g)) add(x[1], base);
            continue;
          }
          const strs = [...expr.matchAll(/["']([A-Za-z0-9_-]+)["']/g)].map((x) => x[1]);
          if (strs.length) strs.forEach((s) => add(s, base));
          else if (!/^[\d.]/.test(expr)) dynamic.push(`${base} ${name}(${expr.slice(0, 40)})`);
        }
      }
    }
  }

  // pre-push 的 printf 行：`"action":"ci-pre-push"`
  try {
    const hook = readFileSync(abs(".githooks/pre-push"), "utf8");
    for (const x of hook.matchAll(/"action":\s*"([A-Za-z0-9_-]+)"/g)) add(x[1], "pre-push");
  } catch {}

  // tools 里手搓 JSON 行的（与 pre-push 同类：不走 src 的五个调用形态）。
  // 2026-12-05：`client-pack.mjs` 的交付留痕就是这种——它必须能被反向断言看见，
  // 否则「表里有、代码里没有」会把一条真实存在的动作判成死条目。
  try {
    const cp = readFileSync(abs("packages/core/tools/client-pack.mjs"), "utf8");
    for (const x of cp.matchAll(/action:\s*["']([A-Za-z0-9_-]+)["']/g)) add(x[1], "client-pack");
  } catch {}

  return { found, dynamic };
}
