# 盲文并击录入台

本地网页工具：录入员用普通键盘六键并击录入/补改盲文稿；送印前校对员在同一编辑页按换行逐行确认。纯 Python 标准库起服务，前端零依赖。

## 启动

```bash
# 方式一：Docker Compose（推荐）
docker compose up --build
# 方式二：裸跑（Python 3.7+，仅用标准库）
python3 server.py            # 或 PORT=9000 python3 server.py
```

浏览器打开 http://localhost:8000 ，点编辑框即可录入。页面内含演示步骤（录入、连打、改稿、撤销、取消、逐行校读、下载）。

## 键位与规则

- `F D S J K L` → 盲文点 `1 2 3 4 5 6`；字符为 Unicode 盲文（U+2800+点位位掩码）。
- 一组键中**任意一个先松开**，本组累计点位立即写成一个盲文字符。
- 写入后**仍按住的键不计入下一组**，松开也不触发写入；松开再按才算新输入。
- **长按只记一次**（忽略 key repeat）。
- 组合**尚未写入**时，移动光标（方向键/Home/End 等）、改变选区（鼠标点选、Shift 选择）或离开编辑框（blur）都会**取消**该组合，之后松键不补写。
- 可粘贴旧稿（Ctrl+V 或「粘贴旧稿到光标处」按钮）：光标处插入，有选区则替换选区。
- **每次并击写入是独立的撤销步**：Ctrl+Z 撤销、Ctrl+Shift+Z / Ctrl+Y 重做，均恢复原文与选区；粘贴、清空、普通编辑同样入栈。
- 「盲文录入模式」开关：关闭后六键恢复普通字母输入，便于混排修改。

## 逐行校读（送印前）

- 按换行逐行确认，每行有稳定身份与「待校 / 已确认」状态；**空行不计入待校**，不阻塞下载。
- **插入或删掉整行**：原样移位的行靠行文本 LCS 匹配保留身份与状态；**内容相同的不同行身份独立，必须分别确认**。
- **改字、拆行、合并**：匹配不上的行视为新行，回到待校；**手工改回原文也一样**（身份已换，仍需重校）。
- **撤销/重做仍按改稿操作走**：确认动作本身不入栈。恢复某次改稿前后的文本时，被改动行回到对应版本的校读状态；其他行后来做的确认照旧。
- 网页在编辑框底色上标出待校行（淡黄），下方「逐行校读」清单可逐行点「确认本行」（点行内文字跳到该行）。
- **所有非空行都确认后**「下载当前稿」才可点，下载带 BOM 的 UTF-8 文本 `braille-manuscript.txt`。

## 实现

```
braille-entry/
├── server.py            # 标准库 ThreadingHTTPServer + SimpleHTTPRequestHandler，/healthz 健康检查
├── static/
│   ├── index.html       # 页面：编辑框（底层待校高亮）、工具栏、校读清单、按键状态灯、演示与规则
│   ├── style.css
│   ├── braille-core.js  # 纯逻辑（无 DOM，Node 可测）：ChordMachine + UndoStack + LineTracker + insertAt
│   └── app.js           # DOM 接线：键盘/选区/失焦、撤销重做、工具栏、逐行校读与下载
├── tests/
│   ├── test_core.js     # 状态机、撤销栈、LineTracker 单测（Node）
│   ├── test_app.js      # 假 DOM 集成测试，驱动真实 app.js 走关键操作（Node）
│   └── test_server.py   # 服务端点测试（标准库 unittest）
├── Dockerfile           # python:3.12-slim，非 root 运行
└── docker-compose.yml   # 单服务，8000 端口，healthcheck 探 /healthz
```

关键设计：

- **ChordMachine**：`held`（物理按住）、`chord`（本组点位）、`carried`（上组遗留仍按住）三个集合。
  组内首个 `keyup` → 结算 `chord` 写入，剩余 `held` 并入 `carried`；`carried` 键的 `keyup` 不写入、
  重新 `keydown` 才移出 `carried`。`cancel()` 把未写入组合作废（held→carried），`reset()` 用于失焦整体复位。
- **撤销**：自管快照栈（文本+选区+校读快照 `proof`）。并击写入、粘贴、清空前显式压栈；普通输入/删除经 `beforeinput` 压栈；
  拦截 Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y 与原生 `historyUndo/historyRedo`，避免与浏览器默认撤销互相打架。
- **LineTracker（逐行校读核心）**：每次文本变化用行级 LCS 把新行对齐到旧行——文本相同的连续行沿用旧 id 与确认状态，
  对不上的行分配新 id 并置为待校（覆盖改字/拆行/合并/手工改回）。撤销栈的每个快照另存 `{id, confirmed}[]`，
  恢复时按位置比对：位置上 id 未变的行保留当前确认（后来的确认照旧），id 变了的行恢复快照版本的状态。
- **取消判定**：`selectionchange`（焦点在编辑框内时）、方向键等导航键 keydown、`blur` 三处触发 `cancel()`。

## 自测（本机实测）

```bash
node tests/test_core.js     # 25 项：点位映射、首松写入、连打排除、长按、取消、撤销重做、LineTracker 全套…全部通过
node tests/test_app.js      # 21 项：假 DOM 驱动真实 app.js 的录入/连打/撤销/取消/模式开关/校读/下载…全部通过
python3 tests/test_server.py # 5 项：首页/静态资源/healthz/404/路径穿越…全部通过
```

另做两类冒烟：

- `python3 -I server.py` 实起服务，`curl` 验证 `/`、`/app.js`、`/braille-core.js`、`/style.css`、`/healthz` 均 200，
  页面含校读清单/高亮层/下载按钮，`/../server.py` 返回 404。
- 用 jsdom 加载真实页面对运行中的服务做端到端演示（20 项断言）：载入示例 → 逐行确认（含待校高亮变化与下载门控）→
  下载内容比对 → 改字 → 确认另一行 → 撤销/重做 → 插入整行移位保留 → 手工改回仍待校，全部通过。

## 余项 / 限制

- 本机无 Docker 且无 root/user namespace，无法实际 `docker compose up --build`；compose/Dockerfile 为标准写法且未改动，
  请在有 Docker 的机器上执行一次构建冒烟（容器内命令与裸跑一致：`python server.py`，端口 8000）。
- 无真实浏览器，DOM 行为以 jsdom + 假 DOM 双层测试覆盖；建议在浏览器里按页面「演示」一节人工走一遍校读到下载。
- 空白盲文 ⠀（U+2800）无法由并击产生（全松不写字符），需要时可用粘贴。
- 触屏/移动端未适配（依赖物理键盘 keydown/keyup 语义）。
- 普通键盘无全键无冲时，超过键盘并击上限的组合可能丢键（硬件限制）。
- 校读状态只保存在页面内存，刷新即失；本工具定位为本地一次性送印校对，未做持久化。
