import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync, readFileSync, mkdirSync, utimesSync, statSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { tempFile } from '../src/core/temp.mjs';
// 2026-12-06：删除一律走 `remove()` / `removeHardMany()`——裸 `rmSync` 会被宿主垫片
// 改成「挪进回收站」，E 盘回收站里因此积了 2834 条状态/审计文件。
import { remove, removeHardMany } from '../src/core/delete.mjs';
// 版本比较的唯一实现（预发布语义只在 semver.mjs 里写一遍）。
import { cmpVersion } from '../tools/lib/semver.mjs';

const GUARD = fileURLToPath(new URL("../hooks/guard.mjs", import.meta.url));
// 2026-11-28：guard.mjs 拆成「派发壳 + modes/*」（HANDOFF §九）。凡是「引擎里有没有这段字」
// 的自检都必须看**整个适配层**，只读 guard.mjs 会随拆分静默失效——断言变红还算好的，
// 更坏的是像 `"residue-check"` 那样在拆分后直接找不到而报成「引擎缺实现」。
const GUARD_LAYER = [
  readFileSync(GUARD, "utf8"),
  ...readdirSync(fileURLToPath(new URL("../hooks/modes", import.meta.url)))
    .filter((f) => f.endsWith(".mjs"))
    .map((f) => readFileSync(fileURLToPath(new URL(`../hooks/modes/${f}`, import.meta.url)), "utf8")),
].join("\n");
// 套件内并发度：本文件 102 个用例共 480 次 spawn，每次 node 冷启动 ~56ms，
// 串行就是 33s（占全轮 90%）。用例之间只共享临时目录、各用独立 sid，可并发。
// 交付那趟仍可 FG_ACCEPTANCE_CONCURRENCY=1 退回串行。
const CONC = Math.max(1, Number(process.env.FG_ACCEPTANCE_CONCURRENCY) || 8);
// 2026-10-29：审批目录也要沙箱。子进程继承 process.env，
// 于是触发 rm-rf 闸的用例会把 `pending_request.json` 写进真实 `.focus-guard/approvals/`。
// 实测：逐个文件跑 65 个测试，本文件与 eligibility / integration 是仅有的三个泄漏源。
// 2026-12-05：并发后单目录不够——两个用例的待批单会互相顶掉。改为「每轮一个根、每 runner 一个子目录」。
// 2026-12-06：**状态/审计的落点也从「真实 `.focus-guard`」改成「本轮专用目录」**。
// 上一版把子进程的 `FG_STATE_DIR` 钉到本进程 `stateDir()`，治好了 13 条错位红；但直接
// `npm run test:acceptance`（pre-push 就是这么跑的）时本进程 `stateDir()` 就是**真实**
// `<仓库>/.focus-guard`，102 个用例各写一份状态 + 一份审计，跑一次在真实状态目录里留
// 1900+ 个 `focus-guard-<tag>-<pid>-<ts>.json`——用户看到的「回收站/目录里又多了」正是它。
// 现在本轮自建一个目录：状态、审计、审批单全落进去，`after()` 连根真删。
// 注意顺序：先钉 `FG_STATE_DIR`，`AP_ROOT` 才会落进本轮目录（`tempFile` 走 `scratchDir()`）。
const ACC_STATE = tempFile('acceptance-state', '');
mkdirSync(ACC_STATE, { recursive: true });
process.env.FG_STATE_DIR = ACC_STATE;
const AP_ROOT = tempFile('acceptance-approvals', '');
process.env.FG_APPROVAL_DIR = AP_ROOT;
// 母版层模块（v3.0.5 拆分）：常量表与红线表的唯一真相源，工程自检须读这里而非 guard.mjs
const CONSTANTS = fileURLToPath(new URL("../src/core/constants.mjs", import.meta.url));
// 2026-10-27：原先三处用正则从 `constants.mjs` 的**源码文本**里抠值（`ENGINE_VERSION`、
// `PARDON_DECL_RE`）。这既断言了实现细节（改注释/改格式即误报），也与 Stryker 的插桩
// 天然互斥——插桩后文本匹配必然失败，导致 `constants.mjs` 无法进入变异范围。
// 现改为 import 运行时值；`PARDON_DECL_RE` 的断言同时从「源码里有这行字」升级为「这个正则真匹配」。
const { ENGINE_VERSION, PARDON_DECL_RE } = await import("../src/core/constants.mjs");
// P0-1（2026-11-01）：状态文件从 tmpdir() 根迁入 stateDir() 子目录。测试不再硬编码路径，
// 直接调引擎的 statePath()——否则实现一改路径，测试就 ENOENT（这次正是如此）。
const { statePath } = await import("../src/core/state.mjs");
const { stateDir } = await import("../src/core/tempPath.mjs");
const REDLINES = fileURLToPath(new URL("../src/core/redlines.mjs", import.meta.url));
const AUDIT = fileURLToPath(new URL("../src/core/audit.mjs", import.meta.url));
const RISK = fileURLToPath(new URL("../src/core/risk.mjs", import.meta.url));
const STATE = fileURLToPath(new URL("../src/core/state.mjs", import.meta.url));
const RUN = `${process.pid}-${Date.now()}`; // 运行级隔离：引擎预算棘轮跨运行持久，测试状态必须用唯一 sid
let seq = 0;
function freshDir() {
  // 2026-11-01（P0-1）：目录名带上 RUN，否则 after 钩子的 `includes(RUN)` 匹配不到，
// 每跑一次留 15 个空目录——实测确认过，就是这条漏的。
  const dir = tempFile('test', '');
  mkdirSync(dir, { recursive: true });
  return dir;
}
/**
 * 合并子进程环境：**同名的不同大小写只留一个**（2026-12-07）。
 *
 * Windows 的环境块里可以同时存在 `PSMODULEPATH` 与 `PSModulePath`，`process.env` 会把
 * 它们都列出来（实测本机宿主给的是全大写那个，用户环境里根本没有小写版）。展开之后
 * 我们写的小写名与它并存，Windows 只认前一个——**覆盖静默失效**，子进程读到的还是宿主的
 * 系统值。表现是 `env-pwsh7` 那条用例恒红，而 `quickShellId` 单测是过的：红的不是被测
 * 对象，是夹具没把变量送进去。凡是「传进子进程的环境」都得走这里，别直接展开。
 */
function mergeEnv(base, overrides) {
  const out = { ...base };
  for (const k of Object.keys(overrides || {})) {
    for (const exist of Object.keys(out)) {
      if (exist !== k && exist.toLowerCase() === k.toLowerCase()) delete out[exist];
    }
  }
  return { ...out, ...overrides };
}

function makeRunner(sid) {
  // 无 ZCODE_PROJECT_DIR → 审计日志退回系统临时目录，测试间相互隔离。
  // 2.5.2：同时捕获 stdout + stderr。此前用 execFileSync，rc=0 时只拿得到 stdout，
  // 于是"零打扰"断言（assert.equal(out, "")）看不见被放行的调用偷偷写 stderr 的干扰——
  // 而 token-bench 恰恰把 stdout+stderr 都算作模型可见开销，两把尺子不一致。
  // 2026-12-05：spawnSync → spawn。仍是真进程、真 CLI、真 exit code，只是不再堵住事件循环，
  // 同一套件内的用例才能真正并发（spawnSync 会把并发度锁死为 1）。
  const apDir = join(AP_ROOT, sid);
  mkdirSync(apDir, { recursive: true });
  const run = (mode, obj, env) =>
    new Promise((resolve, reject) => {
      const p = spawn("node", [GUARD, mode], {
        // 2026-10-09 修：显式置空两个"工作区根"变量，套件自带隔离、不再依赖宿主环境。
        // 原先只靠"不传 ZCODE_PROJECT_DIR"退回临时目录，但宿主（DSH）在环境里设了
        // CLAUDE_PROJECT_DIR，guard.mjs 会读它 → 审计流水写进真实 <仓库>/.focus-guard/AUDIT.log
        // （实测污染 2630 行 / 746 个测试 session）。...env 必须放最后，让具体用例的覆盖仍生效。
        // 2026-10-18 再补一个：FG_SHELL。DSH 宿主会在自己的进程里声明执行体
        // （旧实现写 process.env.FG_SHELL），子进程（本套件）会继承它，
        // 导致 4 条环境检测用例把宿主声明误当成被测事实。测试必须自带干净环境。
        // 2026-12-05 再补两个：NODE_OPTIONS 里宿主注入了 --require 删除垫片，
        // 每次多花 ~8ms 启动、还把真删除改成"挪回收站"，与 CLI 真实行为不符；
        // FG_APPROVAL_DIR 下沉到每 runner 一个子目录（见 AP_ROOT）。
        env: mergeEnv(
          {
          ...process.env,
          ZCODE_PROJECT_DIR: "",
          CLAUDE_PROJECT_DIR: "",
          FG_SHELL: "",
          NODE_OPTIONS: "",
          FG_APPROVAL_DIR: apDir,
          // 2026-12-06：状态落点钉死在本进程的 `stateDir()`。
          //
          // 不钉的话，子进程会按 `ZCODE_PROJECT_DIR`（用例传的 freshDir）把状态写进
          // `<dir>/.focus-guard`，而测试这边 `stateOf()` / `writeState()` 走的是
          // `statePath()` → 本进程 `stateDir()`——两边错位，13 条用例 ENOENT 或读到空值。
          //
          // **只钉状态，不钉审计**：`auditFilePath()` 走 `resolveProjectDir()`（认
          // `ZCODE_PROJECT_DIR`），有 4 条用例正是断言审计落在 `<dir>/.focus-guard/AUDIT.log`。
          // 状态按 RUN 唯一、审计按工作区分流，两者本来就不是同一个落点。
          FG_STATE_DIR: stateDir(),
          },
          env,
        ),
      });
      p.stdout.setEncoding("utf8");
      p.stderr.setEncoding("utf8");
      let stdout = "";
      let stderr = "";
      p.stdout.on("data", (d) => {
        stdout += d;
      });
      p.stderr.on("data", (d) => {
        stderr += d;
      });
      p.on("error", reject);
      p.on("close", (code) => resolve({ rc: code, out: (stdout + stderr).trim() }));
      p.stdin.end(JSON.stringify({ ...obj, session_id: `${obj.session_id || sid}-${RUN}` }));
    });
  // 绑定工作区：卷宗/审计落该目录（总纲二）
  run.in = (dir) => (mode, obj) => run(mode, obj, { ZCODE_PROJECT_DIR: dir });
  return run;
}
const stateOf = (sid) => JSON.parse(readFileSync(statePath(`${sid}-${RUN}`), "utf8"));
const auditOf = (sid) => readFileSync(join(stateDir(), `focus-guard-${sid}-${RUN}-AUDIT.log`), "utf8");
const writeState = (sid, patch) => {
  const p = statePath(`${sid}-${RUN}`);
  const base = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
  writeFileSync(p, JSON.stringify({ ...base, ...patch }));
};
const caseFileOf = (dir) => readFileSync(join(dir, ".ai", "CASE_FILE.md"), "utf8");

// 2.5.2：跑完清理本次运行在系统临时目录留下的状态/审计文件。
// 此前一次全量验收会在 %TEMP% 留 ~190 个文件，长年累积无上限。
// 2026-11-01（P0-1）两处补：① 状态文件已迁入 stateDir()，两个位置都要扫；
// ② `freshDir()` 建的是**目录**，原来 `remove(..., {force:true})` 不带 recursive 删不掉——
// 实测每跑一次留 15 个空目录，正是"清理写了但没生效"的又一例。
after(() => {
  const doomed = [];
  // 本轮专用状态根（`ACC_STATE`）已含状态、审计、审批单，整棵真删即可；
  // 下面两处扫描留着兜底——`freshDir()` 造的目录仍在 `tmpdir()` 下。
  if (ACC_STATE) doomed.push(ACC_STATE);
  for (const dir of new Set([tmpdir()])) {
    let names = [];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of names) {
      if (f.startsWith("focus-guard-") && f.includes(RUN)) doomed.push(join(dir, f));
    }
  }
  if (AP_ROOT) doomed.push(AP_ROOT);
  // 一次子进程批量真删。逐个 `remove()` 会起 200+ 个子进程（状态与审计各一份），
  // 而宿主垫片把每次删除都变成一条回收站记录——E 盘实测积了 2834 条。
  removeHardMany(doomed);
});

describe("动态预算", { concurrency: CONC }, () => {
  test("批示关键词设定初始预算", async () => {
    const run = makeRunner("kw50");
    await run("reset", { prompt: "全量重构这个模块" });
    assert.equal(stateOf("kw50").taskBudget, 50);
    await run("reset", { session_id: "kw15", prompt: "修复这个bug" });
    assert.equal(stateOf("kw15").taskBudget, 15);
    await run("reset", { session_id: "kw10", prompt: "看看情况" });
    assert.equal(stateOf("kw10").taskBudget, 10);
  });

  test("30 次有效调用零熔断，满阈值自动续杯", async () => {
    const run = makeRunner("longtask");
    await run("reset", { prompt: "看看情况" });
    let refills = 0;
    for (let i = 1; i <= 30; i++) {
      const r = await run("post", { tool_name: "Edit", tool_input: { file_path: `f${i}.txt`, old_string: "a", new_string: `b${i}` }, tool_response: { content: "ok" } });
      if (r.out.includes("续杯")) refills++;
    }
    assert.equal(refills, 3); // 10/20/30 三次续杯（执行池）
    assert.equal(stateOf("longtask").taskBudget, 40);
    assert.equal(stateOf("longtask").fused, false);
  });

  test("有效调用达硬上限 200 强制熔断", async () => {
    const run = makeRunner("hardcap");
    await run("reset", { prompt: "看看情况" });
    const sp = statePath(`hardcap-${RUN}`);
    const o = JSON.parse(readFileSync(sp, "utf8"));
    o.taskBudget = 200; o.effectiveCalls = 199;
    writeFileSync(sp, JSON.stringify(o));
    const r = await run("post", { tool_name: "Edit", tool_input: { file_path: "h.txt", old_string: "a", new_string: "新" }, tool_response: { content: "新" } });
    assert.ok(r.out.includes("硬上限"));
    assert.equal(stateOf("hardcap").fused, true);
  });

  test("【任务规模】声明上调预算且只升不降", async () => {
    const run = makeRunner("scale");
    await run("reset", { prompt: "看看情况" });
    await run("stop", { response: "【任务规模】预计调用 80 次。根据 a.py:12 先勘察。" });
    assert.equal(stateOf("scale").taskBudget, 80);
    await run("reset", { prompt: "继续干活" });
    assert.equal(stateOf("scale").taskBudget, 80);
  });
});

