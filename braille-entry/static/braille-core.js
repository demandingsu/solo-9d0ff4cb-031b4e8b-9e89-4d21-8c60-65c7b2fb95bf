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
      // proof 为校读状态快照（app 层使用），存在时一并入栈
      const out = { value: s.value, selStart: s.selStart, selEnd: s.selEnd };
      if (s.proof !== undefined) out.proof = s.proof;
      return out;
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

  /**
   * 逐行校读模型（纯逻辑，无 DOM）。
   *
   * 每行有稳定身份 id 与校读状态 confirmed：
   *  - 整行插入/删除（原样移位）：靠 LCS 按文本匹配，身份与状态保留；
   *  - 改字/拆行/合并：匹配不上的行视为新行，id 重新分配、状态回到待校；
   *  - 内容相同的不同行身份不同，必须分别确认；
   *  - 空行（""）不参与待校计数，永远不阻塞下载。
   *
   * 撤销/重做配合 snapshot()/restore()：恢复某次改稿前后的文本时，
   * 快照里带回的行恢复对应版本的状态；快照之后仍存在的其他行保留当前状态
   * （即后来在别的行做的确认照旧）。
   */
  class LineTracker {
    constructor() {
      this.nextId = 1;
      this.lines = [];
      this.sync("");
    }

    static splitLines(text) {
      return String(text).split("\n");
    }

    /** 按新文本重新对齐行：LCS 按行文本匹配，匹配上的保留 id/confirmed，其余为新行 */
    sync(text) {
      const texts = LineTracker.splitLines(text);
      const old = this.lines;
      const n = old.length;
      const m = texts.length;

      // LCS 动态规划（行级，元素是整行文本）
      const dp = [];
      for (let i = 0; i <= n; i++) dp.push(new Array(m + 1).fill(0));
      for (let i = 1; i <= n; i++) {
        for (let j = 1; j <= m; j++) {
          dp[i][j] = old[i - 1].text === texts[j - 1]
            ? dp[i - 1][j - 1] + 1
            : Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
      }
      const pairByNew = new Map(); // 新行下标 -> 匹配到的旧行下标
      let i = n;
      let j = m;
      while (i > 0 && j > 0) {
        if (old[i - 1].text === texts[j - 1]) {
          pairByNew.set(j - 1, i - 1);
          i -= 1;
          j -= 1;
        } else if (dp[i - 1][j] >= dp[i][j - 1]) {
          i -= 1;
        } else {
          j -= 1;
        }
      }

      this.lines = texts.map((t, ni) => {
        const oi = pairByNew.get(ni);
        if (oi !== undefined) {
          return { id: old[oi].id, text: t, confirmed: old[oi].confirmed };
        }
        return { id: this.nextId++, text: t, confirmed: false };
      });
      return this;
    }

    /** 当前行状态的有序快照（撤销栈在每次改稿前保存） */
    snapshot() {
      return this.lines.map((l) => ({ id: l.id, confirmed: l.confirmed }));
    }

    /**
     * 按目标文本与快照重建行状态。targetText 与快照取自同一份文本，行数必然相等。
     * 快照里每个位置对应改稿前的一个行 id，当前行按位置一一对应：
     *  - 位置上的当前 id 与快照 id 相同（未受本次改动影响的其他行）：保留当前状态，
     *    即该行后来做的确认照旧；
     *  - 不同（被本次改动带回的行）：恢复快照里的状态。
     */
    restore(targetText, snap) {
      const texts = LineTracker.splitLines(targetText);
      if (!Array.isArray(snap) || texts.length !== snap.length) {
        this.sync(targetText); // 防御性回退：不应发生
        return this;
      }
      this.lines = texts.map((t, idx) => {
        const s = snap[idx];
        const cur = this.lines[idx];
        const sameLine = cur && cur.id === s.id;
        return { id: s.id, text: t, confirmed: sameLine ? cur.confirmed : s.confirmed };
      });
      for (const s of snap) {
        if (s.id >= this.nextId) this.nextId = s.id + 1;
      }
      return this;
    }

    /** 确认指定下标行（空行忽略），返回该行是否存在且为非空行 */
    confirm(index) {
      const l = this.lines[index];
      if (!l || l.text === "") return false;
      l.confirmed = true;
      return true;
    }

    /** 校读进度：只统计非空行 */
    stats() {
      let total = 0;
      let confirmed = 0;
      for (const l of this.lines) {
        if (l.text !== "") {
          total += 1;
          if (l.confirmed) confirmed += 1;
        }
      }
      return { total, confirmed, pending: total - confirmed, done: total - confirmed === 0 };
    }
  }

  return {
    KEY_TO_DOT, DOT_BITS, isBrailleKey, dotsToBits, dotsToChar,
    ChordMachine, UndoStack, insertAt, LineTracker,
  };
});
