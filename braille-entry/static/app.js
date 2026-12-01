/* 页面接线：把 BrailleCore 的纯逻辑接到 textarea 上。 */
/* global BrailleCore */
(function () {
  "use strict";

  const ed = document.getElementById("editor");
  const modeToggle = document.getElementById("modeToggle");
  const chordView = document.getElementById("chordView");
  const charCount = document.getElementById("charCount");
  const statusLine = document.getElementById("statusLine");
  const logList = document.getElementById("logList");
  const undoBtn = document.getElementById("undoBtn");
  const redoBtn = document.getElementById("redoBtn");
  const proofList = document.getElementById("proofList");
  const proofSummary = document.getElementById("proofSummary");
  const downloadBtn = document.getElementById("downloadBtn");
  const highlightLayer = document.getElementById("highlightLayer");
  const keySlots = {};
  document.querySelectorAll("#keySlots .key").forEach((el) => {
    keySlots[el.dataset.key] = el;
  });

  const NAV_KEYS = new Set([
    "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown",
    "Home", "End", "PageUp", "PageDown", "Escape",
  ]);
  const SAMPLE =
    "⠠⠓⠑⠇⠇⠕ ⠺⠕⠗⠇⠙⠲\n⠠⠃⠗⠁⠊⠇⠇⠑ ⠊⠎ ⠋⠥⠝⠲";

  const undoMgr = new BrailleCore.UndoStack(1000);
  const tracker = new BrailleCore.LineTracker();

  /** 撤销快照统一带校读状态：恢复文本时可按版本还原被改动行的确认状态 */
  function pushUndo() {
    const s = readState();
    s.proof = tracker.snapshot();
    undoMgr.push(s);
  }

  function readState() {
    return { value: ed.value, selStart: ed.selectionStart, selEnd: ed.selectionEnd };
  }
  function applyState(s) {
    ed.value = s.value;
    ed.setSelectionRange(s.selStart, s.selEnd);
  }
  function setStatus(msg) { statusLine.textContent = msg; }
  function log(msg) {
    const li = document.createElement("li");
    li.textContent = msg;
    logList.prepend(li);
    while (logList.children.length > 12) logList.lastChild.remove();
  }

  /** 一次并击完成：入撤销栈 -> 在光标处插入/替换选区 -> 受影响行回到待校 */
  function onWrite(dots, ch) {
    pushUndo();
    applyState(BrailleCore.insertAt(readState(), ch));
    tracker.sync(ed.value);
    log("写入 " + ch + "（点位 " + dots.join(" ") + "）");
    setStatus("已写入 " + ch);
    refresh();
  }

  const machine = new BrailleCore.ChordMachine(onWrite);

  function brailleMode() { return modeToggle.checked; }

  /** 组合未写入时取消它（光标 移动/选区变化/失焦时调用） */
  function cancelPending(reason) {
    if (machine.cancel()) setStatus("组合已取消（" + reason + "），松键不会补写");
  }

  // ---- 键盘事件 ----
  ed.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();

    if (e.ctrlKey || e.metaKey) {
      if (!e.altKey && key === "z" && !e.shiftKey) { e.preventDefault(); doUndo(); return; }
      if (!e.altKey && ((key === "z" && e.shiftKey) || key === "y")) { e.preventDefault(); doRedo(); return; }
      return; // 复制/粘贴/全选等系统快捷键放行
    }
    if (e.altKey) return;

    if (NAV_KEYS.has(e.key)) { // 移动光标类按键：取消未写入的组合
      cancelPending("移动光标");
      refresh();
      return; // 不拦截，让光标正常移动
    }
    if (!brailleMode()) return;
    if (BrailleCore.isBrailleKey(key)) {
      e.preventDefault(); // 六键是盲文点，不输入字母
      machine.keydown(key, e.repeat); // repeat=长按，只记一次
      refresh();
    }
  });

  ed.addEventListener("keyup", (e) => {
    const key = e.key.toLowerCase();
    if (!BrailleCore.isBrailleKey(key)) return;
    if (brailleMode()) e.preventDefault();
    machine.keyup(key); // 组内首个松键触发写入；carried 键松开不写入
    refresh();
  });

  // 选区/光标变化（鼠标点击、Shift+方向键、删除等）取消未写入的组合
  document.addEventListener("selectionchange", () => {
    if (document.activeElement !== ed) return;
    cancelPending("光标/选区变化");
    refresh();
  });

  // 离开编辑框：取消组合并复位按键跟踪（之后松键不补写）
  ed.addEventListener("blur", () => {
    cancelPending("离开编辑框");
    machine.reset();
    refresh();
  });

  // 非并击的修改（粘贴、普通输入、删除等）也入撤销栈；
  // 实际改动完成后在 input 事件里重新对齐行状态（改字/拆行/合并的行回到待校）
  ed.addEventListener("beforeinput", (e) => {
    if (e.inputType === "historyUndo" || e.inputType === "historyRedo") {
      e.preventDefault(); // 撤销/重做统一由我们的栈处理
      return;
    }
    if (e.isComposing) return;
    pushUndo();
  });

  ed.addEventListener("input", () => {
    tracker.sync(ed.value);
    refresh();
  });

  /** 撤销栈内部互压时也要带校读快照，否则重做会丢行状态 */
  function currentWithProof() {
    const s = readState();
    s.proof = tracker.snapshot();
    return s;
  }

  // ---- 撤销 / 重做（仍按改稿操作走：文本与校读状态一并回到对应版本）----
  function doUndo() {
    machine.cancel();
    const s = undoMgr.undo(currentWithProof());
    if (!s) { setStatus("没有可撤销的操作"); refresh(); return; }
    applyState(s);
    tracker.restore(s.value, s.proof);
    setStatus("已撤销"); log("撤销");
    refresh();
  }
  function doRedo() {
    machine.cancel();
    const s = undoMgr.redo(currentWithProof());
    if (!s) { setStatus("没有可重做的操作"); refresh(); return; }
    applyState(s);
    tracker.restore(s.value, s.proof);
    setStatus("已重做"); log("重做");
    refresh();
  }

  // ---- 工具栏 ----
  function insertText(text, label) {
    if (!text) return;
    machine.cancel();
    pushUndo();
    applyState(BrailleCore.insertAt(readState(), text)); // 光标处插入，有选区则替换
    tracker.sync(ed.value);
    setStatus(label + " " + [...text].length + " 个字符");
    log(label + " " + [...text].length + " 个字符");
    refresh();
  }

  document.getElementById("pasteBtn").addEventListener("click", async () => {
    ed.focus();
    try {
      const text = await navigator.clipboard.readText();
      if (text) insertText(text, "已粘贴旧稿");
      else setStatus("剪贴板为空（也可直接 Ctrl+V）");
    } catch (err) {
      setStatus("读不到剪贴板，请在编辑框里直接 Ctrl+V 粘贴");
    }
  });

  document.getElementById("sampleBtn").addEventListener("click", () => {
    ed.focus();
    pushUndo();
    applyState({ value: SAMPLE, selStart: SAMPLE.length, selEnd: SAMPLE.length });
    tracker.sync(ed.value);
    setStatus("已载入示例旧稿（可撤销）");
    log("载入示例旧稿");
    refresh();
  });

  undoBtn.addEventListener("click", () => { ed.focus(); doUndo(); });
  redoBtn.addEventListener("click", () => { ed.focus(); doRedo(); });

  document.getElementById("copyBtn").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(ed.value);
      setStatus("已复制全文到剪贴板");
    } catch (err) {
      ed.focus(); ed.select();
      setStatus("复制失败，已全选，请按 Ctrl+C");
    }
  });

  document.getElementById("clearBtn").addEventListener("click", () => {
    ed.focus();
    if (!ed.value) return;
    machine.cancel();
    pushUndo();
    applyState({ value: "", selStart: 0, selEnd: 0 });
    tracker.sync(ed.value);
    setStatus("已清空（可撤销）");
    log("清空全部");
    refresh();
  });

  modeToggle.addEventListener("change", () => {
    machine.reset(); // 切换模式时丢弃未完成的组合
    setStatus(brailleMode() ? "盲文录入模式：开" : "盲文录入模式：关（六键恢复普通字母）");
    ed.focus();
    refresh();
  });

  // ---- 逐行校读 ----
  /** 把光标移到第 index 行行首 */
  function caretToLine(index) {
    let pos = 0;
    for (let i = 0; i < index; i++) pos += tracker.lines[i].text.length + 1;
    ed.focus();
    ed.setSelectionRange(pos, pos);
  }

  // 事件委托：点「确认」标记该行；点行的其他位置跳到该行
  proofList.addEventListener("click", (e) => {
    const row = e.target.closest ? e.target.closest("li[data-index]") : null;
    if (!row) return;
    const index = Number(row.dataset.index);
    if (!Number.isInteger(index)) return;
    if (e.target.classList && e.target.classList.contains("confirm-btn")) {
      if (tracker.confirm(index)) {
        const line = tracker.lines[index];
        log("已确认第 " + (index + 1) + " 行");
        setStatus("第 " + (index + 1) + " 行已校读确认" +
          (line.text === "" ? "" : "（" + [...line.text].length + " 字符）"));
      }
      refresh();
    } else {
      caretToLine(index);
    }
  });

  /** 下载当前稿：仅在所有非空行确认后可点（另在按钮上兜底拦截） */
  function downloadCurrent() {
    const st = tracker.stats();
    if (!st.done) {
      setStatus("还有 " + st.pending + " 行待校，全部确认后才能下载");
      return;
    }
    const blob = new Blob(["﻿" + ed.value], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "braille-manuscript.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    log("下载当前稿（" + st.total + " 行均已确认）");
    setStatus("已下载当前稿（" + st.total + " 行均已确认）");
  }
  downloadBtn.addEventListener("click", downloadCurrent);

  // 高亮层与编辑框滚动同步
  ed.addEventListener("scroll", () => {
    highlightLayer.scrollTop = ed.scrollTop;
    highlightLayer.scrollLeft = ed.scrollLeft;
  });

  function refresh() {
    const dots = machine.pendingDots();
    chordView.textContent = dots.length
      ? "点位 " + dots.join(" ") + " → " + BrailleCore.dotsToChar(dots)
      : "—";
    charCount.textContent = [...ed.value].length;
    undoBtn.disabled = !undoMgr.canUndo();
    redoBtn.disabled = !undoMgr.canRedo();
    for (const k of Object.keys(keySlots)) {
      keySlots[k].classList.toggle("down", machine.held.has(k) && !machine.carried.has(k));
      keySlots[k].classList.toggle("carried", machine.carried.has(k));
    }
    renderProof();
  }

  function renderProof() {
    const st = tracker.stats();
    proofSummary.textContent = st.total === 0
      ? "当前稿为空"
      : "已确认 " + st.confirmed + " / " + st.total + " 行（非空行），待校 " + st.pending + " 行";
    // 空稿无可送印内容；非空稿在所有非空行确认后方可下载
    downloadBtn.disabled = ed.value === "" || !st.done;

    // 编辑框背景上的逐行待校高亮
    while (highlightLayer.firstChild) highlightLayer.firstChild.remove();
    tracker.lines.forEach((line) => {
      const div = document.createElement("div");
      div.className = "hl-line" + (line.text !== "" && !line.confirmed ? " pending" : "");
      highlightLayer.appendChild(div);
    });

    // 校读清单
    while (proofList.firstChild) proofList.firstChild.remove();
    tracker.lines.forEach((line, index) => {
      const li = document.createElement("li");
      li.dataset.index = String(index);
      li.className = "proof-line" + (line.confirmed ? " confirmed" : "");

      const no = document.createElement("span");
      no.className = "line-no";
      no.textContent = String(index + 1);

      const txt = document.createElement("span");
      txt.className = "line-text";
      txt.textContent = line.text === "" ? "（空行）" : line.text;

      const tag = document.createElement("span");
      tag.className = "line-tag " + (line.confirmed ? "tag-ok" : (line.text === "" ? "tag-blank" : "tag-pending"));
      tag.textContent = line.confirmed ? "已确认" : (line.text === "" ? "空行" : "待校");

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "confirm-btn";
      btn.textContent = "确认本行";
      btn.disabled = line.confirmed || line.text === "";

      li.append(no, txt, tag, btn);
      proofList.appendChild(li);
    });
  }

  refresh();
  ed.focus();
})();