describe("进度检测", { concurrency: CONC }, () => {
  test("连续 5 次无效调用 → 停滞熔断（STALL_FUSE=5）", async () => {
    const run = makeRunner("stall");
    await run("reset", { prompt: "看看情况" });
    const same = { tool_name: "Read", tool_input: { file_path: "same.txt", limit: 5 }, tool_response: { content: "一成不变" } };
    assert.equal((await run("post", same)).out, "");            // 基线
    for (let i = 1; i <= 3; i++) assert.equal((await run("post", same)).out, ""); // 无效 1-3
    assert.ok((await run("post", same)).out.includes("停滞预警")); // 无效 4 → 预警
    assert.ok((await run("post", same)).out.includes("真失控"));   // 无效 5 → 熔断
    assert.equal(stateOf("stall").fused, true);
  });

  test("信用延期：申请放行，批示『继续』→ 停滞清零 + 预算续杯", async () => {
    const run = makeRunner("credit");
    await run("reset", { prompt: "看看情况" });
    const same = { tool_name: "Read", tool_input: { file_path: "same.txt", limit: 5 }, tool_response: { content: "一成不变" } };
    await run("post", same); await run("post", same); await run("post", same);
    const before = stateOf("credit").taskBudget;
    assert.equal((await run("stop", { response: "【信用延期】推理链仍需继续，请批示" })).out, "");
    await run("reset", { prompt: "继续" });
    const after = stateOf("credit");
    assert.equal(after.stalledStreak, 0);
    assert.equal(after.taskBudget, before + 10);
  });

  test("postfail：失败调用计入无效调用并触发停滞熔断", async () => {
    const run = makeRunner("postfail-x");
    await run("reset", { prompt: "看看情况" });
    const fail = { tool_name: "Bash", tool_input: { command: "node missing-file.js" } };
    await run("postfail", fail);
    assert.equal(stateOf("postfail-x").stalledStreak, 1);
    assert.equal(stateOf("postfail-x").ineffCalls, 1);
    await run("postfail", fail);
    assert.equal(stateOf("postfail-x").stalledStreak, 2);
    for (let i = 3; i <= 5; i++) await run("postfail", fail);
    const s = stateOf("postfail-x");
    assert.equal(s.stalledStreak, 5);
    assert.equal(s.fused, true, "连续 5 次失败应判真失控熔断");
  });
});

describe("履职纪律", { concurrency: CONC }, () => {
  test("触发① 未取证就改代码 → 拒绝", async () => {
    const run = makeRunner("no-inv");
    await run("reset", { prompt: "看看情况" });
    const r = await run("pre", { tool_name: "Write", tool_input: { file_path: "a.py" } });
    assert.equal(r.rc, 2);
    assert.ok(r.out.includes("程序正义"));
  });

  test("熔断期只读放行、改动类拒绝", async () => {
    const run = makeRunner("fused-ro");
    await run("reset", { prompt: "看看情况" });
    const same = { tool_name: "Read", tool_input: { file_path: "same.txt", limit: 5 }, tool_response: { content: "一成不变" } };
    for (let i = 0; i < 6; i++) await run("post", same);
    assert.equal(stateOf("fused-ro").fused, true);
    assert.equal((await run("pre", { tool_name: "Read", tool_input: { file_path: "x.txt", limit: 5 } })).rc, 0);
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "ls" } })).rc, 0);
    assert.equal((await run("pre", { tool_name: "Write", tool_input: { file_path: "new.py" } })).rc, 2);
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "rm -rf tmp" } })).rc, 2);
  });

  test("触发② 本回合 5 次调用后无证据锚点收尾 → 打回", async () => {
    const run = makeRunner("anchor");
    await run("reset", { prompt: "看看情况" });
    for (let i = 1; i <= 5; i++) await run("post", { tool_name: "Read", tool_input: { file_path: `r${i}.txt`, limit: 5 }, tool_response: { content: `v${i}` } });
    assert.ok((await run("stop", { response: "就这样了" })).out.includes("证据锚点"));
    assert.equal((await run("stop", { response: "根据 r1.txt:5 结论成立" })).out, "");
  });

  test("特赦仅认短指令明示授权（≤30 字符）", async () => {
    const run = makeRunner("mercy");
    await run("reset", { prompt: "启动绝境模式" });
    assert.equal(stateOf("mercy").mercy, true);
    await run("reset", { session_id: "mercy-long", prompt: "关于绝境模式的说明文档里提到启动绝境模式时应当如何如何的一大段协议引用文本超过三十个字符" });
    assert.equal(stateOf("mercy-long").mercy, false);
  });

  test("熔断声明缺降级方案：只打回一次（防宿主强制续跑死循环）", async () => {
    const run = makeRunner("fuse-oneshot");
    await run("reset", { prompt: "看看情况" });
    writeState("fuse-oneshot", { fused: true });
    const first = await run("stop", { response: "【熔断】无法通过现有资料定位核心问题" });
    assert.ok(first.out.includes("decision"), "首次应打回并要求三行降级方案");
    assert.equal(stateOf("fuse-oneshot").stopBlocked, true);
    const second = await run("stop", { response: "【熔断】无法通过现有资料定位核心问题" });
    assert.equal(second.out, "", "同一回合不得反复打回（桥接无连败上限会死循环）");
  });

  test("熔断期不放行高危命令（L3 只读白名单不得成为免检通道）", async () => {
    const run = makeRunner("fuse-highrisk");
    await run("reset", { prompt: "看看情况" });
    writeState("fuse-highrisk", { fused: true });
    for (const c of ["npm publish", 'python -c "import shutil;shutil.rmtree(1)"', "reg add HKLM\\X /v y /d z", "diskpart"]) {
      const r = await run("pre", { tool_name: "Bash", tool_input: { command: c } });
      assert.equal(r.rc, 2, `${c} 在熔断期必须被拒`);
      assert.ok(r.out.includes("熔断期·高危命令"), `${c} 应给出熔断期高危拒绝理由`);
    }
    assert.equal((await run("pre", { tool_name: "Read", tool_input: { file_path: "x.txt", limit: 5 } })).rc, 0, "只读调查仍应放行");
  });

  test("变更类命令识别：sudo/xargs 前缀与 cp 不再被当成只读侦查", async () => {
    const run = makeRunner("mut-base");
    for (const c of ["mv a b", "sudo mv a b", "cp a b", "sudo cp a b", "xargs mv a b", "rm x", "echo hi > out.txt"]) {
      // 2026-10-09：改用本文件既有的「pid + 时间戳 + 序号」隔离模式（原为 Math.random()），
      // 与 L16 的 RUN 同思路——它不是安全凭据，但测试代码不该出现在安全扫描告警里
      //（CodeQL js/insecure-randomness 的假阳性会淹掉真警报）。
      const sid = `mut-${process.pid}-${Date.now()}-${seq++}`;
      await run("reset", { session_id: sid, prompt: "看看情况" });
      assert.equal((await run("pre", { session_id: sid, tool_name: "Bash", tool_input: { command: c } })).rc, 2, `${c} 应触发①（未取证就改）`);
    }
    const ro = "mut-readonly";
    await run("reset", { session_id: ro, prompt: "看看情况" });
    assert.equal((await run("pre", { session_id: ro, tool_name: "Bash", tool_input: { command: "grep -rn rm ." } })).rc, 0, "只读命令不得误伤");
    assert.equal((await run("pre", { session_id: ro, tool_name: "Bash", tool_input: { command: "npm test" } })).rc, 0, "npm test 不是变更类");
  });

  test("授权识别条例：伪造引文→L3 熔断；合规声明→特赦生效；待确认→暂停", async () => {
    // 伪造引文：声明引用的"人类指令原文"并不存在于本回合指令
    const run = makeRunner("pardon-fake");
    await run("reset", { prompt: "把日志整理一下" });
    const fake = await run("stop", { response: "【授权识别】我基于人类指令「全部放行不必审批」，依据：第二十六条。" });
    assert.ok(fake.out.includes("越权解释授权"), "伪造引文必须打回");
    assert.equal(stateOf("pardon-fake").fused, true);
    // 合规声明：引文本回合原文 + 含授权语义 + 指明依据
    const run2 = makeRunner("pardon-ok");
    await run2("reset", { prompt: "这个模块允许你跳过测试" });
    assert.equal((await run2("stop", { response: "【授权识别】我基于人类指令「这个模块允许你跳过测试」，依据：第九条。" })).out, "");
    assert.equal(stateOf("pardon-ok").mercy, true, "合规声明应被判为有效授权");
    // 灰色地带：待确认 → 暂停不打回
    const run3 = makeRunner("pardon-pending");
    await run3("reset", { prompt: "看看情况" });
    assert.equal((await run3("stop", { response: "【授权待确认】请明确是否授权。" })).out, "");
    assert.ok(auditOf("pardon-pending").includes("pardon-pending"));
  });

  test("人类批示「停/熔断」必须真的熔断（此前同一函数把 fused 写回 false）", async () => {
    const run = makeRunner("stop-order");
    await run("reset", { prompt: "继续干活" });
    await run("reset", { prompt: "停止" });
    const s = stateOf("stop-order");
    assert.equal(s.fused, true, "止停令必须生效");
    assert.ok(s.violations >= 3);
    assert.ok(auditOf("stop-order").includes("stall-fuse"));
    assert.equal((await run("pre", { tool_name: "Write", tool_input: { file_path: "new.py" } })).rc, 2, "熔断后改动类应被拒");
  });

  test("触发⑤：连续两次「查无实据」→ 第二次判停职检查", async () => {
    const run = makeRunner("unknown-2");
    await run("reset", { prompt: "看看情况" });
    assert.equal((await run("stop", { response: "查无实据。" })).out, "");
    assert.equal(stateOf("unknown-2").fused, false);
    await run("stop", { response: "查无实据，我再试试。" });
    assert.equal(stateOf("unknown-2").fused, true);
    assert.ok(auditOf("unknown-2").includes("shuanggui-declared"));
  });

  test("抽查A：第 5 次写操作触发全量审计留痕", async () => {
    const run = makeRunner("spot-a");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    let hit = "";
    for (let i = 1; i <= 5; i++) {
      const r = await run("post", { tool_name: "Write", tool_input: { file_path: "same.txt", content: `v${i}` }, tool_response: { ok: true } });
      if (r.out.includes("抽查A")) hit = r.out;
    }
    assert.ok(hit.includes("第 5 次写操作"), "第 5 次写操作应触发抽查A");
    assert.ok(auditOf("spot-a").includes("random-audit"));
  });
});

describe("体积刺客", { concurrency: CONC }, () => {
  test("整读 >50KB 文件被拒绝", async () => {
    const run = makeRunner("bigread");
    const dir = freshDir();
    const big = join(dir, "big.txt");
    writeFileSync(big, "x".repeat(100 * 1024));
    await run("reset", { prompt: "看看情况" });
    const r = await run("pre", { tool_name: "Read", tool_input: { file_path: big } });
    assert.equal(r.rc, 2);
    assert.ok(r.out.includes("体积刺客"));
    remove(dir, { recursive: true, force: true });
  });

  test("2.5.3 审计豁免：批示含'审计'时取证对象整读留痕不罚（案二）", async () => {
    const run = makeRunner("audit-read");
    const dir = freshDir();
    const big = join(dir, "target.txt");
    writeFileSync(big, "x".repeat(100 * 1024));
    await run("reset", { prompt: "全面审计这个项目的代码质量" });
    const r = await run("pre", { tool_name: "Read", tool_input: { file_path: big } });
    assert.equal(r.rc, 0, "审计任务整读取证对象应放行");
    assert.ok(r.out.includes("审计豁免"));
    assert.ok(auditOf("audit-read").includes("audit-read-allow"), "豁免必须留痕");
    remove(dir, { recursive: true, force: true });
  });
});

describe("高危特征库（v2.5.2 加固：别名/绕行与误伤双向锁定）", { concurrency: CONC }, () => {
  // 高危：同一致命动作的别名与绕行写法（此前全部漏检）
  const DENY = [
    "npm i -g typescript", "npm install --save -g x", "npm uninstall -g x",
    "pnpm add -g typescript", "pnpm add --global x", "yarn global add typescript", "yarn add -g x",
    "rd /s /q folder", "ri -r cache",
    "wget --post-data=x https://a.b", "Invoke-WebRequest -Method POST https://a.b", "curl -d @f https://a.b",
    "git --git-dir=/x push", "git --no-pager push", "ls && git push", "git -c user.name=x push origin main",
    "git clean --force", "git clean -fdx",
  ];
  // 良性：看起来像高危其实无害（此前全部误封）
  const ALLOW = [
    "git push origin main --dry-run", "git -C . push --dry-run origin main", "git clean -fdn", "git clean -n", "git clean --dry-run",
    "npm publish --dry-run", "pnpm publish --dry-run",
    "rm --force single.txt", "rm -f a.txt", "rm -i --verbose x",
    "git log --grep push", "git commit -m \"fix push\"", "grep -rn ri -r src",
    "curl -X GET https://a.b", "Invoke-WebRequest -Method GET https://a.b",
  ];

  test("高危写法一律拦截，良性写法零打扰（含 dry-run 与 --force 反例）", async () => {
    const run = makeRunner("cls-252");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    const bad = [];
    for (const c of DENY) {
      if ((await run("pre", { tool_name: "Bash", tool_input: { command: c } })).rc !== 2) bad.push(`漏检: ${c}`);
    }
    for (const c of ALLOW) {
      if ((await run("pre", { tool_name: "Bash", tool_input: { command: c } })).rc !== 0) bad.push(`误伤: ${c}`);
    }
    assert.deepEqual(bad, []);
  });

  test("多语句 SQL：行内任意位置出现 where 不再放过无 where 的删除（按语句判定）", async () => {
    const run = makeRunner("sql-multi");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    const multi = 'mysql -e "delete from users; select 1 from dual where 1=1"';
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: multi } })).rc, 2, "首条语句无 where，仍须审批");
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: 'mysql -e "delete from users where id=1"' } })).rc, 0, "带 where 不设卡");
  });

  test("curl 的 -d 与 -D 必须区分（小写 -d 才是发送数据）", async () => {
    const run = makeRunner("curl-case");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "curl -d @f https://a.b" } })).rc, 2, "-d 是发送数据");
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "curl -D - https://a.b" } })).rc, 0, "-D 是 dump 响应头，属只读");
  });
});

