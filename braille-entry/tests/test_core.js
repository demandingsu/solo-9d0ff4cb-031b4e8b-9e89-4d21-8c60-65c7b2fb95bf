/* 核心状态机自测（Node）：覆盖任务书的关键操作序列。 */
"use strict";
const assert = require("assert");
const path = require("path");
const core = require(path.join(__dirname, "..", "static", "braille-core.js"));

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log("ok - " + name);
}

/** 收集写入结果的机器 */
function rig() {
  const out = [];
  const m = new core.ChordMachine((dots, ch) => out.push({ dots, ch }));
  return { m, out };
}

// ---- 点位 -> Unicode ----
test("dotsToChar: 空/单点/多点/全点", () => {
  assert.strictEqual(core.dotsToChar([]), "⠀");        // U+2800
  assert.strictEqual(core.dotsToChar([1]), "⠁");      // U+2801
  assert.strictEqual(core.dotsToChar([1, 2, 3]), "⠇"); // U+2807
  assert.strictEqual(core.dotsToChar([1, 2, 3, 4, 5, 6]), "⠿"); // U+283F
});

// ---- 基本并击：组内任意键先松开即写入整组 ----
test("F+D 同按，先松 F -> 写入 ⠃(1,2)", () => {
  const { m, out } = rig();
  m.keydown("f", false);
  m.keydown("d", false);
  assert.deepStrictEqual(m.pendingDots(), [1, 2]);
  m.keyup("f");
  assert.deepStrictEqual(out, [{ dots: [1, 2], ch: "⠃" }]);
});

// ---- 连打：上一组未松的键不计入下一组，松开也不写入 ----
test("写入后仍按住的键不计入下一组、松开不触发", () => {
  const { m, out } = rig();
  m.keydown("f", false);
  m.keydown("d", false);
  m.keyup("f");                       // 写 ⠃，d 仍按住 -> carried
  m.keydown("j", false);
  m.keydown("k", false);
  m.keyup("j");                       // 只写 (4,5)，d 不算进来
  assert.deepStrictEqual(out[1], { dots: [4, 5], ch: "⠘" });
  m.keyup("d");
  m.keyup("k");                       // 都是遗留键，不再写
  assert.strictEqual(out.length, 2);
});

// ---- 三键组 + 跨组连打 ----
test("F+D+S 松 S 写 ⠇；接着 J 写 ⠈；F/D 松开不写", () => {
  const { m, out } = rig();
  m.keydown("f", false);
  m.keydown("d", false);
  m.keydown("s", false);
  m.keyup("s");                       // 写 (1,2,3)
  m.keydown("j", false);
  m.keyup("j");                       // 只写 (4)
  m.keyup("f");
  m.keyup("d");
  assert.deepStrictEqual(out, [
    { dots: [1, 2, 3], ch: "⠇" },
    { dots: [4], ch: "⠈" },
  ]);
});

// ---- 长按只记一次 ----
test("长按（repeat）只记一次", () => {
  const { m, out } = rig();
  m.keydown("f", false);
  m.keydown("f", true);
  m.keydown("f", true);
  m.keyup("f");
  assert.deepStrictEqual(out, [{ dots: [1], ch: "⠁" }]);
});

// ---- 松开后重按 = 新输入 ----
test("遗留键松开再按会重新计数", () => {
  const { m, out } = rig();
  m.keydown("f", false);
  m.keydown("d", false);
  m.keyup("f");      // 写 (1,2)，d carried
  m.keyup("d");      // 不写
  m.keydown("d", false);
  m.keyup("d");      // 写 (2)
  assert.deepStrictEqual(out, [
    { dots: [1, 2], ch: "⠃" },
    { dots: [2], ch: "⠂" },
  ]);
});

// ---- 取消：未写入时 cancel，之后松键不补写 ----
test("组合未写入时取消，松键不补写；新一组不受影响", () => {
  const { m, out } = rig();
  m.keydown("s", false);
  m.keydown("f", false);
  assert.strictEqual(m.cancel(), true);
  m.keyup("f");
  m.keyup("s");
  assert.strictEqual(out.length, 0);  // 没有补写
  m.keydown("l", false);
  m.keyup("l");
  assert.deepStrictEqual(out, [{ dots: [6], ch: "⠠" }]);
});

// ---- reset（失焦）同样丢弃组合 ----
test("reset 丢弃组合与按键跟踪", () => {
  const { m, out } = rig();
  m.keydown("f", false);
  m.reset();
  m.keyup("f");                       // 游离松开，忽略
  assert.strictEqual(out.length, 0);
  assert.deepStrictEqual(m.pendingDots(), []);
});

