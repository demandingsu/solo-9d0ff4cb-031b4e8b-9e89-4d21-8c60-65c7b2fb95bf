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
  _setFromString(str) {
    this.set = new Set(str.split(/\s+/).filter(Boolean));
  }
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
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this._className = "";
  }
  get className() { return this._className; }
  set className(v) {
    this._className = v;
    this.classList._setFromString(v);
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatch(type, ev = {}) {
    ev = ev || {};
    ev.type = type;
    if (!ev.preventDefault) ev.preventDefault = function () { this.defaultPrevented = true; };
    let el = this;
    if (!ev.target) ev.target = this;
    while (el) { // 模拟冒泡，供事件委托使用
      for (const fn of el.listeners[type] || []) fn(ev);
      el = el.parent;
    }
  }
  setSelectionRange(s, e) { this.selectionStart = s; this.selectionEnd = e; }
  focus() { doc.activeElement = this; }
  click() { this.dispatch("click"); }
  select() { this.setSelectionRange(0, this.value.length); }
  prepend(el) { el.parent = this; this.children.unshift(el); }
  append(...els) {
    for (const el of els) { el.parent = this; this.children.push(el); }
  }
  appendChild(el) { this.append(el); return el; }
  remove() {
    if (!this.parent) return;
    const i = this.parent.children.indexOf(this);
    if (i >= 0) this.parent.children.splice(i, 1);
    this.parent = null;
  }
  contains(el) { return el === this || this.children.includes(el); }
  closest(sel) {
    // 测试里只用到 "li[data-index]"
    let el = this;
    while (el) {
      if (el.tag === "li" && el.dataset && el.dataset.index !== undefined) return el;
      el = el.parent;
    }
    return null;
  }
  get firstChild() { return this.children[0] || null; }
  get lastChild() { return this.children[this.children.length - 1]; }
}

const ids = ["editor", "modeToggle", "chordView", "charCount", "statusLine",
  "logList", "undoBtn", "redoBtn", "pasteBtn", "sampleBtn", "copyBtn", "clearBtn",
  "proofList", "proofSummary", "downloadBtn", "highlightLayer"];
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
  body: new FakeElement("body"),
};
global.document = doc;
// 下载按钮会用到 Blob/URL：打桩记录调用，不真的落盘
const createdUrls = [];
global.Blob = class FakeBlob {
  constructor(parts, options) { this.parts = parts; this.options = options; }
};
global.URL = {
  createObjectURL: (blob) => { const u = "blob:fake/" + createdUrls.length; createdUrls.push({ u, blob }); return u; },
  revokeObjectURL: () => {},
};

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
  ed.dispatch("input"); // 校读模型同步到空稿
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

// ---- 逐行校读（接线后）----
function proofRows() {
  return els.proofList.children;
}
function rowFlag(li) {
  return li.children[2].textContent; // 第三个子元素是状态标签
}
function confirmRow(li) {
  // 行内最后一个子元素是「确认本行」按钮
  li.children[li.children.length - 1].dispatch("click");
}
/** 模拟一次原生编辑：beforeinput（入栈）→ 改值 → input（重对齐行） */
function nativeEdit(newValue) {
  ed.dispatch("beforeinput", { inputType: "insertText", isComposing: false });
  ed.value = newValue;
  ed.dispatch("input");
}

test("载入示例后渲染两行待校，下载禁用，空稿时也禁用", () => {
  reset();
  assert.strictEqual(els.downloadBtn.disabled, true);
  els.sampleBtn.dispatch("click");
  const rows = proofRows();
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rowFlag(rows[0]), "待校");
  assert.strictEqual(rowFlag(rows[1]), "待校");
  assert.ok(els.proofSummary.textContent.includes("待校 2 行"));
  assert.strictEqual(els.downloadBtn.disabled, true);
  // 高亮层逐行渲染，两行都是 pending
  assert.strictEqual(els.highlightLayer.children.length, 2);
  assert.ok(els.highlightLayer.children[0].classList.contains("pending"));
});

test("逐行确认后状态变已确认；全部非空行确认后下载可用，点击触发下载", () => {
  const rows = proofRows();
  confirmRow(rows[0]);
  assert.strictEqual(rowFlag(rows[0]), "已确认");
  assert.strictEqual(els.downloadBtn.disabled, true);  // 还有第二行
  confirmRow(proofRows()[1]);
  assert.strictEqual(els.downloadBtn.disabled, false);
  assert.ok(els.proofSummary.textContent.includes("已确认 2 / 2 行"));
  const before = createdUrls.length;
  els.downloadBtn.dispatch("click");
  assert.strictEqual(createdUrls.length, before + 1);
  assert.strictEqual(createdUrls[before].blob.parts[0].includes("⠠⠓⠑⠇⠇⠕"), true);
});