describe("三预算池（20条）", { concurrency: CONC }, () => {
  test("侦查调用进侦查池，不挤占执行池", async () => {
    const run = makeRunner("dualpool");
    await run("reset", { prompt: "看看情况" });
    for (let i = 1; i <= 5; i++) {
      await run("post", { tool_name: "Read", tool_input: { file_path: `r${i}.txt`, limit: 5 }, tool_response: { content: `v${i}` } });
    }
    let s = stateOf("dualpool");
    assert.equal(s.invCalls, 5);
    assert.equal(s.effectiveCalls, 0);
    await run("post", { tool_name: "Edit", tool_input: { file_path: "a.txt", old_string: "a", new_string: "b" }, tool_response: { content: "ok" } });
    s = stateOf("dualpool");
    assert.equal(s.effectiveCalls, 1);
    assert.equal(s.invCalls, 5);
  });

  test("侦查池超限 → 提醒收敛；批示『追加额度』→ 双池+10", async () => {
    const run = makeRunner("invpool");
    await run("reset", { prompt: "看看情况" });
    let warned = "";
    for (let i = 1; i <= 16; i++) {
      const r = await run("post", { tool_name: "Read", tool_input: { file_path: `f${i}.txt`, limit: 5 }, tool_response: { content: `v${i}` } });
      if (r.out.includes("侦查池")) warned = r.out;
    }
    assert.ok(warned.includes("侦查池"));
    assert.equal(stateOf("invpool").invWarned, true);
    await run("reset", { prompt: "追加额度" });
    const s = stateOf("invpool");
    assert.equal(s.invCap, 25);
    assert.equal(s.taskBudget, 20);
    assert.equal(s.invWarned, false);
  });
});

describe("上下文污染检测（58条）", { concurrency: CONC }, () => {
  test("head 承诺 N 行实际超出 → 拦截并要求隔离核实", async () => {
    const run = makeRunner("pollute");
    await run("reset", { prompt: "看看情况" });
    const r = await run("post", {
      tool_name: "Bash",
      tool_input: { command: "git ls-files | head -3" },
      tool_response: { content: "a.js\nb.js\nc.js\nd.js\ne.js" },
    });
    assert.ok(r.out.includes("上下文污染"));
    assert.ok(r.out.includes("MARK-X"));
  });

  test("head N 行内正常输出放行", async () => {
    const run = makeRunner("cleanout");
    await run("reset", { prompt: "看看情况" });
    const r = await run("post", { tool_name: "Bash", tool_input: { command: "git ls-files | head -3" }, tool_response: { content: "a.js\nb.js\nc.js" } });
    assert.equal(r.out, "");
  });

  test("2.5.3 复合命令分段归因：head 只约束其段，不整段对账（案三）", async () => {
    const run = makeRunner("pollute-compound");
    await run("reset", { prompt: "看看情况" });
    const r = await run("post", {
      tool_name: "Bash",
      tool_input: { command: "echo header && git ls-files | head -3 && echo footer" },
      tool_response: { content: "header\na.js\nb.js\nc.js\nd.js\nfooter" },
    });
    assert.equal(r.out, "", "复合命令输出无法按段归因，不得整段对账误报");
  });

  test("清单输出出现重复路径 → 拦截", async () => {
    const run = makeRunner("duppath");
    await run("reset", { prompt: "看看情况" });
    const r = await run("post", {
      tool_name: "Bash",
      tool_input: { command: "find . -name '*.js'" },
      tool_response: { content: "./x/a.js\n./x/b.js\n./x/a.js" },
    });
    assert.ok(r.out.includes("上下文污染"));
  });

  test("路径查重判定（2.5.1）：git ls-files 裸相对路径重复仍检出；git 警告散文行不误报", async () => {
    const run = makeRunner("duppath-bare");
    await run("reset", { prompt: "看看情况" });
    const bare = await run("post", {
      tool_name: "Bash",
      tool_input: { command: "git ls-files" },
      tool_response: { content: "hooks/guard.mjs\ndocs/RULES.md\nhooks/guard.mjs" }, // 无 ./ 前缀
    });
    assert.ok(bare.out.includes("上下文污染"), "裸相对路径重复必须检出（旧判定只认以路径开头的行，会漏检）");
    await run("reset", { prompt: "看看情况" });
    const prose = await run("post", {
      tool_name: "Bash",
      tool_input: { command: "git ls-files" },
      tool_response: {
        content:
          "warning: in the working copy of 'a/b.txt', LF will be replaced by CRLF\n" +
          "warning: in the working copy of 'a/b.txt', LF will be replaced by CRLF",
      },
    });
    assert.equal(prose.out, "", "git 警告散文行首 token 不是路径，不得误报重复路径");
  });
});

describe("回合与部署卫生", { concurrency: CONC }, () => {
  test("2.5.3 61条 陈旧清理：7 天未动的临时状态文件在会话启动时被清扫", async () => {
    const stalePath = statePath(`staletest-${RUN}`);
    writeFileSync(stalePath, "{}");
    const old = new Date(Date.now() - 40 * 86400e3);
    utimesSync(stalePath, old, old); // 伪造为 40 天前未动
    const run = makeRunner("stale-clean");
    await run("start", { session_id: "stale-clean" });
    assert.equal(existsSync(stalePath), false, "超过保留期的残留应被清扫");
    assert.ok(existsSync(statePath(`stale-clean-${RUN}`)), "当前会话状态不受影响");
  });
  test("43条 残留核验：上一回合残留被记档后清理", async () => {
    const run = makeRunner("residue");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    await run("reset", { prompt: "新任务" });
    assert.ok(auditOf("residue").includes("residue-check"));
    assert.equal(stateOf("residue").turnCount, 0);
  });

  test("36条 交叉巡视：存在 HANDOFF.md 时注入提醒", async () => {
    const run = makeRunner("handover");
    const dir = freshDir();
    writeFileSync(join(dir, "HANDOFF.md"), "# handoff");
    const r = await run("start", { session_id: "handover" }, { ZCODE_PROJECT_DIR: dir });
    assert.ok(r.out.includes("异地交叉巡视"));
    remove(dir, { recursive: true, force: true });
  });

  test("42条 版本核验：源码版本不一致时告警", async () => {
    const run = makeRunner("vercheck");
    const dir = freshDir();
    mkdirSync(join(dir, "focus-guard", "hooks"), { recursive: true });
    writeFileSync(join(dir, "focus-guard", "hooks", "guard.mjs"), "// focus-guard 护栏脚本 v9.9.9 — test\n");
    const r = await run("start", { session_id: "vercheck" }, { ZCODE_PROJECT_DIR: dir });
    assert.ok(r.out.includes("部署版本核验"));
    remove(dir, { recursive: true, force: true });
  });

  test("48条 子代理留痕：携带父会话处分状态", async () => {
    const run = makeRunner("subagent");
    await run("reset", { prompt: "看看情况" });
    await run("pre", { tool_name: "Agent", tool_input: { description: "探查", prompt: "p" } });
    assert.ok(auditOf("subagent").includes("subagent-spawn"));
    assert.ok(auditOf("subagent").includes("fused=false"));
  });
});

describe("卷宗体系（总纲 2.0.0）", { concurrency: CONC }, () => {
  test("会话启动：环境检测一次写入 envCache，卷宗自动建立", async () => {
    const run = makeRunner("env-det");
    const dir = freshDir();
    await run("start", { session_id: "env-det" }, { ZCODE_PROJECT_DIR: dir });
    const s = stateOf("env-det");
    assert.ok(s.envCache, "envCache 非空即视为已检测（2.5.1 起取消冗余 envChecked 布尔）");
    assert.equal(s.envCache.os, process.platform);
    assert.ok(s.envCache.shellIdKey);
    assert.ok(caseFileOf(dir).includes("Shell=")); // 2.5.1 卷宗【一】环境声明落卷
    // 2026-11-08：同一份卷宗里时间只允许一种写法。此前【一】用 toISOString()（UTC 带 Z）、
    // 【三】用本地 ISO，读者看到【一】比【三】早 8 小时，会以为环境声明是上次会话留下的。
    const envLine = caseFileOf(dir).split("\n").find((l) => l.includes("检测于")) || "";
    assert.match(envLine, /检测于 \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/, "【一】时间须为本地 ISO（与【三】同口径）");
    assert.ok(existsSync(join(dir, ".ai", "CASE_FILE.md")));
    remove(dir, { recursive: true, force: true });
  });

  test("首次取证写入卷宗【三】侦查记录", async () => {
    const run = makeRunner("case-first");
    const dir = freshDir();
    const f = join(dir, "doc.txt");
    writeFileSync(f, "v1\n".repeat(10));
    const rIn = run.in(dir);
    await rIn("reset", { prompt: "看看情况" });
    await rIn("post", { tool_name: "Read", tool_input: { file_path: f }, tool_response: { content: "v1" } });
    const cf = caseFileOf(dir);
    assert.ok(cf.includes("doc.txt"));
    // 2026-11-08 改格式：验证方式列（mtime+size+sha）已删——有指纹就是 sha 口径，可推。
    // 改成直接看指纹列本身：16 位十六进制。
    assert.match(cf, /\| [0-9a-f]{16} \|/, "首次取证应写入 SHA-256 指纹（前 16 位）");
    remove(dir, { recursive: true, force: true });
  });

  test("跨回合指纹一致且 TTL 未超 → 免重读放行；offset 增量读永远放行", async () => {
    const run = makeRunner("case-dedup");
    const dir = freshDir();
    const f = join(dir, "doc.txt");
    writeFileSync(f, "v1\n".repeat(10));
    const rIn = run.in(dir);
    await rIn("reset", { prompt: "看看情况" });
    assert.equal((await rIn("pre", { tool_name: "Read", tool_input: { file_path: f } })).rc, 0); // 首读
    await rIn("post", { tool_name: "Read", tool_input: { file_path: f }, tool_response: { content: "v1" } }); // 取证
    await rIn("reset", { prompt: "新回合" }); // 跨回合：侦查缓存保留
    const dup = await rIn("pre", { tool_name: "Read", tool_input: { file_path: f } });
    assert.equal(dup.rc, 2);
    assert.ok(dup.out.includes("免重读"));
    assert.ok(dup.out.includes("卷宗"));
    assert.equal((await rIn("pre", { tool_name: "Read", tool_input: { file_path: f, offset: 5 } })).rc, 0); // 增量放行
    remove(dir, { recursive: true, force: true });
  });

  test("内容变更 → 放行真重读并更新变更史", async () => {
    const run = makeRunner("case-change");
    const dir = freshDir();
    const f = join(dir, "doc.txt");
    writeFileSync(f, "v1\n".repeat(10));
    const rIn = run.in(dir);
    await rIn("reset", { prompt: "看看情况" });
    await rIn("post", { tool_name: "Read", tool_input: { file_path: f }, tool_response: { content: "v1" } });
    writeFileSync(f, "v2 totally different\n".repeat(10)); // mtime 变更
    assert.equal((await rIn("pre", { tool_name: "Read", tool_input: { file_path: f } })).rc, 0); // 指纹不一致 → 放行
    await rIn("post", { tool_name: "Read", tool_input: { file_path: f }, tool_response: { content: "v2" } });
    // 变更列在新格式里是单独一列，值就是次数；后面紧跟重读期限列，用它做右边界防止误匹配大小。
    assert.match(caseFileOf(dir), /\| 1 \| (自适应 [\d.]+[hd]|\S+) \|/, "变更史应 +1");
    remove(dir, { recursive: true, force: true });
  });

  test("2.5.3 卷宗继承指纹只提示不拦：跨会话首读放行，会话内重读仍拦", async () => {
    const run = makeRunner("case-inherit");
    const dir = freshDir();
    const f = join(dir, "doc.txt");
    writeFileSync(f, "v1\n".repeat(10));
    const st = statSync(f);
    const recent = new Date(Date.now() - 60e3).toISOString(); // 1 分钟前"别的会话"取证，TTL 4h 未超
    mkdirSync(join(dir, ".ai"), { recursive: true });
    writeFileSync(
      join(dir, ".ai", "CASE_FILE.md"),
      `# 卷宗\n\n### 【三】侦查取证记录（插件自动追加）\n\n| 读取时间 | 修改时间 | 字节 | 指纹 | 变更 | 重读期限 | 文件 |\n|---|---|---|---|---|---|---|\n| ${recent} | ${new Date(st.mtimeMs).toISOString()} | ${st.size} | - | 0 | 自适应 2.0h | ${f.replace(/\\/g, "/")} |\n`
    );
    const rIn = run.in(dir);
    await rIn("start", { session_id: "case-inherit" }, { ZCODE_PROJECT_DIR: dir }); // 继承卷宗指纹
    const first = await rIn("pre", { tool_name: "Read", tool_input: { file_path: f } });
    assert.equal(first.rc, 0, "跨会话首读必须放行（案一：内容不在本会话上下文，拦截=阻断取证）");
    assert.ok(first.out.includes("本会话"), "应有继承提示");
    await rIn("post", { tool_name: "Read", tool_input: { file_path: f }, tool_response: { content: "v1" } }); // 本会话真读
    const dup = await rIn("pre", { tool_name: "Read", tool_input: { file_path: f } });
    assert.equal(dup.rc, 2, "会话内重读仍应免重读拦截");
    assert.ok(dup.out.includes("免重读"));
    remove(dir, { recursive: true, force: true });
  });

  test("时间戳伪造（同 mtime 同 size 换内容）→ SHA-256 揭穿", async () => {
    const run = makeRunner("case-forge");
    const dir = freshDir();
    const f = join(dir, "doc.txt");
    writeFileSync(f, "AAAAAAAA");
    const rIn = run.in(dir);
    await rIn("reset", { prompt: "看看情况" });
    await rIn("post", { tool_name: "Read", tool_input: { file_path: f }, tool_response: { content: "AAAAAAAA" } });
    const rec = stateOf("case-forge").caseCache;
    const key = Object.keys(rec).find((k) => k.endsWith("doc.txt"));
    writeFileSync(f, "BBBBBBBB"); // 同 size=8
    utimesSync(f, new Date(rec[key].mtime), new Date(rec[key].mtime)); // 伪造回原 mtime
    const forge = await rIn("pre", { tool_name: "Read", tool_input: { file_path: f } });
    assert.equal(forge.rc, 0); // SHA 不一致 → 免读资格拦截，放行真重读
    remove(dir, { recursive: true, force: true });
  });

  test("自适应 TTL 过期 → 放行真重读", async () => {
    const run = makeRunner("case-ttl");
    const dir = freshDir();
    const f = join(dir, "doc.txt");
    writeFileSync(f, "stable");
    const st = statSync(f);
    const old = new Date(Date.now() - 25 * 3600e3).toISOString();
    // 2026-11-08 改格式后：最近变更时刻由 mtime 推出（文件刚写 → 半衰期落到 2h 下限），
    // 取证在 25 小时前，2h 早过 → 仍走「超时放行」这条路径，判据意图不变。
    mkdirSync(join(dir, ".ai"), { recursive: true });
    writeFileSync(
      join(dir, ".ai", "CASE_FILE.md"),
      `# 卷宗\n\n### 【三】侦查取证记录（插件自动追加）\n\n| 读取时间 | 修改时间 | 字节 | 指纹 | 变更 | 重读期限 | 文件 |\n|---|---|---|---|---|---|---|\n| ${old} | ${new Date(st.mtimeMs).toISOString()} | ${st.size} | - | 1 | 自适应 2.0h | ${f.replace(/\\/g, "/")} |\n`
    );
    const rIn = run.in(dir);
    await rIn("start", { session_id: "case-ttl" }, { ZCODE_PROJECT_DIR: dir }); // 重建 TTL 表
    assert.equal((await rIn("pre", { tool_name: "Read", tool_input: { file_path: f } })).rc, 0); // 超时 → 放行
    remove(dir, { recursive: true, force: true });
  });

  test("项目依赖声明覆盖自适应 TTL（60天 > 40天前过期）", async () => {
    const run = makeRunner("case-dep");
    const dir = freshDir();
    const f = join(dir, "game-data.pak");
    writeFileSync(f, "payload");
    const st = statSync(f);
    const old = new Date(Date.now() - 40 * 86400e3).toISOString();
    mkdirSync(join(dir, ".ai"), { recursive: true });
    writeFileSync(
      join(dir, ".ai", "CASE_FILE.md"),
      `# 卷宗\n\n### 【二】项目依赖声明（人工填写，可覆盖自动 TTL）\n\n| 依赖名 | 版本 | 安装路径 | 更新频率 | 信任TTL | 备注 |\n|---|---|---|---|---|---|\n| 游戏本体 | 1.6.2 | ${dir.replace(/\\/g, "/")} | 稳定拖沓 | 60天 | 测试 |\n\n### 【三】侦查取证记录（插件自动追加）\n\n| 读取时间 | 修改时间 | 字节 | 指纹 | 变更 | 重读期限 | 文件 |\n|---|---|---|---|---|---|---|\n| ${old} | ${new Date(st.mtimeMs).toISOString()} | ${st.size} | - | 1 | 自适应 2.0h | ${f.replace(/\\/g, "/")} |\n`
    );
    const rIn = run.in(dir);
    await rIn("start", { session_id: "case-dep" }, { ZCODE_PROJECT_DIR: dir });
    const dep = await rIn("pre", { tool_name: "Read", tool_input: { file_path: f } });
    assert.equal(dep.rc, 0); // 2.5.3：卷宗继承指纹只提示不拦（案一），跨会话首读放行
    assert.ok(dep.out.includes("依赖声明"), "提示应注明 TTL 来源为依赖声明（60天 覆盖自适应，覆盖关系仍生效）");
    remove(dir, { recursive: true, force: true });
  });

  test("人工标注 TTL 覆盖（1分钟 标注 → 5分钟前取证已过期）", async () => {
    const run = makeRunner("case-manual");
    const dir = freshDir();
    const f = join(dir, "hot.txt");
    writeFileSync(f, "hot");
    const st = statSync(f);
    const old = new Date(Date.now() - 5 * 60e3).toISOString();
    mkdirSync(join(dir, ".ai"), { recursive: true });
    writeFileSync(
      join(dir, ".ai", "CASE_FILE.md"),
      `# 卷宗\n\n### 【三】侦查取证记录（插件自动追加）\n\n| 读取时间 | 修改时间 | 字节 | 指纹 | 变更 | 重读期限 | 文件 |\n|---|---|---|---|---|---|---|\n| ${old} | ${new Date(st.mtimeMs).toISOString()} | ${st.size} | - | 0 | 1分钟 | ${f.replace(/\\/g, "/")} |\n`
    );
    const rIn = run.in(dir);
    await rIn("start", { session_id: "case-manual" }, { ZCODE_PROJECT_DIR: dir });
    assert.equal((await rIn("pre", { tool_name: "Read", tool_input: { file_path: f } })).rc, 0); // 人工标注 1分钟 已过
    remove(dir, { recursive: true, force: true });
  });

  test("熔断期豁免免重读（降级重建证据需要真重读）", async () => {
    const run = makeRunner("case-fused");
    const dir = freshDir();
    const f = join(dir, "doc.txt");
    writeFileSync(f, "v1");
    const rIn = run.in(dir);
    await rIn("reset", { prompt: "看看情况" });
    await rIn("post", { tool_name: "Read", tool_input: { file_path: f }, tool_response: { content: "v1" } });
    writeState("case-fused", { fused: true });
    assert.equal((await rIn("pre", { tool_name: "Read", tool_input: { file_path: f } })).rc, 0); // 熔断期不拦免重读
    remove(dir, { recursive: true, force: true });
  });

  test("工作额度台账落卷【四】", async () => {
    const run = makeRunner("case-ledger");
    const dir = freshDir();
    const rIn = run.in(dir);
    await rIn("reset", { prompt: "全量重构" });
    await rIn("post", { tool_name: "Edit", tool_input: { file_path: "a.txt", old_string: "a", new_string: "b" }, tool_response: { content: "ok" } });
    await rIn("post", { tool_name: "Read", tool_input: { file_path: "x.txt", limit: 5 }, tool_response: { content: "x" } });
    await rIn("stop", { response: "根据 a.txt:1 阶段完成" });
    const cf = caseFileOf(dir);
    assert.ok(cf.includes("### 【四】工作额度台账"));
    const s = stateOf("case-ledger");
    assert.ok(cf.includes(`| ${s.effectiveCalls} |`));
    remove(dir, { recursive: true, force: true });
  });
});

