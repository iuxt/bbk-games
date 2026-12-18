# RPG 引擎构建

RPG 引擎基于 [baye-fmj-app](https://github.com/erduoniba/baye-fmj-app) 的 `Fmj/fmj_kt`。请在 `fmj_kt/src/` 修改 Kotlin 源码，在 `fmj_kt/glue/` 修改浏览器接口。构建会覆盖 `rpg/core.js`。

在仓库根目录使用 Node.js、npm、Bash、unzip 和 Java 11 或 17。脚本优先使用 `JAVA_HOME`，随后查找 Homebrew 的 openjdk@17 和 PATH 中的 java。`npm ci` 安装锁定的 Kotlin/JS 1.6.21，通常无需设置 `KOTLIN_HOME`。若已设置该变量，请确认它指向同版本的编译器目录。

```bash
npm ci
npm run build:rpg
node fmj_kt/smoke-boot.mjs
npm test
```

`scripts/build-fmj-kotlin.sh` 直接调用 K2JSCompiler 的 legacy 后端，将标准库和游戏模块写入 `fmj_kt/build/`。随后 `scripts/build-fmj-core.mjs` 做兼容旧宿主的标识符替换，合并浏览器接口，注入 `main([])`。中间文件不入库。仓库保留生成的 `rpg/core.js` 供直接静态预览和测试。

本地完整构建运行 `npm run build:local`，依次执行 `build:rpg` 和 `build:site`。任一步失败都会停止构建。修改引擎后请提交生成的 `rpg/core.js`。Vercel 运行 `npm run build`，使用已有引擎打包站点，无需 Java。预览目录为 `dist/client/`。

## 引擎说明

- [战斗逻辑对照](../docs/fmj-combat.md) 记录了各版公式、存档与原生程序对照测试。
- 屏幕分辨率已还原为设备原生的 **160×96**（上游 H5 版曾改屏到 320×192
  以显示更大地图视野，但 ROM 内容按 160×96 制作，同等显示宽度下内容
  物理尺寸减半）。随分辨率一并还原了上游改屏时调整过的坐标：
  Global 常量与 MAP_LEFT_OFFSET、怪物/玩家战斗槽位（Monster.arr /
  Combat.sPlayerPos）、战斗菜单图标与玩家信息面板（CombatUI）、
  对话框矩形组（ScriptVM cmd_say）、穿戴界面物品名（ScreenActorWearing）。
- 上游缺失的 bbk 修复已作为 Kotlin 补丁移植进 `fmj_kt/src` 并随本流水线
  编译（`git log -- fmj_kt/src` 可查）：hp/mp/maxHP setter 钳制与
  deltaSinceBackup 真实伤害飘字、装备回血/回真气飘实际量、行动队列
  cancel 退款（合击/围攻/全灭停战）、合击目标重定向、幽灵 keyup 吞键、
  群体法术特效编队中心锚定与人数压缩、投掷/用药 Y 锚偏移、get1ByteSInt
  原码解析、costMp 无符号、hasEquipt 双装饰槽、learnNum 单调化与读档
  峰值校正、商店重复购买归零、穿戴守卫与换装回滚等；
- 属性可见值仍按 GameSettings 上限钳制（上游 totals 累加器保证换装
  可逆），maxHP/maxMP 不再有人为 999/9999 上限（恢复 ROM 原始数值）；
- 上游新增功能带较多 console 调试日志（PlayerStats/HP_CHANGE 等）。