test("插入整行：原样移位的行保留确认状态，新行待校（内容相同行也分别确认）", () => {
  reset();
  nativeEdit("A\nA");
  confirmRow(proofRows()[0]);                    // 只确认第一行 A
  nativeEdit("A\nMID\nA");                       // 中间插入整行
  const rows = proofRows();
  assert.deepStrictEqual(rows.map(rowFlag), ["已确认", "待校", "待校"]);
});

test("改字后受影响行回到待校；手工改回原文也一样", () => {
  reset();
  nativeEdit("A\nB");
  confirmRow(proofRows()[0]);
  confirmRow(proofRows()[1]);
  nativeEdit("A2\nB");                            // 第一行改字
  assert.deepStrictEqual(proofRows().map(rowFlag), ["待校", "已确认"]);
  nativeEdit("A\nB");                             // 手工改回原文：仍是新行，仍待校
  assert.deepStrictEqual(proofRows().map(rowFlag), ["待校", "已确认"]);
});

test("拆行/合并：受影响行回到待校，其他行状态不动", () => {
  reset();
  nativeEdit("AB\nC");
  confirmRow(proofRows()[0]);
  confirmRow(proofRows()[1]);
  nativeEdit("A\nB\nC");                          // 拆行
  assert.deepStrictEqual(proofRows().map(rowFlag), ["待校", "待校", "已确认"]);
  nativeEdit("AB\nC");                            // 合并回来
  assert.deepStrictEqual(proofRows().map(rowFlag), ["待校", "已确认"]);
});

test("收尾演练：改字 → 确认另一行 → 撤销，被改行回旧状态、另一行确认保留", () => {
  reset();
  nativeEdit("A\nB\nC");
  confirmRow(proofRows()[0]);                     // A 已确认
  nativeEdit("A2\nB\nC");                         // 改字 A→A2：第一行回到待校
  assert.deepStrictEqual(proofRows().map(rowFlag), ["待校", "待校", "待校"]);
  confirmRow(proofRows()[2]);                     // 改稿后确认另一行 C
  assert.deepStrictEqual(proofRows().map(rowFlag), ["待校", "待校", "已确认"]);
  ed.dispatch("keydown", key("z", { ctrlKey: true })); // 撤销改字
  assert.strictEqual(ed.value, "A\nB\nC");
  assert.deepStrictEqual(proofRows().map(rowFlag), ["已确认", "待校", "已确认"]);
  // 重做：A2 版本回来，第一行待校，C 的确认照旧
  ed.dispatch("keydown", key("z", { ctrlKey: true, shiftKey: true }));
  assert.strictEqual(ed.value, "A2\nB\nC");
  assert.deepStrictEqual(proofRows().map(rowFlag), ["待校", "待校", "已确认"]);
});

test("撤销插入整行：带回的行按快照还原，其他行的后来确认照旧", () => {
  reset();
  nativeEdit("A\nC");
  confirmRow(proofRows()[1]);                     // 确认 C
  nativeEdit("A\nB\nC");                          // 插入 B
  confirmRow(proofRows()[1]);                     // 确认 B
  ed.dispatch("keydown", key("z", { ctrlKey: true })); // 撤销插入
  assert.strictEqual(ed.value, "A\nC");
  assert.deepStrictEqual(proofRows().map(rowFlag), ["待校", "已确认"]);
});

test("确认操作不入撤销栈：撤销只随改稿走", () => {
  reset();
  nativeEdit("A\nB");
  const stackBefore = els.undoBtn.disabled;
  confirmRow(proofRows()[0]);
  assert.strictEqual(els.undoBtn.disabled, stackBefore); // 确认没有新增撤销步
});

test("点击行文字（非按钮）把光标移到该行行首", () => {
  reset();
  nativeEdit("A\nB");
  const second = proofRows()[1];
  second.children[1].dispatch("click");           // 点行文本
  assert.strictEqual(ed.selectionStart, 2);       // "A\n" 之后
  assert.strictEqual(doc.activeElement, ed);
});

test("空行不参与校读：空稿可下载逻辑按 done 判定，空行标签为空行", () => {
  reset();
  nativeEdit("A\n\nB");
  const rows = proofRows();
  assert.strictEqual(rowFlag(rows[1]), "空行");
  assert.ok(els.proofSummary.textContent.includes("已确认 0 / 2 行"));
  confirmRow(rows[0]);
  confirmRow(rows[2]);
  assert.strictEqual(els.downloadBtn.disabled, false); // 空行不阻塞
});

console.log("\n" + passed + " 项集成测试全部通过");
