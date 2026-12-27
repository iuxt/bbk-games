package fmj.views

import fmj.Global
import fmj.ScreenViewType
import fmj.config.GameConfig
import fmj.graphics.TextRender
import fmj.graphics.Util
import fmj.lib.DatLib
import fmj.lib.ResImage
import fmj.scene.SaveLoadGame
import fmj.script.ScriptResources

import graphics.Canvas
import java.*

class ScreenSaveLoadGame(override val parent: GameNode, private val mOperate: Operate, private val popDepth: Int = 3) : BaseScreen {
    override val screenName: String = "ScreenSaveLoadGame(${mOperate.name})"

    // 动态存档数量配置
    private val saveSlotCount: Int = GameConfig.saveSlotCount
    private val mTextPos = GameConfig.getSaveSlotPositions()
    private var index = 0
    private val mEmpty = "空档案    "
    private val mText = GameConfig.getEmptySaveTexts()
    private val mHeadImgs = ArrayList<ArrayList<ResImage>>()

    private val mFileNames = GameConfig.saveFileNames

    private val mImgBg: ResImage    // 背景图片

    var callback: (() -> Unit)? = null

    enum class Operate {
        SAVE, // 保存进度
        LOAD    // 读取进度
    }

    init {
        mImgBg = DatLib.getRes(DatLib.ResType.PIC, 2,
                if (mOperate == Operate.LOAD) 16 else 15) as ResImage
        
        // 初始化存档槽的头像列表
        for (i in 0 until saveSlotCount) {
            mHeadImgs.add(ArrayList())
        }
        
        // 加载存档信息
        for (i in 0 until saveSlotCount) {
            val data = sysStorageGet("sav/" + mFileNames[i]) ?: continue
            try {
                if (!SaveLoadGame.validate(game, data)) {
                    mText[i] = "存档损坏"
                    continue
                }
                mText[i] = format(getSceneNameAndHeads(data, mHeadImgs[i]))
            } catch (error: Throwable) {
                mHeadImgs[i].clear()
                mText[i] = "存档损坏"
            }
        }
    }

    private fun format(s: String): String {
        var tmp = s
        while (tmp.gbkBytes().size < mEmpty.gbkBytes().size)
            tmp += " "
        return tmp
    }

    private fun getSceneNameAndHeads(data: String, heads: ArrayList<ResImage>): String {
        val file = ObjectInputStream(null, hexDecode(data))
        val name =  file.readString()
        val actorNum =  file.readInt()
        for (i in 0 until actorNum) {
            heads.add(DatLib.getRes(DatLib.ResType.PIC, 1,  file.readInt()) as ResImage)
        }
        file.close()
        return name
    }

    override fun update(delta: Long) {}

    override fun draw(canvas: Canvas) {
        // 160×96 设备原生布局：ROM 背景图 + 头像 + 每槽一行文案。
        // （上游 H5 改屏时重设计过：25px 高的条目 ×5 在 96 高的屏幕上
        // 只能显示不到两行，头像/文本也被推到屏幕外。）
        mImgBg.draw(canvas, 1, 0, 0)
        for (i in 0 until saveSlotCount) {
            for (j in 0 until mHeadImgs[i].size) {
                val img = mHeadImgs[i][j]
                img.draw(canvas, 7, 8 + 20 * j, mTextPos[i][1] - 6)
            }
            TextRender.drawText(canvas, mText[i], mTextPos[i][0], mTextPos[i][1])
        }
        TextRender.drawSelText(canvas, mText[index], mTextPos[index][0], mTextPos[index][1])
    }

    override fun onKeyDown(key: Int) {
        if (key == Global.KEY_UP) {
            if (--index < 0) {
                index = saveSlotCount - 1
            }
        } else if (key == Global.KEY_DOWN) {
            if (++index >= saveSlotCount) {
                index = 0
            }
        }
    }

    private fun exit() {
        (0 until popDepth).forEach {
            popScreen()
        }
        callback?.invoke()
    }

    override fun onKeyUp(key: Int) {
        if (key == Global.KEY_CANCEL) {
            popScreen()
            callback?.invoke()
        } else if (key == Global.KEY_ENTER) {
            val file = File("sav/" + mFileNames[index])
            if (mOperate == Operate.LOAD) { // 加载存档
                if (!file.exists()) {
                    return
                }
                if (!loadGame()) {
                    showMessage("存档损坏或不兼容")
                    return
                }
                SaveLoadGame.startNewGame = false
                game.changeScreen(ScreenViewType.SCREEN_MAIN_GAME)
            } else { // 保存存档
                if (!file.exists()) {
                    saveAndExit(file)
                } else { // 询问是否覆盖存档
                    pushScreen(ScreenMessageBox(this, "覆盖原进度?",
                            object : ScreenMessageBox.OnOKClickListener {
                                override fun onOKClick() {
                                    saveAndExit(file)
                                }
                            }))
                }
            }
        }
    }

    private fun loadGame(): Boolean {
        // 选择期间其他标签页可能已修改槽位。校验和读取使用同一份数据。
        val data = sysStorageGet("sav/" + mFileNames[index]) ?: return false
        if (!SaveLoadGame.validate(game, data)) return false
        val ioIn = ObjectInputStream(null, hexDecode(data))
        if (!SaveLoadGame.read(game, ioIn))
            return false
        ScriptResources.read(ioIn)
        ioIn.close()
        return true
    }

    private fun saveAndExit(file: File) {
        try {
            val o = objectOutputOf(file)
            SaveLoadGame.write(game, o)
            ScriptResources.write(o)
            o.close()
        } catch (error: dynamic) {
            // 浏览器可能抛出 DOMException。写入失败时保留当前槽位和剧情回调。
            val message = if (error?.name == "QuotaExceededError") "存档失败，空间不足"
                          else "存档失败，请检查存储权限"
            pushScreen(SaveError(this, message))
            return
        }
        exit()
    }

    // 选槽操作在松键时触发。提示也要等到松键才关闭，避免同一次按键重试或退出。
    private class SaveError(override val parent: GameNode, val message: String) : BaseScreen {
        private var remaining = 2500L
        private var keyHeld = false
        override val isPopup = true

        override fun draw(canvas: Canvas) = Util.showMessage(canvas, message)

        override fun update(delta: Long) {
            remaining -= delta
            if (remaining <= 0 && !keyHeld) popScreen()
        }

        override fun onKeyDown(key: Int) { keyHeld = true }
        override fun onKeyUp(key: Int) { popScreen() }
    }
}
