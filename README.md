# 步步高电子词典经典游戏合集

在浏览器里重温步步高（BBK）电子词典时代的经典游戏。本项目将当年运行在 ibox 9288 / 9588、朗文 4988 等机型上的 RPG、策略游戏重新带到 Web 端，无需安装、打开即玩。

## 在线游玩

- 地址一：<https://bbk-games.vercel.app>
- 地址二：<https://bbk-games.zahui.fan/>

## 游戏内容

项目包含三大模块：

| 模块 | 说明 | 引擎 |
|------|------|------|
| **RPG 合集** | 140+ 款经典 RPG，覆盖众多系列与版本 | fmj 引擎（Kotlin → JS） |
| **三国霸业** | 三国题材回合策略，含多个版本 / MOD | iBaye 引擎 |
| **魔塔** | 经典层数探索 RPG（160×96） | Emscripten 编译引擎 |

### RPG 合集亮点系列

合集收录的游戏大多来自当年步步高玩家社区的原创与移植，以下按系列归类：

- **伏魔记系列** —— 步步高上最具代表性的国产奇幻回合 RPG，本合集收录了1.3、1.2、完美版 1.0、经典版、WG 版、伏魔记 2、新伏魔记、伏魔记外传、伏魔新传、封魔录、屠魔等多个版本。
- **仙剑系列** —— 致敬大宇《仙剑奇侠传》的移植 / 同人作品，涵盖仙剑二、仙剑三（含豪华版 / 贺岁版）、仙剑四、多部外传与序章。
- **金庸群侠传系列** —— 取材金庸武侠世界，含原版、超级版、暗黑时代等变体。
- **三国题材** —— 赤壁之战、三国群英、真三国志、混战三国、大话三国、战国争霸、忠义水浒等。
- **经典作品致敬** —— 暗黑破坏神、洛克人、蜘蛛侠三、大乱斗之火影忍者、口袋怪兽、最终幻想、冒险岛、梦幻西游、问道等在词典上的移植版本。
- **校园 / 论坛题材** —— 校园传奇、疯狂校园、拖鞋校园、论坛风云录、一中传奇、步步高网友俱乐部等，带有浓厚的当年学生与网友社区印记。
- **其他原创 RPG** —— 侠客行、英雄坛说、基督山传奇、盗墓录、地牢围攻、天之痕、七剑、走江湖等。

> 完整游戏清单见 [`rpg/roms/catalog.json`](rpg/roms/catalog.json)，共 140 余款。

## 本地运行

