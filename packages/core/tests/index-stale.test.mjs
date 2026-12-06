// 索引落后检查（2026-11-29）
//
// 三组被测物，各自防一个已经发生过的错：
//   ① 登记表自身自相矛盾（写了个不存在的产者、写了个不存在的 npm 脚本）
//   ② 落后判据认不认时钟
//   ③ 兄弟产物不能算源——2026-11-29 首跑时 `.ai/output/library/book.html`
//      比 `INDEX.md` 晚 41 分钟，差点让「积木清单落后」这条假红留在树里
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkIndex } from "../tools/index-stale.mjs";
import { INDEXES } from "../tools/lib/index-registry.mjs";
import { tempDir } from '../src/core/temp.mjs';
import { remove } from "../src/core/delete.mjs"

/** 仓根：本文件在 `<root>/packages/core/tests/`，往上三层。 */
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SCRIPTS = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts;

/** 临时目录 + 保证清掉。FG 里不自清的测试已经欠了 37 笔，不再添新的。 */
function withTmp(fn) {
  const dir = tempDir('stale');
  try {
    return fn(dir);
  } finally {
    remove(dir, { recursive: true, force: true });
  }
}

/** 占位文件 + 指定 mtime（秒）。 */
function place(path, at) {
  writeFileSync(path, "x");
  utimesSync(path, at, at);
}

test("登记表：每行都得指向真东西，且 update/字段组合自洽", () => {
  const ids = INDEXES.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, `id 重复：${ids.join(", ")}`);
  const paths = INDEXES.map((e) => e.path);
  assert.equal(new Set(paths).size, paths.length, `path 重复：${paths.join(", ")}`);

  for (const e of INDEXES) {
    // 产者必须存在，否则「这条索引谁产的」是一句空话
    if (e.producedBy) {
      assert.ok(existsSync(join(ROOT, e.producedBy)), `${e.id} 的 producedBy 不存在：${e.producedBy}`);
    }
    // rebuild / gate 里点名的 npm 脚本必须真的注册过
    for (const cmd of [e.rebuild, e.gate].filter(Boolean)) {
      const m = /^npm run ([\w:-]+)$/.exec(cmd);
      assert.ok(m, `${e.id} 的命令写法不认识：${cmd}`);
      assert.ok(SCRIPTS[m[1]], `${e.id} 引用了不存在的脚本 ${m[1]}`);
    }
    // 手写件没有产者、没有源，必须另有闸守——三者缺一它就成了没人管的东西
    if (e.update === "hand") {
      assert.equal(e.producedBy, null, `${e.id} 标了手写就不该有产者`);
      assert.equal(e.sources, null, `${e.id} 标了手写就不该测时间`);
      assert.ok(e.gate, `${e.id} 是手写件，必须有闸，否则无人校验`);
    } else {
      assert.ok(e.sources, `${e.id} 不是手写件就该有源，否则落后检查无从下手`);
      assert.ok(e.rebuild, `${e.id} 不是手写件就该能重建`);
    }
  }
});

test("落后判据：产物比源旧就是落后，比源新就是零落后", () => {
  withTmp((dir) => {
    const src = join(dir, "src.md");
    const idx = join(dir, "idx.json");
    place(src, 2_000_000_000);
    place(idx, 1_000_000_000); // 索引更旧

    const stale = checkIndex({ id: "t", path: idx, sources: [dir] });
    assert.equal(stale.state, "stale");
    assert.equal(stale.lag, 1_000_000_000 * 1000);

    utimesSync(idx, 3_000_000_000, 3_000_000_000); // 索引更新
    assert.equal(checkIndex({ id: "t", path: idx, sources: [dir] }).state, "fresh");
  });
});

test("兄弟产物不算源：同目录里 book.html 更新，不该让积木清单判落后", () => {
  withTmp((dir) => {
    const block = join(dir, "B001-a.md");
    const idx = join(dir, "INDEX.md");
    const book = join(dir, "book.html");
    place(block, 1_000_000_000);
    place(idx, 2_000_000_000);
    place(book, 3_000_000_000); // 兄弟产物，比索引新

    const filtered = { id: "t", path: idx, sources: [{ dir, test: /^B\d{3}-.+\.md$/ }] };
    assert.equal(checkIndex(filtered).state, "fresh", "被 test 排除的文件不该参与判落后");

    // 反过来：真积木变了就必须报
    utimesSync(block, 4_000_000_000, 4_000_000_000);
    assert.equal(checkIndex(filtered).state, "stale");

    // 不过滤时兄弟产物确实会把它判成落后——这条差异就是 test 存在的理由
    assert.equal(checkIndex({ id: "t", path: idx, sources: [dir] }).state, "stale");
  });
});

test("不测的三种：产物没生成、源不存在、手写件", () => {
  withTmp((dir) => {
    // 产物不存在（新克隆 / 私有面没建）
    assert.equal(checkIndex({ id: "t", path: join(dir, "nope.json"), sources: [dir] }).state, "absent");
    // 源全部不存在
    place(join(dir, "idx.json"), 1_000_000_000);
    assert.equal(
      checkIndex({ id: "t", path: join(dir, "idx.json"), sources: [join(dir, "missing")] }).state,
      "no-source",
    );
    // 手写件：不测时间，交给它自己的闸
    assert.equal(checkIndex({ id: "t", path: join(dir, "idx.json"), sources: null }).state, "hand");
  });
});