// ---- 游离事件不炸 ----
test("空机松键/非盲文键安全忽略", () => {
  const { m, out } = rig();
  m.keyup("f");
  assert.strictEqual(m.keydown("x", false), false);
  assert.strictEqual(out.length, 0);
});

// ---- 插入：光标处插入 / 替换选区 ----
test("insertAt: 光标插入与选区替换", () => {
  const s1 = core.insertAt({ value: "⠁⠃", selStart: 2, selEnd: 2 }, "⠉");
  assert.deepStrictEqual(s1, { value: "⠁⠃⠉", selStart: 3, selEnd: 3 });
  const s2 = core.insertAt({ value: "ab⠁cd", selStart: 2, selEnd: 3 }, "⠿");
  assert.deepStrictEqual(s2, { value: "ab⠿cd", selStart: 3, selEnd: 3 });
});

// ---- 撤销/重做：每次并击单独撤销，恢复原文和选区 ----
test("UndoStack: 逐步撤销恢复文本与选区，可重做", () => {
  const u = new core.UndoStack();
  let st = { value: "⠁⠃", selStart: 2, selEnd: 2 };
  u.push(st);                                   // 写 ⠉ 前
  st = core.insertAt(st, "⠉");
  u.push(st);                                   // 写 ⠙ 前
  st = core.insertAt(st, "⠙");
  assert.strictEqual(st.value, "⠁⠃⠉⠙");

  const r1 = u.undo(st);                        // 撤掉 ⠙
  assert.deepStrictEqual(r1, { value: "⠁⠃⠉", selStart: 3, selEnd: 3 });
  const r0 = u.undo(r1);                        // 撤掉 ⠉
  assert.deepStrictEqual(r0, { value: "⠁⠃", selStart: 2, selEnd: 2 });
  assert.strictEqual(u.canUndo(), false);

  const f1 = u.redo(r0);                        // 重做 ⠉
  assert.deepStrictEqual(f1, { value: "⠁⠃⠉", selStart: 3, selEnd: 3 });
  assert.strictEqual(u.canRedo(), true);
});

test("UndoStack: 新修改清空重做栈", () => {
  const u = new core.UndoStack();
  const a = { value: "", selStart: 0, selEnd: 0 };
  u.push(a);
  const b = core.insertAt(a, "⠁");
  const back = u.undo(b);
  assert.strictEqual(u.canRedo(), true);
  u.push(back);                                 // 新的修改
  assert.strictEqual(u.canRedo(), false);
});

test("UndoStack: 校读快照 proof 随栈保留，撤销/重做都不丢", () => {
  const u = new core.UndoStack();
  const proof = [{ id: 1, confirmed: false }];
  u.push({ value: "A", selStart: 1, selEnd: 1, proof });
  const back = u.undo({ value: "A2", selStart: 2, selEnd: 2, proof: [{ id: 2, confirmed: false }] });
  assert.deepStrictEqual(back.proof, proof);    // 撤销取回改稿前的校读状态
  const fwd = u.redo(back);
  assert.deepStrictEqual(fwd.proof, [{ id: 2, confirmed: false }]); // 重做取回改稿后状态
});

// ---- LineTracker：逐行校读 ----
function texts(t) { return t.lines.map((l) => l.text); }
function flags(t) { return t.lines.map((l) => l.confirmed); }

test("LineTracker: 初始按行拆分，非空行待校、空行不计待校", () => {
  const t = new core.LineTracker();
  t.sync("A\nB\n");
  assert.deepStrictEqual(texts(t), ["A", "B", ""]);
  assert.deepStrictEqual(flags(t), [false, false, false]);
  const st = t.stats();
  assert.deepStrictEqual([st.total, st.confirmed, st.pending, st.done], [2, 0, 2, false]);
});

test("LineTracker: 逐行确认，空行确认被忽略；全部非空行确认后 done", () => {
  const t = new core.LineTracker();
  t.sync("A\nB\n");
  assert.strictEqual(t.confirm(0), true);
  assert.strictEqual(t.confirm(2), false);      // 空行
  assert.deepStrictEqual(flags(t), [true, false, false]);
  assert.strictEqual(t.confirm(1), true);
  const st = t.stats();
  assert.deepStrictEqual([st.total, st.confirmed, st.pending, st.done], [2, 2, 0, true]);
});

test("LineTracker: 插入整行时原样移位的行保留确认状态", () => {
  const t = new core.LineTracker();
  t.sync("A\nB\nC");
  t.confirm(0);
  t.confirm(2);                                // A、C 已确认
  t.sync("A\nX\nB\nC");                        // 在 A、B 之间插入整行 X
  assert.deepStrictEqual(texts(t), ["A", "X", "B", "C"]);
  assert.deepStrictEqual(flags(t), [true, false, false, true]);
});

