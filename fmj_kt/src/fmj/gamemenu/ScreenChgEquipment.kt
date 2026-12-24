package fmj.gamemenu

import fmj.Global
import fmj.characters.Player
import fmj.goods.BaseGoods
import fmj.goods.GoodsEquipment
import fmj.graphics.Util
import fmj.views.BaseScreen
import fmj.views.GameNode
import graphics.Canvas

class ScreenChgEquipment(
        override val parent: GameNode,
        private val mActor: Player,
        goods: GoodsEquipment,
        private val itemIndex: Int
) : BaseScreen {

    companion object {
        fun open(parent: GameNode, actor: Player, goods: BaseGoods, slot: Int? = null, closeSelection: Boolean = false) {
            // 穿戴列表是快照，选择时和结算时都需要确认背包里还有一件。
            if (Player.sGoodsList.getGoodsNum(goods.type, goods.index) < 1) {
                parent.showMessage("没有该装备!", 1000)
                return
            }
            val target = actor.equipmentSlot(goods.type, goods.index, slot)
            if (target == null) {
                parent.showMessage("已装备!", 1000)
                return
            }
            if (closeSelection) parent.popScreen()
            parent.pushScreen(ScreenChgEquipment(parent, actor, goods as GoodsEquipment, target))
        }
    }

    private var mGoods: Array<GoodsEquipment>
    private var mSelIndex: Int = 0

    private var mPage = 0

    // 预览先脱旧装备再穿新装备，每次按预览前的生命、真气和最终上限结算。
    private val originalMaxHP = mActor.maxHP
    private val originalHP = mActor.hp
    private val originalMaxMP = mActor.maxMP
    private val originalMP = mActor.mp
    private val originalCoopMagic = mActor.coopMagicIndex

    private fun updateResources() {
        mActor.adjustEquipmentHp(originalMaxHP, originalHP)
        mActor.adjustEquipmentMp(originalMaxMP, originalMP)
    }

    init {
        val currentEquip = mActor.equipmentsArray[itemIndex]
        if (currentEquip == null) {
            mGoods = arrayOf(goods)
            mSelIndex = 0
        } else {
            mGoods = arrayOf(currentEquip, goods)
            mSelIndex = 1
            // 没有空间，脱掉当前装备的
            mActor.takeOff(goods.type, itemIndex)
        }
        mActor.putOn(goods, itemIndex)
        updateResources()
    }

    override fun update(delta: Long) {}

    override fun draw(canvas: Canvas) {
        canvas.drawColor(Global.COLOR_WHITE)
        mActor.drawState(canvas, mPage)
        mActor.drawHead(canvas, 5, 60)
        mGoods.forEachIndexed { i, equipment ->
            equipment.draw(canvas, 8, 2 + 32 * i)
        }
        Util.drawTriangleCursor(canvas, 1, 10 + 32 * mSelIndex)
    }

    override fun onKeyDown(key: Int) {
        fun step(x: Int) {
            mActor.takeOff(mGoods[mSelIndex].type, itemIndex)
            mSelIndex += x
            mActor.putOn(mGoods[mSelIndex], itemIndex)
            updateResources()
        }
        if (key == Global.KEY_UP && mSelIndex > 0) {
            step(-1)
        } else if (key == Global.KEY_DOWN && mSelIndex < mGoods.size - 1) {
            step(1)
        } else if (key == Global.KEY_PAGEDOWN || key == Global.KEY_PAGEUP) {
            mPage = 1 - mPage
        }
    }

    private fun undoPreview() {
        mActor.takeOff(mGoods[0].type, itemIndex)
        if (mGoods.size > 1) mActor.putOn(mGoods[0], itemIndex)
        // 脱下任一饰品会清空合击法术，取消时还原预览前的值。
        mActor.coopMagicIndex = originalCoopMagic
        updateResources()
    }

    override fun onKeyUp(key: Int) {
        if (key == Global.KEY_CANCEL) {
            undoPreview()
        } else if (key == Global.KEY_ENTER) {
            if (mSelIndex == mGoods.lastIndex) {
                val goods = mGoods.last()
                if (!Player.sGoodsList.deleteGoods(goods.type, goods.index)) {
                    // 预览期间库存耗尽，不能把旧装备再放回背包。
                    undoPreview()
                } else if (mGoods.size > 1) {
                    Player.sGoodsList.addGoods(mGoods[0].type, mGoods[0].index)
                }
            } else {
                mActor.coopMagicIndex = originalCoopMagic
            }
        } else return
        popScreen()
    }
}
