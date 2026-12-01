# 盲文并击录入台

本地网页工具：录入员用普通键盘六键并击录入/补改盲文稿。纯 Python 标准库起服务，前端零依赖。

## 启动

```bash
# 方式一：Docker Compose（推荐）
docker compose up --build
# 方式二：裸跑（Python 3.7+，仅用标准库）
python3 server.py            # 或 PORT=9000 python3 server.py
```

浏览器打开 http://localhost:8000 ，点编辑框即可录入。页面内含演示步骤（录入、连打、改稿、撤销、取消）。

## 键位与规则

- `F D S J K L` → 盲文点 `1 2 3 4 5 6`；字符为 Unicode 盲文（U+2800+点位位掩码）。
- 一组键中**任意一个先松开**，本组累计点位立即写成一个盲文字符。
- 写入后**仍按住的键不计入下一组**，松开也不触发写入；松开再按才算新输入。
- **长按只记一次**（忽略 key repeat）。
- 组合**尚未写入**时，移动光标（方向键/Home/End 等）、改变选区（鼠标点选、Shift 选择）或离开编辑框（blur）都会**取消**该组合，之后松键不补写。
- 可粘贴旧稿（Ctrl+V 或「粘贴旧稿到光标处」按钮）：光标处插入，有选区则替换选区。
- **每次并击写入是独立的撤销步**：Ctrl+Z 撤销、Ctrl+Shift+Z / Ctrl+Y 重做，均恢复原文与选区；粘贴、清空、普通编辑同样入栈。
- 「盲文录入模式」开关：关闭后六键恢复普通字母输入，便于混排修改。

## 实现

```
braille-entry/
├── server.py            # 标准库 ThreadingHTTPServer + SimpleHTTPRequestHandler，/healthz 健康检查
├── static/
│   ├── index.html       # 页面：编辑框、工具栏、按键状态灯、演示与规则说明
│   ├── style.css
│   ├── braille-core.js  # 纯逻辑（无 DOM，Node 可测）：ChordMachine 状态机 + UndoStack + insertAt
│   └── app.js           # DOM 接线：键盘/选区/失焦事件、撤销重做、工具栏
├── tests/
│   ├── test_core.js     # 状态机与撤销栈单测（Node）
│   ├── test_app.js      # 假 DOM 集成测试，驱动真实 app.js 走关键操作（Node）
│   └── test_server.py   # 服务端点测试（标准库 unittest）
├── Dockerfile           # python:3.12-slim，非 root 运行
└── docker-compose.yml   # 单服务，8000 端口，healthcheck 探 /healthz
```

关键设计：

- **ChordMachine**：`held`（物理按住）、`chord`（本组点位）、`carried`（上组遗留仍按住）三个集合。
  组内首个 `keyup` → 结算 `chord` 写入，剩余 `held` 并入 `carried`；`carried` 键的 `keyup` 不写入、
  重新 `keydown` 才移出 `carried`。`cancel()` 把未写入组合作废（held→carried），`reset()` 用于失焦整体复位。
- **撤销**：自管快照栈（文本+选区）。并击写入、粘贴、清空前显式压栈；普通输入/删除经 `beforeinput` 压栈；
  拦截 Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y 与原生 `historyUndo/historyRedo`，避免与浏览器默认撤销互相打架。
- **取消判定**：`selectionchange`（焦点在编辑框内时）、方向键等导航键 keydown、`blur` 三处触发 `cancel()`。

## 自测（本机实测）

```bash
node tests/test_core.js     # 12 项：点位映射、首松写入、连打排除、长按、取消、撤销重做…全部通过
node tests/test_app.js      # 11 项：假 DOM 驱动真实 app.js 的录入/连打/撤销/取消/模式开关…全部通过
python3 tests/test_server.py # 5 项：首页/静态资源/healthz/404/路径穿越…全部通过
```

另做冒烟：`python3 server.py` 实起服务，`curl` 验证 `/`、`/app.js`、`/healthz` 均 200，`/../server.py` 返回 404。

## 余项 / 限制

- 本机无 Docker，`Dockerfile` / `docker-compose.yml` 未实际构建；配置为标准写法，请在有 Docker 的机器上
  `docker compose up --build` 验证一次。
- 未在真实浏览器中人工回归（本机无浏览器）；建议打开页面按「演示」一节走一遍录入与改稿。
- 空白盲文 ⠀（U+2800）无法由并击产生（全松不写字符），需要时可用粘贴。
- 触屏/移动端未适配（依赖物理键盘 keydown/keyup 语义）。
- 普通键盘无全键无冲时，超过键盘并击上限的组合可能丢键（硬件限制）。