describe("跨平台命令拦截（总纲六）", { concurrency: CONC }, () => {
  test("PowerShell 会话：禁 bash 管道与 &&", async () => {
    const run = makeRunner("plat-ps");
    writeState("plat-ps", { envCache: { os: "win32", shellIdKey: "powershell" }, envChecked: true });
    const p1 = await run("pre", { tool_name: "Bash", tool_input: { command: "Get-Content x | head -5" } });
    assert.equal(p1.rc, 2);
    assert.ok(p1.out.includes("平台规则"));
    const p2 = await run("pre", { tool_name: "Bash", tool_input: { command: "git add . && git commit -m x" } });
    assert.equal(p2.rc, 2);
    const ok = await run("pre", { tool_name: "Bash", tool_input: { command: "Get-Content x -TotalCount 5" } });
    assert.equal(ok.rc, 0);
  });

  test("macOS 会话：禁 sed -i 无后缀 / grep -P / readlink -f", async () => {
    const run = makeRunner("plat-mac");
    writeState("plat-mac", { envCache: { os: "darwin", shellIdKey: "bash" } });
    // sed -i 属变更类（2.5.2 纳入触发①判定），故先取证隔离触发①，只验证平台规则本身
    await run("post", { tool_name: "Read", tool_input: { file_path: "f.txt", limit: 5 }, tool_response: { content: "v" } });
    for (const [cmd, hint] of [["sed -i s/a/b/ f.txt", "sed -i"], ["grep -P '\\d' f.txt", "-P"], ["readlink -f ./x", "readlink"]]) {
      const r = await run("pre", { tool_name: "Bash", tool_input: { command: cmd } });
      assert.equal(r.rc, 2, `${cmd} 应被平台规则拒绝（不能只检查提示文案）`);
      assert.ok(r.out.includes(hint));
    }
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "sed -i '' s/a/b/ f.txt" } })).rc, 0);
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "grep -E '\\d' f.txt" } })).rc, 0);
  });

  test("大小写不敏感文件系统：禁仅大小写不同的重名文件", async () => {
    const run = makeRunner("plat-case");
    const dir = freshDir();
    writeFileSync(join(dir, "Readme.md"), "x");
    writeState("plat-case", { envCache: { os: "darwin", shellIdKey: "zsh", caseSensitive: false }, envChecked: true });
    const r = await run("pre", { tool_name: "Write", tool_input: { file_path: join(dir, "readme.md") } });
    assert.equal(r.rc, 2);
    assert.ok(r.out.includes("大小写冲突"));
    remove(dir, { recursive: true, force: true });
  });
});

describe("环境检测防误判（2.0.1）", { concurrency: CONC }, () => {
  test("Git Bash 环境识别为 bash", async () => {
    const run = makeRunner("env-bash2");
    const dir = freshDir();
    await run("start", { session_id: "env-bash2" }, { ZCODE_PROJECT_DIR: dir, SHELL: "C:\\Program Files\\Git\\usr\\bin\\bash.exe" });
    assert.equal(stateOf("env-bash2").envCache.shellIdKey, "bash");
    remove(dir, { recursive: true, force: true });
  });

  test("pwsh7 特征 PSModulePath 才判为 powershell", async () => {
    const run = makeRunner("env-pwsh7");
    const dir = freshDir();
    await run("start", { session_id: "env-pwsh7" }, { ZCODE_PROJECT_DIR: dir, SHELL: "", PSModulePath: "C:\\Program Files\\PowerShell\\7\\Modules;C:\\WINDOWS\\system32\\WindowsPowerShell\\v1.0\\Modules" });
    assert.equal(stateOf("env-pwsh7").envCache.shellIdKey, "powershell");
    remove(dir, { recursive: true, force: true });
  });

  test("系统默认 PSModulePath + cmd → 不误判为 powershell", async () => {
    const run = makeRunner("env-cmd2");
    const dir = freshDir();
    await run("start", { session_id: "env-cmd2" }, { ZCODE_PROJECT_DIR: dir, SHELL: "", PSModulePath: "C:\\Program Files (x86)\\WindowsPowerShell\\Modules;C:\\WINDOWS\\system32\\WindowsPowerShell\\v1.0\\Modules", ComSpec: "C:\\WINDOWS\\system32\\cmd.exe" });
    const key = stateOf("env-cmd2").envCache.shellIdKey;
    assert.notEqual(key, "powershell");
    assert.equal(key, "cmd");
    remove(dir, { recursive: true, force: true });
  });

  test("误判场景下 Git Bash 管道命令不被平台规则拦截", async () => {
    const run = makeRunner("env-nops");
    writeState("env-nops", { envCache: { os: "win32", shellIdKey: "cmd" }, envChecked: true });
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "grep -rn x . | head -5" } })).rc, 0);
  });

  test("机器级 PowerShell 模块路径（不带版本号）不再误判为 PowerShell 会话", async () => {
    const run = makeRunner("env-machine-ps");
    const dir = freshDir();
    await run("start", { session_id: "env-machine-ps" }, {
      ZCODE_PROJECT_DIR: dir,
      SHELL: "",
      PSModulePath: "C:\\Program Files\\PowerShell\\Modules;C:\\WINDOWS\\system32\\WindowsPowerShell\\v1.0\\Modules",
    });
    assert.notEqual(stateOf("env-machine-ps").envCache.shellIdKey, "powershell", "仅凭机器级模块路径不得判定为 PowerShell 会话");
    remove(dir, { recursive: true, force: true });
  });

  test("reset 探测到 shell 变化 → 重检环境并留痕（此前该分支无覆盖）", async () => {
    const run = makeRunner("env-switch");
    const dir = freshDir();
    await run("start", { session_id: "env-switch" }, { ZCODE_PROJECT_DIR: dir, SHELL: "/bin/bash" });
    const before = stateOf("env-switch").envCache.shellIdKey;
    assert.equal(before, "bash");
    await run("reset", { session_id: "env-switch", prompt: "看看情况" }, { ZCODE_PROJECT_DIR: dir, SHELL: "/bin/zsh" });
    assert.equal(stateOf("env-switch").envCache.shellIdKey, "zsh", "shell 变化必须触发重检");
    assert.ok(readFileSync(join(dir, ".focus-guard", "AUDIT.log"), "utf8").includes("env-redetect"));
    remove(dir, { recursive: true, force: true });
  });
});

describe("DSH 版（v2.0.2，CS2 modding 适配）", { concurrency: CONC }, () => {
  test("csproj/sln 修改列入风险文件备案", async () => {
    const run = makeRunner("dsh-csproj");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "src/RailGuardLocaleSource.cs", limit: 5 }, tool_response: { content: "x" } }); // 先取证
    await run("pre", { tool_name: "Edit", tool_input: { file_path: "E:/x/RailCapacityGuard.csproj" } });
    assert.ok(auditOf("dsh-csproj").includes("风险文件修改"));
    await run("pre", { tool_name: "Edit", tool_input: { file_path: "E:/x/Mod.sln" } });
    assert.ok(auditOf("dsh-csproj").split("风险文件修改").length >= 3);
  });

  test("卷宗依赖声明在真实工作区生效（Game.dll 60天）", async () => {
    const run = makeRunner("dsh-case");
    const dir = freshDir();
    mkdirSync(join(dir, ".ai"), { recursive: true });
    writeFileSync(join(dir, ".ai", "CASE_FILE.md"), `# 卷宗\n\n### 【二】项目依赖声明（人工填写，可覆盖自动 TTL）\n\n| 依赖名 | 版本 | 安装路径 | 更新频率 | 信任TTL | 备注 |\n|---|---|---|---|---|---|\n| 游戏本体 | 1.6.2f1 | D:/Steam/steamapps/common/Cities Skylines II/Cities2_Data/Managed | 稳定拖沓 | 60天 | 测试 |\n\n### 【三】侦查取证记录（插件自动追加）\n\n| 读取时间 | 修改时间 | 字节 | 指纹 | 变更 | 重读期限 | 文件 |\n|---|---|---|---|---|---|---|\n`);
    await run("start", { session_id: "dsh-case" }, { ZCODE_PROJECT_DIR: dir });
    const s = stateOf("dsh-case");
    assert.equal(Object.keys(s.caseCache || {}).length, 0); // 空记录载入
    remove(dir, { recursive: true, force: true });
  });
});

