/*
 * 盲文并击核心逻辑（纯逻辑，不依赖 DOM，可在 Node 中单测）。
 *
 * 键位: F D S J K L -> 点 1 2 3 4 5 6
 * 规则:
 *  - 一组键中任意一个先松开 -> 把本组累计点位写成一个 Unicode 盲文字符；
 *  - 写入后仍按住的键进入 carried，不计入下一组，松开也不触发写入；
 *  - 长按（key repeat）只记一次；
 *  - 组合未写入时被 cancel（移动光标/改选区/离开编辑框），之后松键不补写。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BrailleCore = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const KEY_TO_DOT = Object.freeze({ f: 1, d: 2, s: 3, j: 4, k: 5, l: 6 });
  const DOT_BITS = Object.freeze({ 1: 1, 2: 2, 3: 4, 4: 8, 5: 16, 6: 32 });

  function isBrailleKey(key) {
    return Object.prototype.hasOwnProperty.call(KEY_TO_DOT, key);
  }

  function dotsToBits(dots) {
    let bits = 0;
    for (const d of dots) bits |= DOT_BITS[d] || 0;
    return bits;
  }

  function dotsToChar(dots) {
    return String.fromCharCode(0x2800 + dotsToBits(dots));
  }

  class ChordMachine {
    /** onWrite(dots:number[], ch:string) 在一组完成（首次松键）时回调 */
    constructor(onWrite) {
      this.onWrite = typeof onWrite === "function" ? onWrite : function () {};
      this.held = new Set();    // 当前物理按住的盲文键
      this.chord = new Set();   // 本组已累计的点（1..6）
      this.carried = new Set(); // 上一组遗留、仍按住的键：不计入新组，松开不写入
    }

    static isBrailleKey(key) { return isBrailleKey(key); }

    /** @returns {boolean} 是否是盲文键（供调用方 preventDefault） */
    keydown(key, repeat) {
      if (!isBrailleKey(key)) return false;
      if (repeat) return true;          // 长按只记一次
      if (this.held.has(key)) return true; // 防御性去重
      this.held.add(key);
      this.carried.delete(key);         // 松开再按 = 新的一次，重新计数
      this.chord.add(KEY_TO_DOT[key]);
      return true;
    }

    keyup(key) {
      if (!isBrailleKey(key)) return false;
      if (!this.held.has(key)) return true; // 游离的松开（如失焦后），忽略
      this.held.delete(key);
      if (this.carried.delete(key)) return true; // 遗留键松开：不写入
      if (this.chord.size > 0) {
        const dots = this.pendingDots();
        this._finish();
        this.onWrite(dots, dotsToChar(dots));
      }
      return true;
    }

    /** 结束本组：仍按住的键转为 carried，不计入下一组 */
    _finish() {
      for (const k of this.held) this.carried.add(k);
      this.chord.clear();
    }

    /** 取消未写入的组合：之后松键不补写；仍按住的键同样转为 carried */
    cancel() {
      if (this.chord.size === 0) return false;
      this._finish();
      return true;
    }

    /** 完全复位（如失焦）：丢掉未完成的组合与按键跟踪 */
    reset() {
      this.chord.clear();
      this.held.clear();
      this.carried.clear();
    }

    /** 当前累计点位（升序） */
    pendingDots() {
      return Array.from(this.chord).sort((a, b) => a - b);
    }
  }

  /** 文本快照 {value, selStart, selEnd} 的撤销/重做栈 */
  class UndoStack {
    constructor(limit) {
      this.limit = limit || 1000;
      this.undoStack = [];
      this.redoStack = [];
    }
    static snap(s) {
      return { value: s.value, selStart: s.selStart, selEnd: s.selEnd };
    }
    /** 在“即将修改”前调用，保存修改前状态；任何新修改都会清空重做栈 */
    push(state) {
      this.undoStack.push(UndoStack.snap(state));
      if (this.undoStack.length > this.limit) this.undoStack.shift();
      this.redoStack.length = 0;
    }
    canUndo() { return this.undoStack.length > 0; }
    canRedo() { return this.redoStack.length > 0; }
    /** 传入当前状态，返回应恢复到的状态（或 null） */
    undo(current) {
      if (!this.canUndo()) return null;
      this.redoStack.push(UndoStack.snap(current));
      return this.undoStack.pop();
    }
    redo(current) {
      if (!this.canRedo()) return null;
      this.undoStack.push(UndoStack.snap(current));
      return this.redoStack.pop();
    }
  }

  /** 在 state 的光标处插入 text（若有选区则替换选区），返回新状态，光标置于插入文本之后 */
  function insertAt(state, text) {
    const value = state.value.slice(0, state.selStart) + text + state.value.slice(state.selEnd);
    const pos = state.selStart + text.length;
    return { value, selStart: pos, selEnd: pos };
  }

  return { KEY_TO_DOT, DOT_BITS, isBrailleKey, dotsToBits, dotsToChar, ChordMachine, UndoStack, insertAt };
});