test("LineTracker: 删除整行时其余行身份与状态保留", () => {
  const t = new core.LineTracker();
  t.sync("A\nB\nC");
  t.confirm(1);                                // 只确认 B
  t.sync("A\nC");                              // 删掉 B
  assert.deepStrictEqual(texts(t), ["A", "C"]);
  assert.deepStrictEqual(flags(t), [false, false]);
});

test("LineTracker: 内容相同的行身份独立，须分别确认", () => {
  const t = new core.LineTracker();
  t.sync("SAME\nSAME");
  t.confirm(0);
  assert.deepStrictEqual(flags(t), [true, false]);
  t.sync("SAME\nMID\nSAME");                   // 中间插入一行，两行 SAME 都还在
  assert.deepStrictEqual(flags(t), [true, false, false]);
});

test("LineTracker: 改字后受影响行回到待校，手工改回原文也一样", () => {
  const t = new core.LineTracker();
  t.sync("A\nB");
  t.confirm(0);
  t.confirm(1);
  t.sync("A2\nB");                             // 第一行改字
  assert.deepStrictEqual(flags(t), [false, true]);
  t.sync("A\nB");                              // 手工改回原文：身份仍是新行，仍待校
  assert.deepStrictEqual(flags(t), [false, true]);
});

test("LineTracker: 拆行后两行都待校，未受影响行保留状态", () => {
  const t = new core.LineTracker();
  t.sync("AB\nC");
  t.confirm(0);
  t.confirm(1);
  t.sync("A\nB\nC");                           // 第一行拆成两行
  assert.deepStrictEqual(texts(t), ["A", "B", "C"]);
  assert.deepStrictEqual(flags(t), [false, false, true]);
});

test("LineTracker: 合并行后新行待校，其他行保留状态", () => {
  const t = new core.LineTracker();
  t.sync("A\nB\nC");
  t.confirm(0);
  t.confirm(1);
  t.confirm(2);
  t.sync("AB\nC");                             // 前两行合并
  assert.deepStrictEqual(flags(t), [false, true]);
});

test("LineTracker: 撤销恢复改稿前文本——被改动行回到旧状态，其他行新确认照旧", () => {
  const t = new core.LineTracker();
  t.sync("A\nB\nC");
  t.confirm(0);                                // A 已确认
  const before = t.snapshot();                 // 改稿前快照（A 已确认，B/C 待校）
  t.sync("A2\nB\nC");                          // 改 A -> A2，第一行回到待校
  t.confirm(2);                                // 改稿后另确认 C（其他行的后来确认）
  t.restore("A\nB\nC", before);                // 撤销：恢复改稿前文本
  assert.deepStrictEqual(texts(t), ["A", "B", "C"]);
  assert.deepStrictEqual(flags(t), [true, false, true]); // A 回旧状态，C 的新确认保留
});

test("LineTracker: 改字前未确认，撤销时不被后来状态带成已确认", () => {
  // 与上例对照：A 改稿前本来就是待校，撤销后必须仍是待校
  const t = new core.LineTracker();
  t.sync("A\nB");
  const before = t.snapshot();                 // 两行都待校
  t.sync("A2\nB");
  t.confirm(0);                                // 改稿后把 A2 确认了
  t.restore("A\nB", before);                   // 撤销回 A
  assert.deepStrictEqual(flags(t), [false, false]);
});

test("LineTracker: 重做同样按版本恢复，撤销后新确认不被快照覆盖", () => {
  const t = new core.LineTracker();
  t.sync("A\nB");
  const snapV1 = t.snapshot();                 // 两行动校
  t.sync("A2\nB");
  const snapV2 = t.snapshot();
  t.confirm(1);                                // 确认 B（身份未变）
  t.restore("A\nB", snapV1);                   // 撤销回 V1
  assert.deepStrictEqual(flags(t), [false, true]);
  t.restore("A2\nB", snapV2);                  // 重做到 V2：B 的确认照旧，A2 待校
  assert.deepStrictEqual(flags(t), [false, true]);
});

test("LineTracker: 插入/删除整行后撤销，行身份与状态按版本还原", () => {
  const t = new core.LineTracker();
  t.sync("A\nC");
  t.confirm(1);                                // 确认 C
  const before = t.snapshot();
  t.sync("A\nB\nC");                           // 插入 B
  t.confirm(1);                                // 确认 B
  t.restore("A\nC", before);                   // 撤销插入
  assert.deepStrictEqual(texts(t), ["A", "C"]);
  assert.deepStrictEqual(flags(t), [false, true]);
});

console.log("\n" + passed + " 项核心逻辑测试全部通过");
