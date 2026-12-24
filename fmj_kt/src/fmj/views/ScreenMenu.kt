package fmj.views

import fmj.Global
import fmj.graphics.TextRender
import fmj.ScreenViewType
import fmj.lib.DatLib
import fmj.lib.ResSrs
import fmj.scene.SaveLoadGame
import graphics.Canvas
import java.sysExit

class ScreenMenu(override val parent: GameNode): BaseScreen {
    override val screenName: String = "ScreenMenu"
    private val mImgMenu = DatLib.getPic(2, 14)!!
    private val mLeft: Int
    private val mTop: Int
    private val mSrsSelector = (250..255).mapNotNull {
        DatLib.getRes(DatLib.ResType.SRS, 1, it, allowNull = true) as ResSrs?
    }

    private var mCurSelect = 0

    private var isCancelKeyDown = false

    init {
        mSrsSelector.forEach { it.start() }
        mLeft = (Global.SCREEN_WIDTH - mImgMenu.width) / 2
        mTop = (Global.SCREEN_HEIGHT - mImgMenu.height) / 2
    }

    override fun update(delta: Long) {
        if (mSrsSelector.isEmpty()) return
        if (!mSrsSelector[mCurSelect].update(delta)) {
            mSrsSelector[mCurSelect].start()
        }
    }

    override fun draw(canvas: Canvas) {
        canvas.drawColor(Global.COLOR_WHITE)
        if (mSrsSelector.isEmpty()) {
            TextRender.drawText(canvas, "缺少菜单资源", 8, 30)
            TextRender.drawText(canvas, "请重新选择游戏", 8, 52)
            return
        }
        mImgMenu.draw(canvas, 1, mLeft, mTop)
        // 160×96 设备原生：选择箭头 SRS 的帧头自带 authored 坐标，相对
        // (0,0) 绘制即可对准菜单项。上游 H5 改屏时按 320×192 与游戏名
        // 硬调过偏移（如 mLeft-22 在 160 下为负、mTop/2+24 整体下移错位）。
        mSrsSelector[mCurSelect].draw(canvas, 0, 0)
    }

    override fun onKeyDown(key: Int) {
        when (key) {
            Global.KEY_UP, Global.KEY_DOWN -> {
                if (mSrsSelector.isEmpty()) return
                mCurSelect += 1
                mCurSelect %= mSrsSelector.size
            }
            Global.KEY_CANCEL -> isCancelKeyDown = true
        }
    }

    override fun onKeyUp(key: Int) {
        if (key == Global.KEY_ENTER) {
            val index = mSrsSelector.getOrNull(mCurSelect)?.index ?: return
            when (index) {
                250 -> { // 新游戏
                    SaveLoadGame.startNewGame = true
                    game.changeScreen(ScreenViewType.SCREEN_MAIN_GAME)
                }
                251 -> // 读取进度
                    pushScreen(
                            ScreenSaveLoadGame(this, ScreenSaveLoadGame.Operate.LOAD))
                else -> {
                    // TODO
                }
            }
        } else if (key == Global.KEY_CANCEL && isCancelKeyDown) {
            sysExit()
        } else if (key == Global.KEY_PAGEUP) {
            DatLib.instance.tryCompileScripts(game.vm)
        }
    }

}