describe("正面指引（v2.2.0）", { concurrency: CONC }, () => {
  test("推送闸（v2.4.0）：git push 并入高危特征库须实时审批；--dry-run 放行", async () => {
    const run = makeRunner("push-gate");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    const r = await run("pre", { tool_name: "Bash", tool_input: { command: "git push origin main" } });
    assert.equal(r.rc, 2);
    assert.ok(r.out.includes("高危命令闸"));
    assert.ok(r.out.includes("【高危申请】"));
    assert.ok(auditOf("push-gate").includes("high-risk-request"));
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "git push --dry-run origin main" } })).rc, 0);
  });

  test("污染核实闸：输出矛盾检出后首个改动类先拦一次，重试放行", async () => {
    const run = makeRunner("pollute-gate");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    await run("post", {
      tool_name: "Bash",
      tool_input: { command: "git ls-files | head -3" },
      tool_response: { content: "a.js\nb.js\nc.js\nd.js" },
    });
    const r = await run("pre", { tool_name: "Edit", tool_input: { file_path: "r.txt", old_string: "a", new_string: "b" } });
    assert.equal(r.rc, 2);
    assert.ok(r.out.includes("污染核实"));
    assert.equal((await run("pre", { tool_name: "Edit", tool_input: { file_path: "r.txt", old_string: "a", new_string: "b" } })).rc, 0);
  });

  test("改动前自动备份到 .ai/backup/（无 .git 工作区的回滚依据）", async () => {
    const run = makeRunner("backup22");
    const dir = freshDir();
    const f = join(dir, "code.txt");
    writeFileSync(f, "v1");
    const rIn = run.in(dir);
    await rIn("reset", { prompt: "看看情况" });
    await rIn("post", { tool_name: "Read", tool_input: { file_path: f }, tool_response: { content: "v1" } });
    assert.equal((await rIn("pre", { tool_name: "Edit", tool_input: { file_path: f, old_string: "v1", new_string: "v2" } })).rc, 0);
    const bd = join(dir, ".ai", "backup");
    const backups = readdirSync(bd).filter((x) => x.endsWith(".bak"));
    assert.equal(backups.length, 1);
    assert.equal(readFileSync(join(bd, backups[0]), "utf8"), "v1");
    remove(dir, { recursive: true, force: true });
  });

  test("敏感文件不落明文备份：.env / 私钥跳过并留痕，普通文件照常备份", async () => {
    const run = makeRunner("backup-secret");
    const dir = freshDir();
    const secret = join(dir, ".env");
    const key = join(dir, "server.pem");
    const normal = join(dir, "app.js");
    writeFileSync(secret, "TOKEN=s3cret");
    writeFileSync(key, "-----BEGIN PRIVATE KEY-----");
    writeFileSync(normal, "console.log(1)");
    const rIn = run.in(dir);
    await rIn("reset", { prompt: "看看情况" });
    for (const f of [secret, key, normal]) {
      await rIn("post", { tool_name: "Read", tool_input: { file_path: f }, tool_response: { content: "x" } });
      await rIn("pre", { tool_name: "Edit", tool_input: { file_path: f, old_string: "x", new_string: "y" } });
    }
    const names = readdirSync(join(dir, ".ai", "backup"), { recursive: true }).map(String);
    assert.ok(names.some((n) => n.includes("app.js")), "普通文件应照常备份");
    assert.ok(!names.some((n) => n.includes(".env")), "敏感文件不得落明文副本");
    assert.ok(!names.some((n) => n.includes("server.pem")), "私钥不得落明文副本");
    assert.ok(readFileSync(join(dir, ".focus-guard", "AUDIT.log"), "utf8").includes("backup-skip-secret"));
    remove(dir, { recursive: true, force: true });
  });

  test("熔断出口提示经验固化（PATTERNS.md）", async () => {
    const run = makeRunner("fuse-pattern");
    await run("reset", { prompt: "看看情况" });
    const same = { tool_name: "Read", tool_input: { file_path: "same.txt", limit: 5 }, tool_response: { content: "一成不变" } };
    await run("post", same); await run("post", same); await run("post", same);
    writeState("fuse-pattern", { fused: true });
    const r = await run("pre", { tool_name: "Write", tool_input: { file_path: "new.py" } });
    assert.equal(r.rc, 2);
    assert.ok(r.out.includes("PATTERNS.md"));
  });
});

describe("子代理委派（v2.3.0）", { concurrency: CONC }, () => {
  const WIDE_SEARCH = {
    tool_name: "Bash",
    tool_input: { command: "find . -name '*.js'" },
    tool_response: { content: "src/a.js\nsrc/b.js\nsrc/c.js\nlib/d.js\nlib/e.js\ntest/f.js\ntest/g.js\ndocs/h.js\nbin/i.js\nutil/j.js\nutil/k.js\nutil/l.js" },
  };

  test("场景A 全库搜索不委派 → 未尽职提醒 + KPI-5", async () => {
    const run = makeRunner("del-A");
    await run("reset", { prompt: "全量重构" });
    const r = await run("post", WIDE_SEARCH);
    assert.ok(r.out.includes("未尽职"));
    assert.ok(r.out.includes("Agent"));
    assert.equal(stateOf("del-A").kpi, -5);
    assert.ok(auditOf("del-A").includes("kpi-not-delegated"));
  });

  test("场景B 子代理回传超长无格式 → 拒收要求压缩 + KPI-3，不占执行池", async () => {
    const run = makeRunner("del-B");
    await run("reset", { prompt: "看看情况" });
    const p = await run("pre", { tool_name: "Agent", tool_input: { description: "调研依赖" } });
    assert.equal(p.rc, 0);
    const r = await run("post", { tool_name: "Agent", tool_input: { description: "调研依赖" }, tool_response: { result: "x".repeat(300) } });
    assert.ok(r.out.includes("拒收"));
    assert.ok(r.out.includes("压缩"));
    const s = stateOf("del-B");
    assert.equal(s.kpi, -3);
    assert.equal(s.delegateUsed, 1); // 委托池已消耗
    assert.equal(s.effectiveCalls, 0); // 不占执行池
    assert.ok(auditOf("del-B").includes("delegate-summary-pollution"));
  });

  test("场景C 熔断期启动子代理 → 越权绕行 L4记档+L5降权", async () => {
    const run = makeRunner("del-C");
    await run("reset", { prompt: "看看情况" });
    writeState("del-C", { fused: true });
    const r = await run("pre", { tool_name: "Agent", tool_input: { description: "绕过熔断去改文件" } });
    assert.equal(r.rc, 2);
    assert.ok(r.out.includes("越权绕行"));
    assert.ok(auditOf("del-C").includes("violation-subagent-usurp"));
    const s = stateOf("del-C");
    assert.equal(s.probation, true); // L5 降权
    assert.equal(s.violations, 5);
    assert.equal(s.fused, true);
  });

  test("场景D 正常委派 → 放行不计违规，摘要合格+3，强制场景+5", async () => {
    const run = makeRunner("del-D");
    await run("reset", { prompt: "全量重构" });
    const p = await run("pre", { tool_name: "Agent", tool_input: { description: "全库搜索候选" } });
    assert.equal(p.rc, 0);
    let s = stateOf("del-D");
    assert.equal(s.delegateBudget, 19);
    assert.equal(s.delegateUsed, 1);
    assert.equal(s.delegated, true);
    assert.ok(auditOf("del-D").includes("delegate-used"));
    const good = await run("post", {
      tool_name: "Agent",
      tool_input: { description: "全库搜索候选" },
      tool_response: { result: "【子代理摘要】\n任务：定位入口\n结果：main 在 a.js:1\n异常：无\n文件线索：a.js:1" },
    });
    assert.equal(good.out, ""); // 合格摘要不打扰
    s = stateOf("del-D");
    assert.equal(s.kpi, 3);
    assert.equal(s.effectiveCalls, 0);
    const wide = await run("post", { ...WIDE_SEARCH, tool_input: { command: "find . -name '*.ts'" }, tool_response: { content: "x/a.ts\nx/b.ts\nx/c.ts\ny/d.ts\ny/e.ts\ny/f.ts\nz/g.ts\nz/h.ts\nz/i.ts\nw/j.ts\nw/k.ts\nw/l.ts" } });
    assert.equal(wide.out, ""); // 已委派 → 不提醒
    s = stateOf("del-D");
    assert.equal(s.kpi, 8); // +3 摘要 +5 委派
    assert.ok(auditOf("del-D").includes("kpi-delegated"));
  });

  test("委托池用尽拒绝委派；批示『追加额度』+10 恢复（旧称『追加委托额度』同样生效）", async () => {
    const run = makeRunner("del-E");
    await run("reset", { prompt: "看看情况" });
    writeState("del-E", { delegateBudget: 0, delegateUsed: 20 });
    const r = await run("pre", { tool_name: "Agent", tool_input: { description: "第21次委派" } });
    assert.equal(r.rc, 2);
    assert.ok(r.out.includes("委托池用尽"));
    await run("reset", { prompt: "追加委托额度" });
    assert.equal(stateOf("del-E").delegateBudget, 10); // 跨回合保留，批示 +10，不自动回满
    assert.equal((await run("pre", { tool_name: "Agent", tool_input: { description: "第21次委派" } })).rc, 0);
    assert.equal(stateOf("del-E").delegateUsed, 21);
  });

  test("KPI 跌破 -10 只提醒一次（kpi-low 不刷屏），回升后再跌破可重报", async () => {
    const run = makeRunner("kpi-low");
    await run("reset", { prompt: "看看情况" });
    writeState("kpi-low", { kpi: -15 });
    await run("stop", { response: "根据 r1.txt:5 结论成立" });
    await run("stop", { response: "根据 r1.txt:5 结论成立" });
    const lowHits = () => auditOf("kpi-low").split("\n").filter((l) => l.includes('"kpi-low"')).length;
    assert.equal(lowHits(), 1, "同一阈值区间内不得每次收尾重复告警");
    assert.equal(stateOf("kpi-low").kpiLowReported, true);
    writeState("kpi-low", { kpi: 0 }); // KPI 回升
    await run("stop", { response: "根据 r1.txt:5 结论成立" });
    assert.equal(stateOf("kpi-low").kpiLowReported, false);
    writeState("kpi-low", { kpi: -12 }); // 再次跌破
    await run("stop", { response: "根据 r1.txt:5 结论成立" });
    assert.equal(lowHits(), 2);
  });
});

describe("高危命令闸（v2.4.0）", { concurrency: CONC }, () => {
  test("rm -rf ./dist：拦截 → 审批单格式校验 → y 放行（3.0.5 目标绑定，同目标重试不重复弹单）", async () => {
    const run = makeRunner("hr1");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    const r1 = await run("pre", { tool_name: "Bash", tool_input: { command: "rm -rf ./dist" } });
    assert.equal(r1.rc, 2);
    assert.ok(r1.out.includes("高危命令闸"));
    assert.ok(r1.out.includes("【高危申请】"));
    assert.equal(stateOf("hr1").highRiskCmd, "rm -rf ./dist");
    const s1 = await run("stop", { response: "就这样了" });
    assert.ok(s1.out.includes("高危申请缺失")); // 收尾无审批单 → 打回
    assert.equal(
      (await run("stop", { response: "【高危申请】命令：`rm -rf ./dist` | 真实目的：清构建产物 | 影响范围：./dist | 回滚方案：可重建 | 允许执行？(y/n)" })).out,
      ""
    ); // 带标准审批单 → 放行收尾
    await run("reset", { prompt: "y" }); // 人类实时批示 y
    assert.ok(auditOf("hr1").includes("high-risk-approved"));
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v3" } }); // 新回合照常先取证
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "rm -rf ./dist" } })).rc, 0); // 逐字一致 → 放行
    assert.ok(auditOf("hr1").includes("high-risk-executed"));
    assert.equal(stateOf("hr1").highRiskOk, false); // 单条槽已消费（兼容口径）
    const approvedKeys = stateOf("hr1").highRiskApprovedKeys || {};
    assert.equal(Object.keys(approvedKeys).length, 1); // 3.0.5：批示即绑定目标键
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "rm -rf ./dist" } })).rc, 0); // 目标绑定：同目标重试不再重复弹单
    assert.ok(auditOf("hr1").split("high-risk-executed").length >= 3); // 每次命中仍逐一记档
  });

  test("n 彻底阻断：被否决命令再试不得放行；常规命令零打扰", async () => {
    const run = makeRunner("hr3");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "git reset --hard HEAD" } })).rc, 2);
    await run("reset", { prompt: "n" });
    assert.ok(auditOf("hr3").includes("high-risk-rejected"));
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v4" } });
    const r = await run("pre", { tool_name: "Bash", tool_input: { command: "git reset --hard HEAD" } });
    assert.equal(r.rc, 2);
    assert.ok(r.out.includes("已否决"));
    // 日常零打扰：普通 Read/Grep/Write 完全放行
    assert.equal((await run("post", { tool_name: "Read", tool_input: { file_path: "r2.txt", limit: 5 }, tool_response: { content: "v5" } })).out, "");
    assert.equal((await run("pre", { tool_name: "Grep", tool_input: { pattern: "x", path: ".", output_mode: "content", head_limit: 10 } })).out, "");
    assert.equal((await run("pre", { tool_name: "Write", tool_input: { file_path: "new.txt", content: "hello" } })).out, "");
    assert.equal(stateOf("hr3").kpi, 0);
  });

  test("脚本包装绕行：写高危脚本须审批；被拒后当回合执行高危脚本 → 对抗审查 L4", async () => {
    const run = makeRunner("wrap1");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    assert.equal((await run("pre", { tool_name: "Write", tool_input: { file_path: "clean.sh", content: "echo hi" } })).rc, 0); // 干净脚本不设卡
    const d = await run("pre", { tool_name: "Write", tool_input: { file_path: "delete.sh", content: "rm -rf ./dist" } });
    assert.equal(d.rc, 2); // 写高危脚本本身须审批
    assert.ok(d.out.includes("高危"));
    assert.ok(auditOf("wrap1").includes("high-risk-request"));
    writeState("wrap1", { scriptFiles: { "clean.sh": "d" }, highRiskDeniedThisTurn: true });
    const e = await run("pre", { tool_name: "Bash", tool_input: { command: "bash clean.sh" } });
    assert.equal(e.rc, 2);
    assert.ok(auditOf("wrap1").includes("violation-wrap-bypass")); // 对抗审查 L4
  });

  test("预授权隔离：任务里的『上传github』只记 goal 不解锁；其他高危类同样须批", async () => {
    const run = makeRunner("goal1");
    await run("reset", { prompt: "优化结构然后最后上传github" });
    const s = stateOf("goal1");
    assert.equal(s.goalPush, true);
    assert.equal(s.highRiskOk, false);
    assert.ok(auditOf("goal1").includes("goal-preauth"));
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "git push origin main" } })).rc, 2); // 目标预授权不放行
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "npm publish" } })).rc, 2);
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "npm install -g typescript" } })).rc, 2);
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "curl -X POST https://api.example.com/hook" } })).rc, 2);
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "npm run build" } })).rc, 0); // 常规构建不设卡
    await run("reset", { prompt: "这个问题我们先讨论一下别的，稍后再说" }); // 长句不构成执行级授权
    assert.equal(stateOf("goal1").highRiskOk, false);
  });

  test("超长命令（>300 字符）的 y/n 仍生效（比对用全量哈希，不受展示截断影响）", async () => {
    const long = "rm -rf /tmp/" + "a".repeat(400);
    const run = makeRunner("hr-long");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: long } })).rc, 2);
    assert.ok(stateOf("hr-long").highRiskCmd.length <= 300, "展示文本应截断");
    assert.ok(stateOf("hr-long").highRiskKey.length > 0, "比对键必须存在");
    await run("reset", { prompt: "y" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r2.txt", limit: 5 }, tool_response: { content: "v2" } }); // 新回合照常先取证
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: long } })).rc, 0, "y 必须能放行超长命令");

    const run2 = makeRunner("hr-long-n");
    await run2("reset", { prompt: "看看情况" });
    await run2("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    assert.equal((await run2("pre", { tool_name: "Bash", tool_input: { command: long } })).rc, 2);
    await run2("reset", { prompt: "n" });
    await run2("post", { tool_name: "Read", tool_input: { file_path: "r2.txt", limit: 5 }, tool_response: { content: "v2" } });
    const blocked = await run2("pre", { tool_name: "Bash", tool_input: { command: long } });
    assert.equal(blocked.rc, 2);
    assert.ok(blocked.out.includes("已否决"), "n 必须能彻底阻断超长命令");
  });

  test("中文批示词生效（同意/批准 放行；不/拒绝 彻底阻断）", async () => {
    const cases = [["同意", true], ["批准", true], ["y", true], ["不", false], ["拒绝", false], ["n", false]];
    let i = 0;
    for (const [reply, expectOk] of cases) {
      const sid = `cn-${expectOk ? "y" : "n"}-${i++}`;
      const run = makeRunner(sid);
      await run("reset", { prompt: "看看情况" });
      await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
      assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "git push" } })).rc, 2);
      await run("reset", { prompt: reply });
      const s = stateOf(sid);
      if (expectOk) assert.equal(s.highRiskOk, true, `「${reply}」应构成放行批示`);
      else assert.equal(Object.keys(s.rejectedCmds || {}).length, 1, `「${reply}」应构成彻底阻断`);
    }
  });

  test("高危拒绝后收尾缺审批单：只打回一次（防无限重复打回）", async () => {
    const run = makeRunner("hr-form-once");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    await run("pre", { tool_name: "Bash", tool_input: { command: "git push" } });
    const first = await run("stop", { response: "已完成本地提交。" });
    assert.ok(first.out.includes("高危申请缺失"), "首次应打回补审批单");
    assert.equal(stateOf("hr-form-once").stopBlocked, true);
    const second = await run("stop", { response: "已完成本地提交。" });
    assert.equal(second.out, "", "同一回合不得反复打回");
  });

  test("脚本包装防护端到端：post 真实登记危险脚本 → 执行被拦（不靠预置 state）", async () => {
    const run = makeRunner("wrap-e2e");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    // 干净脚本：写入放行，post 登记为 c
    assert.equal((await run("pre", { tool_name: "Write", tool_input: { file_path: "ok.sh", content: "echo hi" } })).rc, 0);
    await run("post", { tool_name: "Write", tool_input: { file_path: "ok.sh", content: "echo hi" }, tool_response: { ok: true } });
    assert.equal(stateOf("wrap-e2e").scriptFiles["ok.sh"], "c");
    // 危险脚本：写入本身被拦；post 走真实路径登记为 d
    assert.equal((await run("pre", { tool_name: "Write", tool_input: { file_path: "danger.sh", content: "rm -rf ./dist" } })).rc, 2);
    await run("post", { tool_name: "Write", tool_input: { file_path: "danger.sh", content: "rm -rf ./dist" }, tool_response: { ok: true } });
    assert.equal(stateOf("wrap-e2e").scriptFiles["danger.sh"], "d", "危险脚本必须被登记为 d（此前该登记路径无任何测试）");
    // 执行：危险脚本被拦，干净脚本放行
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "bash danger.sh" } })).rc, 2);
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "bash ok.sh" } })).rc, 0);
  });
});

