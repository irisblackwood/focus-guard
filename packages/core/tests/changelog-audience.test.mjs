/**
 * CHANGELOG 受众口径校验（2026-10-27 人类批示；定义见 `docs/RELEASE-POLICY.md` 第一节）
 *
 * 规则：对外文档的「修复」默认指「修复用户可能已经遇到的问题」。
 * 所以「开发期」条目（缺陷只在未对外分发的代码里存在过）正文不得出现「修复」二字——
 * 否则等于向读者宣称一个不存在的影响面：读者会去核对一个自己不可能踩到的坑。
 *
 * 三种标注，粒度不同：
 *   - 段级 `> **影响面：开发期**`：整段每一条都属开发期（同质段落用，省得逐条标）
 *   - 条目级 `〔开发期〕`：该条缺陷只在未分发代码里存在过（混合段落用）
 *   - 条目级 `〔影响面：x.y.z〕`：该条 fix 改的是已分发版本里的缺陷，点名版本（混合段落用）
 * 未发布段里每条 `fix` 必须二选一自报，否则报 `unattributed-fix`。
 * 段级一刀切换掉的正是「段里只要有一处标记就算合规」——同段另一条开发期缺陷会被放过。
 * 本仓 3.2.0（已推 GitHub `main`，2026-10-27）属混合段落：熔断/抽查B 修的是 3.1.0（已推 GitHub）里的问题，而工具链四件是当天新造的。
 *
 * 机械判据只有一个常量 `PUBLISHED_MAX`：
 *   **本仓主渠道是 GitHub `main` 公开源码**（clone 即得），npm 发的很少（只到 3.0.7）。
 *   判据取各渠道最高者——只查 npm 会把已发布的段落误判成开发期（2026-10-27 犯过）。
 *   下面「PUBLISHED_MAX 必须等于 origin/main 版本」的用例会盯着这个常量。
 *
 * 引号约定：写 `「修复」`（加引号）= 在**谈论这个词**，不算违规；
 * 不加引号的「修复」= 在**宣称修了东西**，开发期内容里出现即违规。
 *
 * 为什么做成测试而不是只写在文档里：文档里的约定不会报错。
 * 为什么带夹具：活文档零违规不等于检查有效——夹具证明它真的能红。
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** 对外已分发的最高版本（各渠道取最高者，见文件头） */
const PUBLISHED_MAX = "3.5.3";

const CHANGELOG = fileURLToPath(new URL("../../../CHANGELOG.md", import.meta.url));
/** ≤3.0.7 的历史段（2026-11-07 原样移出主文件，内容未改） */
const CHANGELOG_ARCHIVE = fileURLToPath(
  new URL("../../../docs/archive/CHANGELOG-3.0.7-and-earlier.md", import.meta.url),
);
const REPO = fileURLToPath(new URL("../../../", import.meta.url));

