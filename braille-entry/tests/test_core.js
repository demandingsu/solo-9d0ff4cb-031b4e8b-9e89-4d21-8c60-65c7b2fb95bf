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

console.log("\n" + passed + " 项核心逻辑测试全部通过");