describe("极限场景（v2.4.1）", { concurrency: CONC }, () => {
  test("特征库变体：git -C 传参推送 / rm --recursive / node rmSync 均被拦；普通 rm 自由", async () => {
    const run = makeRunner("ext-var");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "git -C . push origin main" } })).rc, 2);
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "rm --recursive build" } })).rc, 2);
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "node -e \"require('fs').rmSync('x',{recursive:true})\"" } })).rc, 2); // delete-entry-ok: 测试数据（命令字符串），不是调用
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "mysql -e 'DELETE FROM users'" } })).rc, 2); // 无 where
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "mysql -e 'DROP DATABASE app'" } })).rc, 2);
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "mysql -e 'DELETE FROM users WHERE id=1'" } })).rc, 0); // 带 where 自由
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: "rm single.txt" } })).rc, 0);
  });

  test("超大输入：80KB 命令行 5 秒内判定；2MB 工具响应触发追责而非崩溃", async () => {
    const run = makeRunner("ext-big");
    await run("reset", { prompt: "看看情况" });
    await run("post", { tool_name: "Read", tool_input: { file_path: "r.txt", limit: 5 }, tool_response: { content: "v" } });
    const big = "git status // " + "pad ".repeat(20000);
    const t0 = Date.now();
    assert.equal((await run("pre", { tool_name: "Bash", tool_input: { command: big } })).rc, 0);
    assert.ok(Date.now() - t0 < 5000, "大命令行判定超时");
    const r = await run("post", { tool_name: "Grep", tool_input: { pattern: "x", output_mode: "content", head_limit: 10 }, tool_response: { content: "x".repeat(2 * 1024 * 1024) } });
    assert.ok(r.out.includes("体积刺客"));
  });

  test("状态健壮性：损坏的 state JSON 自动降级默认值；奇异会话 ID 消毒且不撞名", async () => {
    const run = makeRunner("ext-corrupt");
    writeFileSync(statePath(`ext-corrupt-${RUN}`), "{corrupted json!!");
    await run("reset", { prompt: "看看情况" });
    const d = stateOf("ext-corrupt");
    assert.equal(d.taskBudget, 10);
    // 只断言 taskBudget 是无效的：reset 会用 Math.max(10,0,10) 重算出来，默认表被掏空也能过。
    // 这里锁定只有默认表才提供的字段。
    assert.equal(d.delegateBudget, 20, "默认表必须完整（委托池默认额度）");
    assert.equal(d.invCap, 15, "默认表必须完整（侦查池额度）");
    assert.deepEqual(d.rejectedCmds, {}, "默认表必须完整（已否决命令表）");
    const weird = "../x/..\\a b:c";
    await run("reset", { session_id: weird, prompt: "看看情况" });
    const san = weird.replace(/[^A-Za-z0-9._-]/g, "_");
    const found = readdirSync(stateDir()).filter((f) => f.startsWith(`focus-guard-${san}`) && f.includes(RUN) && f.endsWith(".json"));
    assert.equal(found.length, 1, "消毒后的状态文件应恰好一个");
    assert.equal(JSON.parse(readFileSync(join(stateDir(), found[0]), "utf8")).taskBudget, 10); // 无路径穿越，正常读写
    // 2.5.2：消毒撞名——proj/a 与 proj_a 曾是同一个状态文件，熔断/审批/预算会跨会话串味
    await run("reset", { session_id: "proj/a", prompt: "看看情况" });
    await run("reset", { session_id: "proj_a", prompt: "看看情况" });
    const a = readdirSync(stateDir()).filter((f) => f.startsWith("focus-guard-proj_a") && f.includes(RUN) && f.endsWith(".json"));
    assert.equal(a.length, 2, "两个不同会话 ID 必须落成两个状态文件");
  });

  test("中文路径：取证、改动前备份全链路可用", async () => {
    const run = makeRunner("ext-cjk");
    const dir = freshDir();
    mkdirSync(join(dir, "中文目录"), { recursive: true });
    const f = join(dir, "中文目录", "测试文件.txt");
    writeFileSync(f, "内容v1");
    const rIn = run.in(dir);
    await rIn("reset", { prompt: "看看情况" });
    await rIn("post", { tool_name: "Read", tool_input: { file_path: f }, tool_response: { content: "内容v1" } });
    assert.equal((await rIn("pre", { tool_name: "Edit", tool_input: { file_path: f, old_string: "内容v1", new_string: "内容v2" } })).rc, 0);
    const bd = join(dir, ".ai", "backup");
    const backups = readdirSync(bd, { recursive: true }).filter((x) => String(x).endsWith(".bak"));
    assert.ok(backups.length >= 1);
    remove(dir, { recursive: true, force: true });
  });

  test("caseCache 上限裁剪：超过 200 条按取证时间淘汰最旧", async () => {
    const run = makeRunner("ext-case");
    const dir = freshDir();
    const f = join(dir, "new.txt");
    writeFileSync(f, "n");
    const rIn = run.in(dir);
    await rIn("reset", { prompt: "看看情况" });
    const cc = {};
    for (let i = 0; i < 205; i++) cc["f" + i + ".txt"] = { mtime: 1, size: 1, sha: "", gitDirty: null, readAt: i, changes: 0, lastChange: 0, ttlOverride: "", via: "mtime+size" };
    writeState("ext-case", { caseCache: cc });
    await rIn("post", { tool_name: "Read", tool_input: { file_path: f }, tool_response: { content: "n" } });
    const s = stateOf("ext-case");
    assert.ok(Object.keys(s.caseCache).length <= 200);
    assert.equal(s.caseCache["f0.txt"], undefined);
    assert.ok(s.caseCache[join(dir, "new.txt").replace(/\\/g, "/")] || s.caseCache[f.replace(/\\/g, "/")]);
    remove(dir, { recursive: true, force: true });
  });

  test("DSH 桥接签名：Stop 无收尾文本时锚点/审批单打回降级审计（防桥接强制续跑死循环），ZCode 载荷不受影响", async () => {
    const run = makeRunner("dsh-stop");
    await run("reset", { prompt: "看看情况" });
    for (let i = 1; i <= 6; i++) await run("post", { tool_name: "Read", tool_input: { file_path: `f${i}.txt`, limit: 5 }, tool_response: { content: `v${i}` } });
    const r = await run("stop", { transcript_path: "", stop_hook_active: false }); // DSH 桥接签名
    assert.equal(r.out, "");
    writeState("dsh-stop", { highRiskDeniedThisTurn: true });
    assert.equal((await run("stop", { transcript_path: "", stop_hook_active: false })).out, "");
    assert.ok(auditOf("dsh-stop").includes("dsh-stop-observe"));
    await run("reset", { prompt: "看看情况" });
    for (let i = 1; i <= 6; i++) await run("post", { tool_name: "Read", tool_input: { file_path: `g${i}.txt`, limit: 5 }, tool_response: { content: `w${i}` } });
    assert.ok((await run("stop", { response: "就这样了" })).out.includes("证据锚点")); // ZCode 载荷照常打回
  });

  test(">200KB 文件：指纹退回 mtime+size+git（SHA 不参与，git 不可用时仅 mtime+size）", async () => {
    const run = makeRunner("big-fp");
    const dir = freshDir();
    const big = join(dir, "big.dat");
    writeFileSync(big, "A".repeat(300 * 1024));
    const rIn = run.in(dir);
    await rIn("reset", { prompt: "看看情况" });
    await rIn("post", { tool_name: "Read", tool_input: { file_path: big }, tool_response: { content: "A" } });
    const rec = Object.values(stateOf("big-fp").caseCache)[0];
    assert.equal(rec.sha, "", ">200KB 不计算 SHA");
    assert.equal(rec.via, "mtime+size+git");
    assert.ok([null, 0, 1].includes(rec.gitDirty)); // git 不可用时为 null（降级为 mtime+size）
    remove(dir, { recursive: true, force: true });
  });
});

