package fmj.gamemenu

import fmj.Global
import fmj.characters.Player
import fmj.graphics.TextRender
import fmj.magic.MagicRestore
import fmj.scene.ScreenMainGame
import fmj.views.BaseScreen
import fmj.views.GameNode

import graphics.Canvas
import graphics.Rect

class ScreenUseMagic(override val parent: GameNode,
                     private val mMagic: MagicRestore,
                     private var mScr: Player) : BaseScreen {

    private var mCurPage = 0
    private var mCurActor = 0

    override fun update(delta: Long) {}

    override fun draw(canvas: Canvas) {
        canvas.drawColor(Global.COLOR_WHITE)
        TextRender.drawText(canvas, mMagic.magicName, 0, sNameRect)
        val actor = game.playerList[mCurActor]
        actor.drawState(canvas, mCurPage)
        actor.drawHead(canvas, 5, 60)
    }

    override fun onKeyDown(key: Int) {
        if (key == Global.KEY_RIGHT && mCurActor < game.playerList.size - 1) {
            ++mCurActor
        } else if (key == Global.KEY_LEFT && mCurActor > 0) {
            --mCurActor
        } else if (key == Global.KEY_PAGEDOWN || key == Global.KEY_PAGEUP) {
            mCurPage = 1 - mCurPage
        }
    }

    override fun onKeyUp(key: Int) {
        if (key == Global.KEY_CANCEL) {
            popScreen()
        } else if (key == Global.KEY_ENTER) {
            if (mMagic.isForAll) {
                // GAM $36614 遍历所有队员，返回 $35ed0 后只扣一次真气。
                if (mScr.mp < mMagic.costMp) return
                mScr.mp -= mMagic.costMp
                game.playerList.forEach { mMagic.applyEffect(mScr, it) }
            } else {
                mMagic.use(mScr, game.playerList[mCurActor])
            }
            popScreen()
        }
    }

    companion object {

        private val sNameRect = Rect(4, 4, 37, 96)
    }

}
