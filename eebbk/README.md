# gam4988 Web 模拟器

步步高A系列电子词典模拟器的 libretro 核心

## 仓库原始来源: https://codeberg.org/iyzsong/gam4980.git

- `master` 分支为原始代码

---

本项目提供步步高朗文4988电子词典游戏模拟器的 WebAssembly 与 libretro 核心。

本项目基于：

- [BA4988 模拟器](https://gitee.com/BA4988/BBK-simulator)，作者：无云。
- [vrEmu6502](https://github.com/visrealm/vrEmu6502) by Troy Schrapel, optimizing with computed goto and macros.
- [sph-sc](https://github.com/sph-mn/sph-sc), generate C code with tidier scheme code.

The Web build targets the BBK Longman 4988 and includes its complete Flash,
font, fixed data banks, and four channel-selected dictionary banks.

## 游戏启动和手动读档的随机数

网页通过 `web_start_game` 在 GAM 执行前把当前秒数（0 到 59）写入 RTC 的 `$0234`。同一秒启动仍可能得到相同种子。对《钓鱼》等 12 款传入常数的游戏，首次调用固件取数时改用启动时间的毫秒值低 32 位。词典主界面和底层 `web_load_game` 的时钟逻辑保持原样。

只在「存档管理」手动读取槽位时使用新种子。先校验快照，再根据当前 GAM 内容指纹匹配 `glue.js` 中的记录。原槽、导出文件和 Flash 保持原样。自动续玩、异常恢复按快照恢复，游戏内部菜单的存读档由 GAM 自己处理。

| 138 款内置 GAM 的核对结果 | 处理方式 |
|---|---|
| 113 款有固定地址 | 核对 RAM 页映射和取值上限后，仅改解码副本中对应的 4 字节状态。《伏魔记》1.0、1.2 使用 `$1928`，上限分别为 400、2000。1.3 使用 `$192a`，上限 2000。《三国霸业》使用 `$1805`，上限 65000 |
| 11 款使用临时地址、复用内存或稍后初始化 | 《扫雷》《对对碰》《恶龙传说》《二十四点》《泡泡侠》及其加速版、《平面魔方》《坦克大战》《投篮游戏》《碰碰车》《体闲麻将》在下一次有效的固件取数调用前替换一次种子。新的启动或快照恢复会清除未使用的种子 |
| 14 款未确认固件取数调用 | 《搬运工》《黑白子》《华容道》《滑雪》《迷宫游戏》《秘密潜入》《魔塔》及 BT 版、超级版、《螃蟹回家》《跳蛋》《挖金子》《五子棋》《中国象棋》原样恢复。未知版本和未匹配的本地包同样处理 |

复核时在 A4988 的 `$d2f6` 分派入口查看 `$26` 指向的服务号。初始化服务 `$e95c` 的三个参数是记录地址、种子和上限。取数服务 `$e959` 的首个参数是记录地址，实参从 `$28` 指向的软件栈读取。记录前 4 字节为小端状态，后 2 字节为上限。固定地址还要核对 GAM 实际传给取数服务的指针，避免写入仅初始化过的空间。原固件继续执行随机计算，伤害和选招由各游戏决定。

运行 `node --test tests/eebbk_random.test.mjs tests/eebbk_wasm.test.mjs tests/eebbk_replay.test.mjs` 可复查目录、手动读档和快照重放。目录检查覆盖启动和取数调用，未逐款通关。

## Web 模拟器压测

在仓库根目录执行以下命令。压测直接读取已编译的 WASM、两段固件和内置游戏，修改 C 源码后先在 emsdk 环境中执行 `npm run build:4988`。

```sh
npm run bench:4988             # 每个场景 6,000 逻辑帧
npm run bench:4988 -- 30000    # 延长到每个场景 30,000 逻辑帧
```

脚本预热后连续运行词典静置、词典连按、伏魔记 1.3 连按、三国霸业连按和伏魔记残影五个场景。按 60 Hz 显示器上的 3 倍速分组，每批执行 3 个逻辑帧，每 60 批推进一次实时时钟，连按场景每 8 帧输入一次。计时包含模拟器和 LCD 像素生成，不含下载、Canvas 提交和存储 I/O。

三步 P95 表示 95% 的批次能在该时间内完成。每批有脏帧时页面只需绘制一次。对比不同版本时，使用同一机器、Node 版本和帧数，先核对快照、Flash 和画面合成的终态摘要，再比较多轮耗时。WASM 内存列只统计线性内存。

---

## 编译

[build](./build/) 目录下包含各平台的构建脚本。

### macOS

**前提条件：**

```sh
# 安装 Xcode Command Line Tools（如未安装）
xcode-select --install
```

**构建：**

```sh
# 仅编译当前架构 (arm64 或 x86_64)
./build/build-macos.sh

# 编译通用二进制 (arm64 + x86_64)
./build/build-macos.sh --universal
```

### Linux / 其他平台

使用 dockcross 交叉编译，或直接使用 Zig 构建系统。详见 [build](./build/) 目录。

---

## 安装与使用

以下以 macOS 为例，其他平台路径参见 RetroArch 文档。

### 1. 安装核心文件

```sh
# 复制核心动态库
cp gam4988_libretro.dylib ~/Library/Application\ Support/RetroArch/cores/

# 复制核心信息文件（RetroArch 靠它识别核心）
cp retroarch/core_info/gam4988_libretro.info ~/Library/Application\ Support/RetroArch/info/
```

### 2. 放置 ROM 文件

```sh
# 创建 ROM 目录并复制 BIOS 文件
mkdir -p ~/Library/Application\ Support/RetroArch/system/gam4988
cp retroarch/system/gam4988/8.BIN ~/Library/Application\ Support/RetroArch/system/gam4988/
cp retroarch/system/gam4988/E.BIN ~/Library/Application\ Support/RetroArch/system/gam4988/
```

> ⚠️ 文件名区分大小写，必须为大写的 **8.BIN** 和 **E.BIN**。

### 3. 加载游戏

1. 打开 RetroArch
2. **Main Menu → Load Core** → 选择 **GAM4988**
3. **Main Menu → Load Content** → 选择 `.gam` 游戏文件（位于 `retroarch/downloads/bbk/`）
4. 开始游戏

> 核心支持无游戏启动 (`supports_no_game = true`)，不加载内容直接启动核心将进入词典主界面。

### 各平台路径速查

| 内容 | macOS | Linux |
|------|-------|-------|
| 核心 `.dylib` / `.so` | `~/Library/Application Support/RetroArch/cores/` | `~/.config/retroarch/cores/` |
| 核心信息 `.info` | `~/Library/Application Support/RetroArch/info/` | `~/.config/retroarch/info/` |
| System/BIOS | `~/Library/Application Support/RetroArch/system/` | `~/.config/retroarch/system/` |
| ROM 文件 | `…/system/gam4988/8.BIN` | `…/system/gam4988/8.BIN` |

### 故障排查

**"Missing 8.BIN" 错误：**
1. 确认文件已放入正确的 system 目录：RetroArch 内 **Settings → Directory → System/BIOS** 可查看实际路径
2. 确认文件名是大写的 `8.BIN` 和 `E.BIN`
3. 如果用 DMG 安装的 RetroArch，其目录可能独立于 `~/Library`，以 RetroArch 设置中显示的路径为准

**核心未出现在 Load Core 列表中：**
1. 确认 `gam4988_libretro.info` 已放入 `info/` 目录
2. RetroArch 内 **Settings → Core → Manage Cores** 刷新核心列表

---

## ROM

[retroarch](./retroarch/) 目录下为 retroarch 需要的文件

## 修改

- 增加条件编译符 `SWAP_LCD_WIDTH_HEIGHT`, 用以对换LCD宽高，使某些环境使用核心屏幕比例时能正常工作(RG28XX)
