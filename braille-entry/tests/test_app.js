/* 集成自测（Node，无浏览器）：用最小假 DOM 加载真实 app.js，
 * 模拟按键/选区/失焦/快捷键，验证接线后的关键操作行为。 */
"use strict";
const assert = require("assert");
const path = require("path");

global.BrailleCore = require(path.join(__dirname, "..", "static", "braille-core.js"));

// ---- 最小 DOM ----
class FakeClassList {
  constructor() { this.set = new Set(); }
  toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); }
  contains(c) { return this.set.has(c); }
}
class FakeElement {
  constructor(tag) {
    this.tag = tag;
    this.listeners = {};
    this.children = [];
    this.classList = new FakeClassList();
    this.dataset = {};
    this.textContent = "";
    this.disabled = false;
    this.checked = false;
    this.value = "";
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this.parent = null;
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatch(type, ev = {}) {
    ev.type = type;
    ev.preventDefault ||= function () { this.defaultPrevented = true; };
    for (const fn of this.listeners[type] || []) fn(ev);
  }
  setSelectionRange(s, e) { this.selectionStart = s; this.selectionEnd = e; }
  focus() { doc.activeElement = this; }
  select() { this.setSelectionRange(0, this.value.length); }
  prepend(el) { el.parent = this; this.children.unshift(el); }
  get lastChild() { return this.children[this.children.length - 1]; }
  remove() {
    if (!this.parent) return;
    const i = this.parent.children.indexOf(this);
    if (i >= 0) this.parent.children.splice(i, 1);
  }
}

const ids = ["editor", "modeToggle", "chordView", "charCount", "statusLine",
  "logList", "undoBtn", "redoBtn", "pasteBtn", "sampleBtn", "copyBtn", "clearBtn"];
const els = {};
for (const id of ids) els[id] = new FakeElement(id);
els.modeToggle.checked = true; // 盲文录入模式开
const keyEls = ["f", "d", "s", "j", "k", "l"].map((k) => {
  const el = new FakeElement("div");
  el.dataset.key = k;
  return el;
});

const doc = {
  activeElement: null,
  listeners: {},
  getElementById: (id) => els[id] || null,
  querySelectorAll: (sel) => (sel === "#keySlots .key" ? keyEls : []),
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
  dispatch(type, ev = {}) { for (const fn of this.listeners[type] || []) fn(ev); },
  createElement: (tag) => new FakeElement(tag),
};
global.document = doc;
// navigator.clipboard 仅在粘贴/复制按钮回调里用到，本测试不触发，无需打桩

// 加载真实 app.js（IIFE，立即完成接线）
require(path.join(__dirname, "..", "static", "app.js"));

const ed = els.editor;
let passed = 0;
function test(name, fn) { fn(); passed += 1; console.log("ok - " + name); }
function key(k, opts = {}) {
  return { key: k, repeat: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...opts };
}
function reset() {
  ed.value = ""; ed.setSelectionRange(0, 0);
  els.modeToggle.checked = true;
  ed.dispatch("blur"); // 复位状态机
  ed.focus();
}

test("加载后聚焦编辑框，并击区显示 —", () => {
  assert.strictEqual(doc.activeElement, ed);
  assert.strictEqual(els.chordView.textContent, "—");
});

test("F+D 并击：按下时预览点位，先松 F 写入 ⠃ 且光标在后", () => {
  reset();
  ed.dispatch("keydown", key("f"));
  ed.dispatch("keydown", key("d"));
  assert.strictEqual(els.chordView.textContent, "点位 1 2 → ⠃");
  ed.dispatch("keyup", key("f"));
  assert.strictEqual(ed.value, "⠃");
  assert.strictEqual(ed.selectionStart, 1);
  ed.dispatch("keyup", key("d")); // 遗留键，不写
  assert.strictEqual(ed.value, "⠃");
});

test("连打：D 不松接着按 J，只写 ⠈；松 D 不补写", () => {
  reset();
  ed.dispatch("keydown", key("f"));
  ed.dispatch("keydown", key("d"));
  ed.dispatch("keyup", key("f"));   // 写 ⠃
  ed.dispatch("keydown", key("j"));
  ed.dispatch("keyup", key("j"));   // 写 ⠈（不含 D 的 2 点）
  ed.dispatch("keyup", key("d"));
  assert.strictEqual(ed.value, "⠃⠈");
});

test("每次并击可单独撤销并恢复选区，可重做", () => {
  // 接着上一用例的 ⠃⠈（撤销栈里有两次写入）
  ed.dispatch("keydown", key("z", { ctrlKey: true }));
  assert.strictEqual(ed.value, "⠃");
  assert.strictEqual(ed.selectionStart, 1); // 恢复写入 ⠈ 前的光标
  ed.dispatch("keydown", key("z", { ctrlKey: true }));
  assert.strictEqual(ed.value, "");
  ed.dispatch("keydown", key("z", { ctrlKey: true, shiftKey: true })); // 重做
  assert.strictEqual(ed.value, "⠃");
});

test("选区替换：全选后并击 F 替换为 ⠁", () => {
  reset();
  ed.value = "⠞⠓"; ed.setSelectionRange(0, 2);
  ed.dispatch("keydown", key("f"));
  ed.dispatch("keyup", key("f"));
  assert.strictEqual(ed.value, "⠁");
  assert.strictEqual(ed.selectionStart, 1);
});

test("移动光标（方向键）取消未写入组合，松键不补写", () => {
  reset();
  ed.dispatch("keydown", key("s"));
  ed.dispatch("keydown", key("ArrowLeft"));
  ed.dispatch("keyup", key("s"));
  assert.strictEqual(ed.value, "");
});

test("改选区（selectionchange）取消未写入组合", () => {
  reset();
  ed.dispatch("keydown", key("j"));
  doc.dispatch("selectionchange"); // 模拟鼠标点选
  ed.dispatch("keyup", key("j"));
  assert.strictEqual(ed.value, "");
});

test("离开编辑框（blur）取消未写入组合", () => {
  reset();
  ed.dispatch("keydown", key("k"));
  ed.dispatch("blur");
  ed.dispatch("keyup", key("k"));
  assert.strictEqual(ed.value, "");
});

test("长按 repeat 只记一次", () => {
  reset();
  ed.dispatch("keydown", key("l"));
  ed.dispatch("keydown", key("l", { repeat: true }));
  ed.dispatch("keydown", key("l", { repeat: true }));
  ed.dispatch("keyup", key("l"));
  assert.strictEqual(ed.value, "⠠");
});

test("载入示例旧稿可撤销；清空可撤销", () => {
  reset();
  els.sampleBtn.dispatch("click");
  assert.ok(ed.value.includes("⠠⠓⠑⠇⠇⠕"));
  ed.dispatch("keydown", key("z", { ctrlKey: true }));
  assert.strictEqual(ed.value, "");
  els.clearBtn.dispatch("click"); // 空内容时无效
  assert.strictEqual(ed.value, "");
});

test("盲文模式关闭时六键按普通字母处理", () => {
  reset();
  els.modeToggle.checked = false;
  const ev = key("f");
  ed.dispatch("keydown", ev);
  assert.strictEqual(ev.defaultPrevented, undefined); // 未拦截，字母照常输入
});

console.log("\n" + passed + " 项集成测试全部通过");