function cmpVersion(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/** 按 `## x.y.z` 切段；首个版本标题之前的内容（顶部口径声明）不属任何段 */
function splitSections(text) {
  const out = [];
  let cur = null;
  for (const line of text.split("\n")) {
    const m = line.match(/^## (\d+\.\d+\.\d+)/);
    if (m) {
      cur = { version: m[1], body: [] };
      out.push(cur);
      continue;
    }
    if (cur) cur.body.push(line);
  }
  return out;
}

/**
 * 段内是否自称「未发布」。只看段首那行台账（`> 发布状态：…`），三个返回值：
 * `true` 自称未发布 / `false` 明确已发布 / `null` 没这一行（早期段落没有，不强制）。
 * 为什么不是全段搜「未发布」：历史段里「npm 未发布（npm 最新 3.0.7）」是真话——
 * 那些版本确实没进 registry，只推了 GitHub。搜全文会把真话判成假话。
 */
function claimsUnreleased(section) {
  const line = section.body.find((l) => /^>\s*发布状态[：:]/.test(l));
  return line ? /未发布/.test(line) : null;
}

// 段级声明两种写法都得认：`> **影响面：开发期**`（加粗）与 `> 影响面：开发期。`（不加粗）。
// 2026-11-30 实测：原正则只认加粗，而无加粗是更常见的写法——`3.3.2`（106 条）、`3.5.0`（8 条）、
// `3.4.1` 三段的段级断言因此全部漏报，`false-section-mark` 存在却从未生效。
// **闸门只认一种写法时，它的绿不是"没问题"，是"没在看"。**
const SECTION_DEV = /^>\s*(?:\*\*)?影响面[：:]\s*(?:\*\*)?开发期/;
const ENTRY_DEV = /^- .*〔开发期〕/;
/** 条目级「已发布影响」：这条 fix 改的是哪个**已分发**版本里的缺陷 */
const ENTRY_IMPACT = /^- .*〔影响面：(\d+\.\d+\.\d+)〕/;
const isBullet = (l) => /^- /.test(l);
const isFix = (l) => isBullet(l) && /^- fix\b/.test(l);

/** 剥掉「…」引号内的内容：加引号 = 在谈论这个词，不加 = 在宣称修了东西 */
const stripQuoted = (line) => line.replace(/「[^」]*」/g, "");

/**
 * 返回违规清单（空数组 = 合规）。
 * 只查 `- ` 条目行：引用块里的口径说明本身就含「修复」二字，查进去会自伤。
 */
function auditChangelog(text, publishedMax = PUBLISHED_MAX) {
  const findings = [];
  for (const s of splitSections(text)) {
    const sectionDev = s.body.some((l) => SECTION_DEV.test(l));
    const entryDev = s.body.some((l) => isBullet(l) && ENTRY_DEV.test(l));
    const fixes = s.body.filter(isFix);
    const released = cmpVersion(s.version, publishedMax) <= 0;

    if (released && sectionDev)
      findings.push({
        version: s.version,
        kind: "false-section-mark",
        detail: "该版本已对外分发，不得把整段声明为「影响面：开发期」",
      });

    // 未发布段：每条 fix 自报影响面（〔开发期〕或〔影响面：x.y.z〕）。
    // 段级一刀切换掉，是因为它两种错都放过——段里只要有一处标记就算合规，
    // 同段里另一条开发期缺陷照样能写「修复」（2026-10-30 实测：3.3.0 段没有任何开发期条目，
    // 却被报「一处标注都没有」——两种情形被压成同一句红）。
    // 段里一条 fix 都没有时退回段级要求：那是让作者先想一遍「这段到底有没有用户受影响」。
    if (!released && !sectionDev) {
      const bare = fixes.filter((l) => !ENTRY_DEV.test(l) && !ENTRY_IMPACT.test(l));
      if (bare.length)
        findings.push({
          version: s.version,
          kind: "unattributed-fix",
          detail: `未发布段的 fix 条目须自报影响面（〔开发期〕或〔影响面：x.y.z〕），${bare.length} 条未标`,
          samples: bare.map((l) => l.slice(0, 60)),
        });
      else if (!fixes.length && !entryDev)
        findings.push({
          version: s.version,
          kind: "missing-scope-mark",
          detail: "未对外分发的版本段须至少标一处影响面（段级 `影响面：开发期` 或条目级 `〔开发期〕`）",
        });
    }

    // 影响面写高于已分发最高版 = 宣称一个还没发出去的版本有人受害，是另一种方向的失真
    for (const l of s.body.filter(isBullet)) {
      const m = ENTRY_IMPACT.exec(l);
      if (m && cmpVersion(m[1], publishedMax) > 0)
        findings.push({
          version: s.version,
          kind: "false-impact-version",
          detail: `〔影响面：${m[1]}〕高于已分发最高版 ${publishedMax}——那个版本还没有用户`,
        });
    }

    const devBullets = s.body.filter((l) => isBullet(l) && (sectionDev || ENTRY_DEV.test(l)));
    const bad = devBullets.filter((l) => stripQuoted(l).includes("修复"));
    if (bad.length)
      findings.push({
        version: s.version,
        kind: "fix-word-in-dev",
        detail: `开发期内容出现「修复」${bad.length} 处（未加引号 = 在宣称修了东西），改写为「某某改为…／收敛为…／加固…」`,
        samples: bad.map((l) => l.slice(0, 60)),
      });
  }
  return findings;
}

describe("CHANGELOG 受众口径（开发期缺陷不称「修复」）", () => {
  test("活文档零违规", () => {
    const findings = auditChangelog(readFileSync(CHANGELOG, "utf8"));
    assert.deepEqual(
      findings,
      [],
      `CHANGELOG 违反受众口径：\n${JSON.stringify(findings, null, 2)}`,
    );
  });

  test("顶部口径声明不得被删（读者靠它理解 fix 前缀不代表已受影响）", () => {
    const text = readFileSync(CHANGELOG, "utf8");
    assert.match(text, /受众口径/, "CHANGELOG 顶部须保留「受众口径」说明");
    assert.match(text, /docs\/RELEASE-POLICY\.md/, "口径说明须指向定义出处");
  });

  // 2026-11-22：策略改为「可以只推送、不发版」后，origin/main 领先 npm 是**合法状态**
  // （攒批提交已推、版本号按规矩不动）。原判据「PUBLISHED_MAX 不得低于 origin/main」会把这种
  // 合法状态判红。现拆成两条：
  //   ① 常量不得高于本地版本号（高于 = 记错了发布版本）；
  //   ② 远端若领先，CHANGELOG 里必须能查到那个版本段，且它标了「未发布」。
  test("PUBLISHED_MAX 不高于本地版本；远端领先时该段必须标未发布", (t) => {
    const v = (s) => String(s).split(".").map((n) => Number(n) || 0);
    const cmp = (a, b) => {
      const [x, y] = [v(a), v(b)];
      for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
      return 0;
    };
    const head = JSON.parse(readFileSync(`${REPO}/package.json`, "utf8")).version;
    assert.ok(
      cmp(PUBLISHED_MAX, head) <= 0,
      `PUBLISHED_MAX=${PUBLISHED_MAX} 高于本地版本 ${head}——发布常量记错了`,
    );
    const r = spawnSync("git", ["show", "origin/main:package.json"], {
      cwd: REPO,
      encoding: "utf8",
    });
    if (r.status !== 0) return t.skip("无 origin/main 引用（浅克隆或未配远端），跳过");
    const onGithub = JSON.parse(r.stdout).version;
    if (cmp(onGithub, PUBLISHED_MAX) <= 0) return;
    const sections = splitSections(readFileSync(CHANGELOG, "utf8"));
    const sec = sections.find((s) => s.version === onGithub);
    assert.ok(sec, `远端已有 ${onGithub}，CHANGELOG 里却没有该版本段`);
    assert.ok(
      sec.body.some((l) => /未发布/.test(l)),
      `远端 ${onGithub} 领先 npm（${PUBLISHED_MAX}），该段必须标「未发布」说明还没发版`,
    );
  });

  // 2026-11-30：v3.5.3 的 GitHub Release 正文第一句是「发布状态：**未发布**」，而 tag / Release /
  // npm 三面在 11-26 就齐平了。成因不是笔误：`release.mjs` 正文取 CHANGELOG 该段，而发之前那段
  // **必须**写「未发布」——照抄就把「未发布」永久钉在发布页上；此后段里的「影响面」又被更正过一次，
  // 发布页仍是旧话。发布页没有版本控制，所以这条只管**记录这一面**：PUBLISHED_MAX 那一段
  // 若有「发布状态」行，不得写「未发布」。发布页那一面靠 `npm run release:notes` 回刷。
  test("PUBLISHED_MAX 段不得自称未发布（发布页的正文抄的就是这一段）", (t) => {
    const sections = splitSections(readFileSync(CHANGELOG, "utf8"));
    const sec = sections.find((s) => s.version === PUBLISHED_MAX);
    if (!sec) return t.skip(`CHANGELOG 里没有 ${PUBLISHED_MAX} 段（已归档？），跳过`);
    const claim = claimsUnreleased(sec);
    if (claim === null) return t.skip(`${PUBLISHED_MAX} 段没有「发布状态」行（写法自由），跳过`);
    assert.equal(claim, false, `${PUBLISHED_MAX} 已是最高的已分发版本，该段却写「发布状态：未发布」——发出去的版本在记录里不能自称未发布`);
  });

  test("夹具：自称未发布能被抓到，已发布与无此行都不误报", () => {
    const sec = (lines) => ({ body: lines });
    assert.equal(claimsUnreleased(sec(["> 发布状态：**未发布**——留在树上"])), true);
    assert.equal(claimsUnreleased(sec(["> 发布状态：**已发布**——三面齐平"])), false);
    assert.equal(claimsUnreleased(sec(["没有这一行"])), null);
  });

  // 没有这条，上面的「零违规」可以靠解析失败来通过——本仓已栽过「锚点缺失静默返回空」的坑
  test("结构锚点：解析必须真的看见各段，且开发期标注落在该落的地方", () => {
    const main = splitSections(readFileSync(CHANGELOG, "utf8"));
    // 2026-11-07：≤3.0.7 的 16 个历史段原样移入 docs/archive/。解析面跟着扩到两个文件——
    // 这条锚点的用途是「证明解析器真在工作」，不是「证明主文件很长」，
    // 所以是并集计数，不是把门槛从 10 降到 9 去迁就文件变短。
    const archived = splitSections(readFileSync(CHANGELOG_ARCHIVE, "utf8"));
    const sections = [...main, ...archived];
    assert.ok(
      sections.length >= 25,
      `只解析出 ${sections.length} 段（主 ${main.length} + 归档 ${archived.length}），CHANGELOG 解析失败`,
    );
    const versions = sections.map((s) => s.version);
    for (const v of ["3.2.0", "3.1.0", "3.0.10", "3.0.9", "3.0.7", "2.5.3"])
      assert.ok(versions.includes(v), `漏段 ${v}（解析或标题格式变了）`);

    const cur = main.find((s) => s.version === "3.2.0");
    const marked = cur.body.filter((l) => isBullet(l) && ENTRY_DEV.test(l));
    assert.ok(
      marked.length >= 5,
      `3.2.0 段只找到 ${marked.length} 条 〔开发期〕 标记，工具链那批条目的标注被删了？`,
    );
    // 反向锚点：修「已发布版本里的缺陷」的条目不得被误标成开发期，否则对外影响面会被藏掉。
    // 匹配串取前缀不取全句——排版重排时改标题措辞不该把这条断言带红。
    for (const key of ["抽查B 默认", "熔断只活一步", "熔断审计重复记账"]) {
      const line = cur.body.find((l) => isBullet(l) && l.includes(key));
      assert.ok(line, `3.2.0 段找不到「${key}」条目`);
      assert.ok(!ENTRY_DEV.test(line), `「${key}」修的是已发布版本里的缺陷，不得标 〔开发期〕`);
    }
  });

  test("夹具：段级开发期声明下的条目写「修复」必须报（证明检查真能红）", () => {
    const text = "## 9.9.9 · 2026-01-01\n\n> **影响面：开发期**\n\n- fix(x): 修复了授权重复登记的问题\n";
    const findings = auditChangelog(text);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, "fix-word-in-dev");
    assert.equal(findings[0].version, "9.9.9");
  });

  test("夹具：条目级 〔开发期〕 同样受限", () => {
    const text = "## 9.9.9 · 2026-01-01\n\n- fix(tools): 〔开发期〕修复了闸门不响的问题\n";
    const findings = auditChangelog(text);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, "fix-word-in-dev");
  });

  test("夹具：未推送段一处标注都没有必须报", () => {
    const findings = auditChangelog("## 9.9.9 · 2026-01-01\n\n- feat(x): 新增能力\n");
    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, "missing-scope-mark");
  });

  test("夹具：未推送段的 fix 自报〔影响面：已发布版〕即合规（不必整段标开发期）", () => {
    const text =
      "## 9.9.9 · 2026-01-01\n\n- fix(x): 〔影响面：3.2.1〕**改掉已推送版本里的毛病**\n- feat(y): 新增能力\n";
    assert.deepEqual(auditChangelog(text), [], "缺陷确实在已发布版本里，标开发期才是失真");
  });

  test("夹具：未推送段的 fix 不自报影响面必须报（段里别处有标记也不行）", () => {
    const text =
      "## 9.9.9 · 2026-01-01\n\n- feat(y): 〔开发期〕新增能力\n- fix(z): **悄悄改了个行为**\n";
    const findings = auditChangelog(text);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, "unattributed-fix");
    assert.match(findings[0].detail, /1 条未标/);
  });

  test("夹具：影响面版本高于已分发最高版必须报（反向失真）", () => {
    const text = "## 9.9.9 · 2026-01-01\n\n- fix(x): 〔影响面：9.9.9〕**改掉了什么**\n";
    const findings = auditChangelog(text);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, "false-impact-version");
  });

  test("夹具：已发布段标整段开发期必须报", () => {
    const findings = auditChangelog(
      "## 3.0.7 · 2026-01-01\n\n> **影响面：开发期**\n\n- feat(x): 新增\n",
      "3.0.7",
    );
    assert.ok(
      findings.some((f) => f.kind === "false-section-mark"),
      "已发布版本声明「开发期」会让读者以为不必核对，须报",
    );
  });

  test("夹具：不加粗的段级声明同样要报（2026-11-30 漏报的写法）", () => {
    const findings = auditChangelog(
      "## 3.0.7 · 2026-01-01\n\n> 影响面：开发期。两条 fix 都是告警。\n\n- fix(x): 〔开发期〕改掉\n",
      "3.0.7",
    );
    assert.ok(
      findings.some((f) => f.kind === "false-section-mark"),
      "`> 影响面：开发期。` 与加粗写法是同一句话——只认加粗时，规则对最常见的写法全程失效",
    );
  });

  test("夹具：已发布段写「修复」是允许的", () => {
    const findings = auditChangelog(
      "## 3.0.7 · 2026-01-01\n\n- fix(x): 修复了授权重复登记的问题\n",
      "3.0.7",
    );
    assert.deepEqual(findings, [], "已发布的缺陷，对外就该写「修复」");
  });

  test("夹具：引用「修复」二字不算违规（在谈论这个词，不是在宣称修了东西）", () => {
    const text = "## 9.9.9 · 2026-01-01\n\n> **影响面：开发期**\n\n- docs(x): 定义「修复」的判据\n";
    assert.deepEqual(auditChangelog(text), [], "加引号是在谈论这个词，不能算宣称影响面");
  });
});
