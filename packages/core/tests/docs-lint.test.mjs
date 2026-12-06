import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from '../src/core/temp.mjs';
import { remove } from "../src/core/delete.mjs"

// 3.3 D5/D2：docs:lint 的四类判据必须**真的能红**。活仓库零问题不等于检查有效。
const {
  listMarkdownFiles,
  checkRelativeLinks,
  checkVersionFace,
  checkStatusHeaders,
  checkIndexCoverage,
  checkReadmeMetrics,
} = await import("../tools/lib/docs-core.mjs");
const { checkVersionClaims } = await import("../tools/lib/docs-version.mjs");
const { checkCodePathRefs } = await import("../tools/lib/docs-paths.mjs");

function fixture() {
  const root = tempDir('docs');
  const put = (rel, text) => {
    const file = join(root, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text, "utf8");
  };
  return { root, put };
}

test("相对链接：存在则通过，缺失则报 dead-link（带行号）", () => {
  const { root, put } = fixture();
  put("docs/a.md", "# A\n\n[ok](./b.md)\n[bad](./missing.md)\n[http](https://example.com)\n[anchor](#x)\n");
  put("docs/b.md", "# B\n");
  const findings = checkRelativeLinks(root);
  assert.equal(findings.length, 1, JSON.stringify(findings));
  assert.equal(findings[0].rule, "dead-link");
  assert.match(findings[0].file, /docs\/a\.md$/);
  assert.equal(findings[0].line, 4);
  remove(root, { recursive: true, force: true });
});

test("相对链接：跨目录 ../ 与带锚点的链接都按目标文件判", () => {
  const { root, put } = fixture();
  put("docs/sub/a.md", "[up](../b.md#sec)\n[gone](../nope.md)\n");
  put("docs/b.md", "# B\n");
  const findings = checkRelativeLinks(root);
  assert.equal(findings.length, 1);
  assert.match(findings[0].detail, /nope\.md/);
  remove(root, { recursive: true, force: true });
});

test("版本面：八处清单 + ENGINE_VERSION + CHANGELOG 最新段必须一致", () => {  const { root, put } = fixture();
  const one = JSON.stringify({ version: "1.2.3" });
  for (const rel of [
    "package.json",
    "package-lock.json",
    ".zcode-plugin/plugin.json",
    ".claude-plugin/plugin.json",
    "packages/core/package.json",
    "packages/extended/package.json",
  ])
    put(rel, one);
  // 两个 marketplace 是 plugins[0].version 形状，必须也被认到（否则静默 undefined）
  put("marketplace.json", JSON.stringify({ plugins: [{ version: "1.2.3" }] }));
  put(".claude-plugin/marketplace.json", JSON.stringify({ plugins: [{ version: "1.2.3" }] }));
  put("packages/core/src/core/constants.mjs", 'export const ENGINE_VERSION = "1.2.3";\n');
  put("CHANGELOG.md", "# 变更记录\n\n## 1.2.3 · 2026-01-01\n\n- 条目\n");
  assert.deepEqual(checkVersionFace(root), []);

  put("packages/core/package.json", JSON.stringify({ version: "1.2.2" }));
  const bad = checkVersionFace(root);
  assert.equal(bad.length, 1, JSON.stringify(bad));
  assert.equal(bad[0].rule, "version-inconsistent");
  assert.match(bad[0].detail, /1\.2\.2/);
  remove(root, { recursive: true, force: true });
});

/**
 * 3.5.4 发布闸第一次红的形态：文档引用了一份**本机有、未入库**的私有文件。
 * 本地 `existsSync` 答「有」，CI 的检出里没有——同一个仓库两种答案。
 * 判据改成问 git 之后，本地就能问出 CI 的问题。
 */
test("路径引用：本机有但未入库的文件算死链（带「未入库」说明）", () => {
  const { root, put } = fixture();
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
  put("docs/a.md", "# A\n\n见 `docs/private.md`\n");
  put("docs/private.md", "# 私有\n");
  execFileSync("git", ["add", "docs/a.md"], { cwd: root, stdio: "ignore" });
  const findings = checkCodePathRefs(root, [join(root, "docs/a.md")]);
  assert.equal(findings.length, 1, JSON.stringify(findings));
  assert.equal(findings[0].rule, "dead-code-path");
  assert.match(findings[0].detail, /未入库/);
  remove(root, { recursive: true, force: true });
});