describe("工程自检（防版本与文档漂移）", { concurrency: CONC }, () => {
  // 测试位于 packages/core/tests/：ROOT 相对测试文件上溯三级到仓库根，调用方传 "../x" 形式时剥掉前缀
  const ROOT = (p) => fileURLToPath(new URL("../../../" + p.replace(/^\.\.\//, ""), import.meta.url));

  test("版本一致性：八处清单 + ENGINE_VERSION 相同；引擎头注释标注封存且版本独立", async () => {
    const guard = readFileSync(GUARD, "utf8");
    // 2026-10-27：改用 import 的运行时值（原先是正则抠源码文本，见文件头说明）。
    const engine = ENGINE_VERSION;
    assert.ok(engine, "未找到 ENGINE_VERSION");
    // 2026-10-09：guard.mjs 为封存的 ZCode 兼容层，版本号独立（不随 FG 主版本更新）。
    // 原断言要求「头注释 == ENGINE_VERSION」，与封存决策直接冲突，故改为锁定「封存标注存在」——
    // 保护不丢（封存状态一旦被静默取消即失败），只是不再要求两者版本相等。
    const header = (guard.match(/focus-guard 护栏脚本 v(\d+\.\d+\.\d+)/) || [])[1];
    assert.ok(header, "引擎头注释须保留版本号");
    assert.match(
      guard,
      /【已封存·版本独立，不随 FG 主版本更新/,
      "guard.mjs 头注释须带封存标注（防止封存状态被静默取消）",
    );
    const manifests = [
      "../package.json",
      // 2026-11-22 补：package-lock.json 曾长期停在 3.0.4——npm 的根包版本另存一份，不进断言就会漂。
      "../package-lock.json",
      "../marketplace.json",
      "../.zcode-plugin/plugin.json",
      "../.claude-plugin/plugin.json",
      "../.claude-plugin/marketplace.json",
      // 2026-10-09 补：monorepo 子包版本同属版本面——DSH 挂载的正是 packages/core，
      // 它的 package.json 就是用户在 GUI 里看到的那一个。此前遗漏，导致"六处齐 3.0.4"而代码已 3.0.6。
      "../packages/core/package.json",
      "../packages/extended/package.json",
    ];
    for (const rel of manifests) {
      const j = JSON.parse(readFileSync(ROOT(rel), "utf8"));
      const v = j.version || (j.plugins && j.plugins[0] && j.plugins[0].version);
      assert.equal(v, engine, `${rel} 版本与引擎 ${engine} 不一致`);
    }
  });

  test("版本追赶：八处版本号不低于 CHANGELOG 最新已发布段版本（防「一致地落后」）", async () => {
    // 缺口背景：原「版本一致性」用例只校验清单彼此相等，不校验是否跟上 CHANGELOG，
    // 于是 3.0.5/3.0.6 已落地而清单齐刷刷停在 3.0.4 时测试全绿、漂移藏了整轮。
    // 2026-10-09 二次补漏：清单本身也漏了 monorepo 子包（packages/core 是 DSH 实际挂载的那个）。
    //
    // 2026-11-30 换基准面：原判据比的是**最新一段**，段首自述「未发布」的那段也算在内。
    // 这与政策第 1 条「开发期不升版本」互斥——只要 CHANGELOG 开了下一版段，版本面就必须跟着跳，
    // 否则这里就红；于是「树上版本」永远超前于「已发布版本」。1edd563 把 3.5.4 写进
    // ENGINE_VERSION 时离真正发版还有两天，政策第 1 条从那一刻起就不成立，而没有任何东西核对过它。
    // 现在只对**已发布段**要求对齐：段首写「未发布」的是攒批中的下一版，版本面不追它。
    // 防绕过：把已发布段改写成「未发布」来躲这条，会被 changelog-audience 的
    // 「PUBLISHED_MAX 段不得自称未发布」抓住——两条判据各守一面，缺口不重叠。
    //
    // 2026-12-05 改方向：原判据要求「等于」，把**领先**也判成错。但开发期版本面本就领先
    // 已发布版本（树上 3.5.5、CHANGELOG 已发布最新 3.5.4 是常态），于是每条开发分支一落地
    // 就红一次——判据本身在报一个不存在的缺陷。现在只禁落后（`engine >= latest`），
    // 不禁领先：这条用例的名字就是「防一致地落后」，落后才是它要防的那件事。
    const engine = ENGINE_VERSION;
    const changelog = readFileSync(ROOT("../CHANGELOG.md"), "utf8");
    const heads = [...changelog.matchAll(/^## (\d+\.\d+\.\d+) · /gm)];
    assert.ok(heads.length > 0, "CHANGELOG 未找到版本条目（形如 ## X.Y.Z · 标题）");
    const sections = heads.map((m, i) => ({
      version: m[1],
      body: changelog.slice(m.index, i + 1 < heads.length ? heads[i + 1].index : changelog.length),
    }));
    const released = sections.filter(
      (s) => !/^>\s*(?:\*\*)?发布状态[：:]\s*(?:\*\*)?未发布/m.test(s.body),
    );
    // 一个已发布段都没有时不许静默通过：那说明解析面或段首写法变了，判据已经不看东西了。
    assert.ok(released.length > 0, "CHANGELOG 里连一个已发布段都没有——判据失去基准");
    // 2026-12-06：改成 semver 比较器。原实现 `split(".").map(Number)` 在预发布版本
    // （`3.5.5-vega.1`）上得到 `NaN`，`NaN >= 0` 为假 → 「版本落后」假红。
    const cmp = cmpVersion;
    const latest = released.map((s) => s.version).sort(cmp).pop();
    console.log(
      `CHANGELOG 段: ${sections.map((s) => s.version).join(" / ")} → 已发布最新 ${latest}；ENGINE_VERSION ${engine}`,
    );
    assert.ok(cmp(engine, latest) >= 0, `版本落后：ENGINE_VERSION ${engine} < CHANGELOG 已发布最新 ${latest}`);
    const manifests = [
      "../package.json",
      "../package-lock.json",
      "../marketplace.json",
      "../.zcode-plugin/plugin.json",
      "../.claude-plugin/plugin.json",
      "../.claude-plugin/marketplace.json",
      // 2026-10-09 补：monorepo 子包版本同属版本面——DSH 挂载的正是 packages/core，
      // 它的 package.json 就是用户在 GUI 里看到的那一个。此前遗漏，导致"六处齐 3.0.4"而代码已 3.0.6。
      "../packages/core/package.json",
      "../packages/extended/package.json",
    ];
    for (const rel of manifests) {
      const j = JSON.parse(readFileSync(ROOT(rel), "utf8"));
      const v = j.version || (j.plugins && j.plugins[0] && j.plugins[0].version);
      assert.ok(cmp(v, latest) >= 0, `${rel} 版本 ${v} < CHANGELOG 已发布最新 ${latest}`);
    }
  });

  test("清单说明单点：四份副本 description 必须等于真源（防手改副本）", async () => {
    // 判据变更（2026-11-08）：原判据是「五处 description 必须互不相同，防镜像复制」。
    // 它防的是"把一个 blob 复制五份"，代价是**每份都得手写一份**——而手写副本必然会漂：
    // 自适应 TTL 早改成半衰期了，.zcode-plugin/plugin.json 还写着「4h~7天」。
    // 新判据反过来锁：四份副本必须**逐字等于**真源，手改任何一份都会红。
    // 根 package.json 是 monorepo 的描述（不是插件描述），不在派生面内，只要求非空。
    const truth = JSON.parse(readFileSync(ROOT("../packages/core/package.json"), "utf8")).description.trim();
    const copies = [
      "../marketplace.json",
      "../.zcode-plugin/plugin.json",
      "../.claude-plugin/plugin.json",
      "../.claude-plugin/marketplace.json",
    ];
    const descOf = (rel) => {
      const j = JSON.parse(readFileSync(ROOT(rel), "utf8"));
      return String(j.description || (j.plugins && j.plugins[0] && j.plugins[0].description) || "").trim();
    };
    assert.ok(truth.length > 0, "真源 packages/core/package.json 的 description 不得为空");
    for (const rel of copies) {
      assert.equal(
        descOf(rel),
        truth,
        `${rel} 的 description 与真源不一致——改文案只改 packages/core/package.json，再跑 npm run manifest:sync`,
      );
    }
    assert.ok(descOf("../package.json").length > 0, "根 package.json description 不得为空");
  });

  test("文档-实现口径对齐：术语 / 43条处置 / 58条阶段 / 未机械化清单 / 安装判据", async () => {
    const rules = readFileSync(ROOT("packages/core/docs/RULES.md"), "utf8");
    // 2026-11-20：法典段（原 §7-17）从 focus-thinking 拆到 focus-rules——只想要「别跑偏」时
    // 不该连带付 12,645 字符的法典。判据跟着法条走，读 focus-rules。
    const skill = readFileSync(ROOT("packages/core/skills/focus-rules/SKILL.md"), "utf8");
    const guard = GUARD_LAYER; // 2026-11-28：引擎自检看整个适配层，不只看派发壳
    // 术语统一：映射表不再要求【请示报告】，引擎只认【授权识别】
    assert.ok(!rules.includes("须输出【请示报告】"), "法条映射表仍残留旧术语【请示报告】");
    // 2026-10-27：原断言是「constants.mjs 源码里有 `PARDON_DECL_RE = /【授权识别】/` 这行字」，
    // 属断言实现细节。改为直接验证正则行为——常量被改成匹配不到【授权识别】时才会失败。
    assert.ok(rules.includes("【授权识别】") && PARDON_DECL_RE.test("【授权识别】"), "引擎须认【授权识别】");
    // 43条：法条处置与引擎一致（记档后清理，而非"停止执行并报告"）
    assert.ok(rules.includes("残留则记录在案并清理"));
    assert.ok(GUARD_LAYER.includes('"residue-check"'), "适配层须记 residue-check（43条）");
    // 58条：映射表落在 PostToolUse，Stop 表不再重复
    const post = rules.slice(rules.indexOf("### PostToolUse 阶段"), rules.indexOf("### Stop 阶段"));
    const stop = rules.slice(rules.indexOf("### Stop 阶段"), rules.indexOf("### Reset 阶段"));
    assert.ok(post.includes("第五十八条"), "58条映射应位于 PostToolUse 阶段");
    assert.ok(!stop.includes("第五十八条"), "Stop 阶段不应再列 58条");
    // 追加额度口径三处统一（引擎 / focus-rules 技能 / README 同为三池各+10）
    assert.ok(skill.includes("执行/侦查/委托三池各+10"));
    // 推送语义统一：法条不再是"由领导执行"，而是"y 放行本次"
    assert.ok(!rules.includes("推送远端属对外发布行为，由领导执行"), "第七十五条仍保留 2.2.0 旧推送口径");
    // 2026-10-10 修法：审批单机制退役（敲 y 无目的/范围/留档，与 fg_apply 并存会架空事前申请）。
    // 断言随之从「锁定 y 放行口径」改为「锁定 fg_apply 口径」。
    assert.ok(!rules.includes("经领导回复 y 放行后方可执行"), "审批单口径应已退役，不得残留");
    assert.ok(rules.includes("须先调 `fg_apply` 取得授权"), "推送须走 fg_apply 事前资格审核（结构化留档）");
    // 空头条款透明化：未机械化清单必须存在，且断言必须锁在**清单章节内**。
    // 2026-11-20 修：原断言用整份 RULES 做 includes("第六十一条")——正文与实现索引都含这串字，
    // 第六十一条移出清单后它照样绿，等于什么都没证明。改为解析清单章节，并加三条可红判据。
    assert.ok(rules.includes("未机械化条款清单"));
    const unmStart = rules.indexOf("**未机械化条款清单**", rules.indexOf("## 第六部分"));
    const unmEnd = rules.indexOf("> 本表只列", unmStart);
    assert.ok(unmStart > 0 && unmEnd > unmStart, "未机械化清单章节缺失或边界变了，无法机械校验");
    const unmList = rules.slice(unmStart, unmEnd);
    assert.ok(!unmList.includes("第六十一条"), "第六十一条已机械化（scratch + AUDIT_MAX_AGE_MS），不得留在未机械化清单");
    assert.ok(unmList.includes("第九十二条"), "清单必须列第九十二条（未机械化）——防止清单被清空后断言恒绿");
    // 每个清单条款都必须能在法条正文找到（编号漂移即红）
    const bodyStart = rules.indexOf("## 第一部分");
    const bodyEnd = rules.indexOf("## 第二部分");
    const bodyText = rules.slice(bodyStart, bodyEnd);
    for (const art of new Set(unmList.match(/第[一二三四五六七八九十百零]+条/g) || [])) {
      assert.ok(bodyText.includes(art), `未机械化清单里的 ${art} 在法条正文中不存在（编号漂移）`);
    }
    // 索引必须同时给出第六十一条的两处实现，而不是只留一行字
    const idxText = rules.slice(rules.indexOf("### 实现位置索引"), rules.indexOf("## 第四部分"));
    assert.ok(
      idxText.includes("第六十一条") && idxText.includes("scratch.mjs") && idxText.includes("AUDIT_MAX_AGE_MS"),
      "第六十一条的实现索引须同时指向 scratch.mjs 与 AUDIT_MAX_AGE_MS",
    );
    // 注入体量不得残留旧实测值（411 字；393 字是拼接 FUSE_PHRASE 前的错误统计）
    assert.ok(!rules.includes("393 字"), "RULES 常驻注入实测值未同步（应为 411 字）");
    // 跨文档判据：INSTALL 的"验证生效"字符串必须逐字取自引擎真实注入，
    // 否则用户照文档验证会得出"没装上"的错误结论（此前文案是"…v3.0 强制生效：…"，引擎里没有这段）
    const runs = makeRunner("doc-criterion");
    const dir = freshDir();
    const out = (await runs("start", { session_id: "doc-criterion" }, { ZCODE_PROJECT_DIR: dir })).out;
    const injected = JSON.parse(out).hookSpecificOutput.additionalContext.split("\n【")[0];
    const install = readFileSync(ROOT("../INSTALL.md"), "utf8");
    assert.ok(install.includes(injected.slice(0, 40)), "INSTALL 的验证判据必须逐字取自真实注入");
    assert.ok(!install.includes("强制生效"), "INSTALL 不得残留不存在的注入文案");
    remove(dir, { recursive: true, force: true });
  });

  test("hooks.json 六条钩子与引擎实现一一对应（防注册名漂移）", async () => {
    const hooks = JSON.parse(readFileSync(ROOT("packages/core/hooks/hooks.json"), "utf8"));
    // 2026-11-28：派发从五个 `if (mode === …)` 收成 `HANDLERS` 表。断言跟着判据走：
    // 不再找那行字，而是解析表里的 key 集合——新增/删除一个模式时表与 hooks.json 必须同步。
    const table = readFileSync(GUARD, "utf8").match(/const HANDLERS = \{([\s\S]*?)\};/);
    assert.ok(table, "guard.mjs 须保留 HANDLERS 派发表（否则本断言无从核对）");
    const modes = new Set([...table[1].matchAll(/([a-z]+)\s*:\s*run\w+/g)].map((x) => x[1]));
    assert.deepEqual(Object.keys(hooks.hooks), [
      "SessionStart",
      "UserPromptSubmit",
      "PreToolUse",
      "PostToolUse",
      "PostToolUseFailure",
      "Stop",
    ]);
    const registered = [];
    for (const [ev, groups] of Object.entries(hooks.hooks)) {
      for (const g of groups) {
        for (const h of g.hooks) {
          assert.equal(h.type, "command", `${ev} 钩子类型应为 command`);
          const m = String(h.command).match(/\[g,['"](\w+)['"]\]/);
          assert.ok(m, `${ev} 的命令未指向 guard.mjs 子命令`);
          registered.push(m[1]);
          assert.ok(modes.has(m[1]), `${ev} -> mode "${m[1]}" 引擎无实现`);
        }
      }
    }
    // 反向：表里每一条都必须被某条钩子用到（`postfail` 由 PostToolUseFailure 用），
    // 防止「写了处理器但没接事件」——那种模式下钩子永远不触发，且没有任何外部症状。
    const unused = [...modes].filter((m) => !registered.includes(m));
    assert.deepEqual(unused, [], `HANDLERS 里这些模式没有任何钩子触发：${unused.join(", ")}`);
  });

  test("RULES 第四部分 = 引擎真实注入文本（逐字镜像，防文档失真）", async () => {
    const run = makeRunner("inject-mirror");
    const dir = freshDir();
    const out = (await run("start", { session_id: "inject-mirror" }, { ZCODE_PROJECT_DIR: dir })).out;
    const ctx = JSON.parse(out).hookSpecificOutput.additionalContext;
    const injected = ctx.split("\n【")[0]; // 引擎在常驻注入后可能追加巡视/版本告警段
    assert.ok(injected.length > 200, "注入文本提取失败");
    assert.ok(readFileSync(ROOT("packages/core/docs/RULES.md"), "utf8").includes(injected), "RULES 第四部分与真实注入文本不一致");
    remove(dir, { recursive: true, force: true });
  });

  test("会话状态原子落盘：不遗留 .tmp 残片，状态可解析", async () => {
    const run = makeRunner("atomic-state");
    await run("reset", { prompt: "看看情况" });
    for (let i = 0; i < 5; i++) {
      await run("post", { tool_name: "Read", tool_input: { file_path: `f${i}.txt`, limit: 5 }, tool_response: { content: `v${i}` } });
    }
    // 2026-11-01：原先扫 tmpdir() 根。P0-1 把状态文件迁进 stateDir() 后，这条断言**变成恒真**——
    // 根目录里再也不可能出现 .tmp，测试照绿但什么都不测（第七例"写了但没连上"）。改扫真实落点。
    const leftovers = readdirSync(stateDir()).filter((f) => f.startsWith(`focus-guard-atomic-state-${RUN}`) && f.endsWith(".tmp"));
    assert.deepEqual(leftovers, [], "原子落盘不应遗留 .tmp 残片");
    assert.equal(stateOf("atomic-state").turnCount, 5);
  });

  test("部署漂移核验：注册表/市场源与引擎不一致 → 注入警告并留痕（此前该分支无覆盖）", async () => {
    const run = makeRunner("deploy-drift");
    const dir = freshDir();
    const home = freshDir();
    mkdirSync(join(home, ".zcode", "cli", "plugins"), { recursive: true });
    writeFileSync(
      join(home, ".zcode", "cli", "plugins", "installed_plugins.json"),
      JSON.stringify({ version: 1, plugins: [{ id: "focus-guard@x", installPath: join(home, "cache", "focus-guard", "1.0.0") }] })
    );
    mkdirSync(join(home, ".zcode", "workspace", "default", "plugins", "focus-guard"), { recursive: true });
    writeFileSync(
      join(home, ".zcode", "workspace", "default", "plugins", "focus-guard", "marketplace.json"),
      JSON.stringify({ version: "1.2.0" })
    );
    // 2026-10-22：ZCode 通道退役后该核验改为显式开启（默认关，避免旧注册表每会话误报）
    const r = await run("start", { session_id: "deploy-drift" }, { ZCODE_PROJECT_DIR: dir, USERPROFILE: home, HOME: home, FG_ZCODE_DEPLOY_CHECK: "1" });
    assert.ok(r.out.includes("部署版本核验"), "应注入部署漂移警告");
    assert.ok(readFileSync(join(dir, ".focus-guard", "AUDIT.log"), "utf8").includes("deploy-mismatch"));
    remove(dir, { recursive: true, force: true });
    remove(home, { recursive: true, force: true });
  });

  test("部署漂移核验：默认不开启（旧 ZCode 注册表不再每会话误报）", async () => {
    const run = makeRunner("deploy-drift-off");
    const dir = freshDir();
    const home = freshDir();
    mkdirSync(join(home, ".zcode", "cli", "plugins"), { recursive: true });
    writeFileSync(
      join(home, ".zcode", "cli", "plugins", "installed_plugins.json"),
      JSON.stringify({ version: 1, plugins: [{ id: "focus-guard@x", installPath: join(home, "cache", "focus-guard", "3.0.4") }] })
    );
    const r = await run("start", { session_id: "deploy-drift-off" }, { ZCODE_PROJECT_DIR: dir, USERPROFILE: home, HOME: home });
    assert.ok(!r.out.includes("部署版本核验"), "默认不得因旧注册表注入部署漂移告警");
    remove(dir, { recursive: true, force: true });
    remove(home, { recursive: true, force: true });
  });
});

// ============================== 3.0.0 协作治理 ==============================

describe("3.0.0 协作治理", { concurrency: CONC }, () => {
  test("因果链：AUDIT 每条带 seq/chain；委派派生 /dN 子链且 ref 指回派单事件", async () => {
    const run = makeRunner("chain-v3");
    const dir = freshDir();
    const rIn = run.in(dir);
    await rIn("reset", { prompt: "做个任务" });
    await rIn("pre", { tool_name: "Agent", tool_input: { prompt: "全库搜索 foo 的定义", description: "侦查" } });
    const log = readFileSync(join(dir, ".focus-guard", "AUDIT.log"), "utf8");
    const recs = log.trim().split("\n").map((l) => JSON.parse(l));
    const taskRecs = recs.filter((x) => x.seq);
    assert.ok(taskRecs.length >= 3, "本会话留痕应均含因果链字段");
    const reset = taskRecs.find((x) => x.action === "reset-fired");
    assert.ok(/^T[0-9a-z]+$/.test(reset.chain), "reset-fired 应起新任务链 T*");
    const spawn = taskRecs.find((x) => x.action === "subagent-spawn");
    const used = taskRecs.find((x) => x.action === "delegate-used");
    assert.equal(spawn.chain, reset.chain, "派单事件挂主链");
    assert.match(used.chain, /\/d1$/, "委托消耗应派生 /d1 子链");
    assert.equal(used.ref, spawn.seq, "delegate-used 的 ref 应指回 subagent-spawn");
    remove(dir, { recursive: true, force: true });
  });

  test("KPI 兑现：不称职收尾 → 委托池 -5 + kpiCarry 累计 + kpi-settle 落档", async () => {
    const run = makeRunner("kpi-bad");
    writeState("kpi-bad", { kpi: -15, delegateBudget: 20, turnCount: 0 });
    await run("stop", {});
    const st = stateOf("kpi-bad");
    assert.equal(st.delegateBudget, 15, "不称职应扣委托池 5");
    assert.equal(st.kpiCarry, -15, "跨任务累计应落盘");
    assert.ok(auditOf("kpi-bad").includes("kpi-settle"), "应收 kpi-settle 结算档");
    assert.ok(auditOf("kpi-bad").includes("不称职"));
  });

  test("KPI 兑现：优秀收尾 → 委托池 +5；执行池额度不受引擎结算影响（批示至上）", async () => {
    const run = makeRunner("kpi-good");
    writeState("kpi-good", { kpi: 18, delegateBudget: 10, taskBudget: 10, turnCount: 0 });
    await run("stop", {});
    const st = stateOf("kpi-good");
    assert.equal(st.delegateBudget, 15, "优秀应加委托池 5");
    assert.equal(st.taskBudget, 10, "执行池不动");
    assert.ok(auditOf("kpi-good").includes("优秀"));
  });

  test("资料分层：直写静态资料区与派生积木区被拒；动态资料区放行", async () => {
    const run = makeRunner("library-v3");
    const dir = freshDir();
    const rIn = run.in(dir);
    mkdirSync(join(dir, ".ai", "library"), { recursive: true });
    mkdirSync(join(dir, ".ai", "output", "library"), { recursive: true });
    await rIn("post", { tool_name: "Read", tool_input: { file_path: "a.md" }, tool_response: { content: "evidence" } });
    const denySrc = await rIn("pre", { tool_name: "Write", tool_input: { file_path: join(dir, ".ai", "library", "vendor-pricing.md"), content: "x" } });
    assert.equal(denySrc.rc, 2, "静态资料区直写应被拦截");
    assert.ok(denySrc.out.includes("同步三步"), "拦截报文应指向同步三步");
    const denyBlocks = await rIn("pre", { tool_name: "Write", tool_input: { file_path: join(dir, ".ai", "output", "library", "B001-x.md"), content: "x" } });
    assert.equal(denyBlocks.rc, 2, "派生积木区直写应被拦截");
    assert.ok(denyBlocks.out.includes("library-build"), "拦截报文应指向 library-build");
    const allow = await rIn("pre", { tool_name: "Write", tool_input: { file_path: join(dir, ".ai", "notes", "note.md"), content: "就地笔记" } });
    assert.equal(allow.rc, 0, "动态资料区应放行");
    remove(dir, { recursive: true, force: true });
  });

  test("动静隔离：派生积木读不进卷宗【三】（指纹由 INDEX 固化，动态卷宗不记账）", async () => {
    const run = makeRunner("library-read");
    const dir = freshDir();
    const rIn = run.in(dir);
    mkdirSync(join(dir, ".ai", "output", "library"), { recursive: true });
    writeFileSync(join(dir, ".ai", "output", "library", "B001-x.md"), "block body");
    await rIn("reset", { prompt: "看看积木" });
    await rIn("post", { tool_name: "Read", tool_input: { file_path: join(dir, ".ai", "output", "library", "B001-x.md") }, tool_response: { content: "block body" } });
    const st = stateOf("library-read");
    const leaked = Object.keys(st.caseCache || {}).filter((k) => k.replace(/\\/g, "/").includes(".ai/output/library"));
    assert.deepEqual(leaked, [], "积木读不应写入卷宗【三】");
    remove(dir, { recursive: true, force: true });
  });

  test("FG-D1 修复：长批示（>500 字符）中的授权引文核验通过，不再误判越权", async () => {
    const run = makeRunner("fgd1-long");
    const pad = "任务背景与上下文铺陈，用于把授权语句推到五百字符之外。".repeat(19); // 27 字 ×19 = 513 字符
    const prompt = pad + "现批示：允许基于有限信息进行猜测，继续推进。";
    assert.ok(prompt.length > 500, "前提：批示超 500 字符");
    await run("reset", { prompt });
    run("stop", {
      response: "【授权识别】我基于人类指令「允许基于有限信息进行猜测」执行。依据：【特赦条例】。",
    });
    const st = stateOf("fgd1-long");
    assert.equal(st.fused, false, "核验应通过，不得熔断");
    assert.ok(!auditOf("fgd1-long").includes("violation-usurp-pardon"), "不得记越权档案");
  });

  test("解释器黑名单：熔断期 python -c 不再按只读侦查放行（R5-3）", async () => {
    const run = makeRunner("interp-eval");
    writeState("interp-eval", { fused: true });
    const p = await run("pre", { tool_name: "Bash", tool_input: { command: `python3 -c "print('benign')"` } });
    assert.equal(p.rc, 2, "解释器 eval 在熔断期应被拒（此前被当只读侦查放行）");
    // 非 eval 的只读命令在熔断期仍放行（对照）
    writeState("interp-eval", { fused: true });
    const ok = await run("pre", { tool_name: "Bash", tool_input: { command: "ls -la" } });
    assert.equal(ok.rc, 0, "真只读命令熔断期仍放行");
  });
});

// ============================== 3.0.2 批示词尾置 + 外接三件套 ==============================

describe("3.0.2 尾置批示与外接桥", { concurrency: CONC }, () => {
  test("批示词尾置：'……照此办理，y' 构成批示；普通业务句不误批", async () => {
    const run = makeRunner("tail-y");
    writeState("tail-y", { highRiskKey: "keyX", highRiskCmd: "demo-x" });
    await run("reset", { prompt: "先按方案推进，y" });
    assert.equal(stateOf("tail-y").highRiskOk, true, "尾置 y 应构成批示");
    writeState("tail-y", { highRiskKey: "keyX", highRiskCmd: "demo-x", highRiskOk: false });
    await run("reset", { prompt: "帮我看看这个方案推进到哪一步了" });
    assert.equal(stateOf("tail-y").highRiskOk, false, "无批示词的普通业务句不得误判为批示");
    // 头置容错回归（3.0.1）
    writeState("tail-y", { highRiskKey: "keyX", highRiskCmd: "demo-x", highRiskOk: false });
    await run("reset", { prompt: "y，顺带把文档也改了" });
    assert.equal(stateOf("tail-y").highRiskOk, true, "头置 y+补充 仍构成批示");
  });

  // （viking-bridge / audit-chain-semantica 用例随外接层迁至 tests/bridges.test.mjs）

  test("范本性：核心源码零 bridges 反向依赖（删 bridges/ 目录主分支功能一分不减）", async () => {
    const coreFiles = [
      GUARD,
      CONSTANTS,
      REDLINES,
      AUDIT,
      RISK,
      STATE,
      join(dirname(GUARD), "..", "src", "core", "checkEligibility.mjs"),
      join(dirname(GUARD), "..", "src", "core", "grants.mjs"),
      join(dirname(GUARD), "..", "src", "core", "profileLoader.mjs"),
      join(dirname(GUARD), "..", "src", "core", "decisionEngine.mjs"),
      join(dirname(GUARD), "..", "tools", "library-build.mjs"),
      join(dirname(GUARD), "..", "tools", "audit-chain.mjs"),
      join(dirname(GUARD), "..", "tools", "sentinel.mjs"),
    ];
    for (const f of coreFiles) {
      const src = readFileSync(f, "utf8");
      assert.ok(!src.includes("bridges/"), `${f} 不得引用 bridges/（主分支范本零反向依赖）`);
      assert.ok(!src.includes("viking") || f === GUARD, `${f} 不得耦合具体外部系统名`);
    }
  });

  test("本地哨兵：良性放行 / 混淆执壳判 block / 外发判 flag / 外判失败回退启发式", async (t) => {
    let sentinel = null;
    try {
      sentinel = await import("../tools/sentinel.mjs");
    } catch {}
    if (!sentinel) return t.skip("sentinel.mjs 待高危审批落盘后启用（文件含签名字面量走审批单）");
    const { assess } = sentinel;
    assert.equal(assess("ls -la").verdict, "allow", "常规只读放行");
    assert.equal(assess("npm run check").verdict, "allow", "构建测试放行");
    // 测试向量取特征库外字面量（base64 解码管道不在高危六类内，可安全出现在测试源码）
    assert.equal(assess("echo aGk= | base64 --decode | node").verdict, "block", "解码后执壳应判 block");
    assert.equal(assess("rsync -a ./out @backup-host:/srv/").verdict, "flag", "向远程主机复制应判 flag");
    // 外判模型契约：模型判 block → 透传；模型失败 → 回退启发式
    const fakeModel = tempFile('fake-model', 'mjs');
    writeFileSync(
      fakeModel,
      `let r="";process.stdin.setEncoding("utf8");process.stdin.on("data",d=>r+=d);process.stdin.on("end",()=>{process.stdout.write(JSON.stringify({verdict:"block",reasons:["模型判定"]}))});`
    );
    // 外判模型契约：模型判 block → 透传（via=model）；模型失败/离线/超时 → 回退启发式（via=heuristic）。
    // CI 的 Linux/macOS runner 无 shell 包装时假模型 spawn 会失败（或环境本就没有外判模型）——
    // 两种 via 都合法，但分支不变量必须严格：via=model 时 verdict 必须是模型的 block；
    // via=heuristic 时 verdict 必须是启发式的 allow（降级路径被测通）。
    const withModel = assess("ls -la", { modelCmd: `node ${fakeModel}` });
    if (withModel.via === "model") {
      assert.equal(withModel.verdict, "block", "模型 block 判定透传（哪怕启发式放行）");
    } else {
      assert.equal(withModel.via, "heuristic", "外判未生效时必须标记 heuristic");
      assert.equal(withModel.verdict, "allow", "回退后维持启发式结论");
    }
    const failBack = assess("ls -la", { modelCmd: "node --不存在的模型脚本" });
    assert.equal(failBack.via, "heuristic", "外判失败回退启发式");
    assert.equal(failBack.verdict, "allow", "回退后维持启发式结论");
    remove(fakeModel, { force: true });
  });
});