仓库已包含编译好的游戏引擎。直接试玩可在项目根目录任选一种方式启动静态服务器。修改 Kotlin 源码后，请按下方的[本地构建](#本地构建)步骤重新编译。

```bash
# 方式一：Python
python3 -m http.server 8000

# 方式二：Node
npx serve -l 8000
```

然后浏览器打开 <http://localhost:8000>，进入对应游戏页面。

## 本地构建

在项目根目录执行以下命令。完整构建需要 Node.js、npm、Bash、unzip 和 Java 11 或 17。macOS 可用 `brew install openjdk@17` 安装 Java。Kotlin 编译器由 npm 安装。

**首次构建**或 `package-lock.json` 更新后，先安装依赖再编译。

```bash
npm ci
npm run build:local
```

**日常修改代码后**，依赖没有变化时只需执行以下命令。

```bash
npm run build:local
```

完整构建会从 `fmj_kt/src/` 和 `fmj_kt/glue/` 重新生成 `rpg/core.js`，再将站点打包到 `dist/client/`，自动更新 RPG 脚本的缓存版本。

**预览构建结果**时，如果端口 8000 已被上面的静态服务器占用，先按 `Ctrl+C` 停止它。

```bash
python3 -m http.server 8000 --directory dist/client
```

打开 <http://localhost:8000> 即可查看构建后的站点。

| 其他常用命令 | 用途 |
| --- | --- |
| `npm run build:rpg` | 只重新生成 `rpg/core.js`，详见[引擎构建说明](fmj_kt/REBUILD.md) |
| `npm run build` / `npm run build:site` | 使用已有的 `rpg/core.js` 打包站点，适合只改页面或 ROM 时使用，无需 Java |
| `npm test` | 运行 Node 和 Python 测试。修改 Kotlin 后请先编译，测试会加载生成的引擎 |

## 导入自己的游戏（ROM）

除了内置游戏，RPG 页面支持导入你自己的游戏文件。

### 方式一：直接导入 `.lib`

进入 RPG 页面 →「导入 .lib / .gam」选择 `.lib` 文件即可立即游玩。`.lib` 是 fmj 引擎的资源库格式，也是本项目内置 ROM 使用的格式。

### 方式二：导入 `.gam`（自动转换）

从步步高原生平台下载的游戏通常是 `.gam` 格式。RPG 页面同样支持直接导入 `.gam`——前端会**自动提取其中的资源库并加载**，无需手动转换。

### 方式三：命令行批量转换 `gam → lib`

提供命令行工具 [`scripts/gam2lib.mjs`](scripts/gam2lib.mjs)，适合批量转换或把游戏永久收录进游戏列表：

```bash
# 转换单个文件（生成同名 .lib 到同目录）
node scripts/gam2lib.mjs 伏魔记.gam

# 指定输出路径
node scripts/gam2lib.mjs 伏魔记.gam -o out.lib

# 批量处理某个目录下的所有 .gam
node scripts/gam2lib.mjs /path/to/gams/

# 转换并收录进游戏列表（写入 rpg/roms/ 并登记到 catalog.json）
node scripts/gam2lib.mjs 伏魔记.gam --install fmj_custom "伏魔记（自定义版）"
```

**转换原理**：经逆向分析（对照伏魔记引擎源码 [fmj.kt](http://gitee.com/bgwp/fmj.kt) 中的 `DatLib` 类），`.gam` 包内部在某个偏移处**内嵌了一个完整、标准的 `.lib`** 资源库。工具动态定位其中的 `"LIB"` 段并校验结构（索引表 / 偏移表 / 资源类型自洽）后截取，无需逆向任何资源格式，也无需翻译脚本。实测从伏魔记 `.gam` 提取的 `.lib` 与官方 `fmj.lib` 逐字节一致。

> ⚠️ **适用范围**：仅支持 fmj 系引擎的 `.gam`（即内嵌 LIB 者）。魔塔等其它引擎的 `.gam` 不含此类资源库，会被识别并提示「不是 fmj 引擎格式」，无法转换。

## 存档管理

每个游戏提供 3 个独立存档槽，可在「存档管理」弹窗中导入 / 导出。存档以 JSON 备份文件形式保存，包含版本与槽位信息，方便备份与迁移。

RPG 新建存档使用第 11 版，支持读取第 4 至 10 版的旧存档。新版还会保存扩展事件标志、禁存状态、地图事件计时和 NPC 巡逻进度，旧引擎无法正确读取新档。导入前会试读内容，损坏或版本不兼容的备份不会覆盖原槽。保留原 JSON 文件可以在旧版本中继续使用原进度。

电子词典模拟器会把内置游戏的即时进度和检查点转存到 IndexedDB。游戏切换时若无法保存，会保留当前游戏并提示重试。同一游戏在多个标签页打开时，最后载入的页面负责自动保存，其他页面的进度可通过手动槽导出。旧手动槽仍可读取，缺少 ROM 指纹的旧档无法自动识别原始版本。

《大唐双龙传》现有资源缺少菜单动画和开场剧情，暂时从选择列表隐藏。原文件、游戏 ID 和本地存档均保留。

## 技术架构

三大模块各自独立，技术栈不同：

- **RPG 合集**（`rpg/`）：引擎源自 [redwolf-zh/bbk-games](https://github.com/redwolf-zh/bbk-games)，由伏魔记引擎 [fmj.kt](http://gitee.com/bgwp/fmj.kt)（Kotlin）编译为 JavaScript；ROM 采用 `.lib` 资源库格式，游戏逻辑由引擎自带的脚本 VM 解释执行。
- **三国霸业**（`sanguobaye/`）：基于 [iBaye](http://gitee.com/bgwp/iBaye) 引擎。
- **魔塔**（`mota/`）：原生 C 引擎经 Emscripten 编译为 JavaScript（`mtower.js`）。

`.gam` 与 `.lib` 的区别：`.gam`（magic `GAM\0`）是步步高原生平台分发的**游戏包**，内含原生数据与内嵌资源库；`.lib`（magic `LIB`）是 fmj 引擎的**资源库**，按资源类型（剧情脚本 GUT、地图 MAP、角色 ARS、法术 MRS、动画 SRS、道具 GRS、图块 TIL 等）索引组织，供引擎按需读取。

## 目录结构

```
.
├── index.html          # 门户首页
├── fmj_kt/             # RPG 引擎 Kotlin 源码和浏览器接口
├── rpg/                # RPG 合集（页面、引擎 core.js、ROM）
│   └── roms/           # catalog.json + 140+ 个 .lib
├── sanguobaye/         # 三国霸业（页面、引擎、多版本 lib）
├── mota/               # 魔塔（页面 + mtower.js）
├── scripts/
│   ├── build-site.mjs  # 站点构建
│   └── gam2lib.mjs     # gam → lib 转换工具
├── css/  js/           # 门户及各游戏共用资源
└── tests/              # Node + Python 测试
```

## Vercel 自动部署

在 Vercel 的项目设置中检查 Git 是否已连接到本仓库。首次部署可从 [Vercel 导入 Git 仓库](https://vercel.com/new)，项目根目录选仓库根目录，框架选 Other。保留默认依赖安装方式，确保安装开发依赖。[vercel.json](vercel.json) 已指定构建命令 `npm run build` 和输出目录 `dist/client`。

生产分支设为 `main` 后，推送到该分支会触发生产部署，其他分支默认生成预览。线上只打包已提交的引擎产物，无需 Java。修改 RPG 引擎后，请在本地运行 `npm run build:local` 或 `npm run build:rpg`，并提交生成的 `rpg/core.js`。无需提交 `node_modules/`、`fmj_kt/build/` 或 `dist/`。电子词典模拟器使用已提交的 WASM 和固件，只有修改其 C 源码或固件时才需要在本地运行 `npm run build:4988` 并提交对应产物。

## 致谢

本项目建立在前辈们逆向与移植工作之上，鸣谢：

- 伏魔记引擎：[bgwp/fmj.kt](http://gitee.com/bgwp/fmj.kt)、[redwolf-zh/bbk-games](https://github.com/redwolf-zh/bbk-games)
- 三国霸业引擎：[bgwp/iBaye](http://gitee.com/bgwp/iBaye)
- https://codeberg.org/iyzsong/gam4980
- 当年所有为步步高电子词典贡献游戏与工具的玩家与开发者

游戏版权归各自作者所有，本项目仅作学习与怀旧用途。