test("路径引用：入库文件不报，非 git 环境退回「存在即通过」", () => {
  const { root, put } = fixture();
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
  put("docs/a.md", "# A\n\n见 `docs/in.md`\n");
  put("docs/in.md", "# 在库里\n");
  execFileSync("git", ["add", "docs/a.md", "docs/in.md"], { cwd: root, stdio: "ignore" });
  assert.deepEqual(checkCodePathRefs(root, [join(root, "docs/a.md")]), []);

  // 非 git 副本（`mutate` 沙箱、打包树）：拿不到入库清单，只问磁盘
  const plain = fixture();
  plain.put("docs/a.md", "# A\n\n见 `docs/local.md`\n");
  plain.put("docs/local.md", "# 本地文件\n");
  assert.deepEqual(checkCodePathRefs(plain.root, [join(plain.root, "docs/a.md")]), []);
  remove(root, { recursive: true, force: true });
  remove(plain.root, { recursive: true, force: true });
});

test("扫描范围：运行产物与归档目录不进清单", () => {
  const { root, put } = fixture();
  put("README.md", "# R\n");
  put(".ai/CASE_FILE.md", "# 卷宗\n");
  put("node_modules/x/README.md", "# X\n");
  put("self-improvement/memory/facts.md", "# F\n");
  const files = listMarkdownFiles(root).map((f) => f.replace(/\\/g, "/"));
  assert.equal(files.length, 1, files.join(","));
  assert.match(files[0], /README\.md$/);
  remove(root, { recursive: true, force: true });
});

test("状态头：权威文档缺 `> **状态**：权威 …` 必须报", () => {
  const { root, put } = fixture();
  put("a.md", "# A\n\n正文\n");
  put("b.md", "# B\n\n> **状态**：权威 · 适用版本 3.2.1 · 最后核对 2026-10-28\n");
  const bad = checkStatusHeaders(root, ["a.md", "b.md"]);
  assert.equal(bad.length, 1, JSON.stringify(bad));
  assert.equal(bad[0].rule, "missing-status-header");
  assert.match(bad[0].file, /a\.md$/);
  remove(root, { recursive: true, force: true });
});

test("INDEX 覆盖：权威文档没被 docs/INDEX.md 链接到必须报", () => {
  const { root, put } = fixture();
  put("docs/INDEX.md", "# 索引\n\n[覆盖的](../a.md)\n");
  put("a.md", "# A\n");
  put("b.md", "# B\n");
  const bad = checkIndexCoverage(root, ["a.md", "b.md"]);
  assert.equal(bad.length, 1, JSON.stringify(bad));
  assert.equal(bad[0].rule, "index-missing");
  assert.match(bad[0].file, /b\.md$/);
  // 索引文件本身缺失时也要报，不能静默通过
  const { root: r2 } = fixture();
  assert.equal(checkIndexCoverage(r2, []).length, 1);
  remove(root, { recursive: true, force: true });
  remove(r2, { recursive: true, force: true });
});

test("README 硬指标：超行数/超标题/三位数正文必须报（版本号与日期豁免）", () => {
  const { root, put } = fixture();
  const long = ["# R", "", "> **状态**：权威 · 适用版本 3.2.1 · 最后核对 2026-10-28", ""];
  for (let i = 0; i < 170; i += 1) long.push(`正文第 ${i} 行`);
  put("README.md", long.join("\n"));
  const bad = checkReadmeMetrics(root);
  assert.ok(bad.some((f) => f.rule === "readme-lines"), JSON.stringify(bad));

  put("README.md", "# R\n\n> **状态**：权威 · 适用版本 3.2.1 · 最后核对 2026-10-28\n\n这里有 425 个字符。\n");
  const nums = checkReadmeMetrics(root);
  assert.ok(nums.some((f) => f.rule === "readme-big-number"), JSON.stringify(nums));

  put("README.md", "# R\n\n> **状态**：权威 · 适用版本 3.2.1 · 最后核对 2026-10-28\n\n只有版本 3.2.1 与日期 2026-10-28。\n");
  assert.deepEqual(checkReadmeMetrics(root), []);
  remove(root, { recursive: true, force: true });
});

test("版本断言句：正文「当前 vX」与已发布不符必须报，相等则放行", () => {
  const { root, put } = fixture();
  put("README.md", "# R\n\n当前 **v3.2.1**\n\n当前 **v3.3.2**\n");
  const findings = checkVersionClaims(root, "3.3.2");
  assert.equal(findings.length, 1, JSON.stringify(findings));
  assert.equal(findings[0].rule, "version-claim-stale");
  assert.equal(findings[0].line, 3);
  remove(root, { recursive: true, force: true });
});
