package fmj.goods

import fmj.characters.FightingCharacter
import fmj.characters.Player
import fmj.lib.DatLib
import fmj.magic.MagicAttack

/**
 * 06饰品类
 * @author Chen
 */
class GoodsDecorations : GoodsEquipment() {

    var mMp: Int = 0 // 表示战斗时，每回合恢复或扣除多少真气
        private set
    var mHp: Int = 0 // 表示战斗时，每回合恢复或扣除多少生命
        private set
    var magicIndex: Int = 0
        private set

    val coopMagic: MagicAttack?
        get() = if (magicIndex > 0) {
            val res = DatLib.getRes(DatLib.ResType.MRS, 1, magicIndex, true)
            if (res is MagicAttack) res else null
        } else {
            null
        }

    override fun setOtherData(buf: ByteArray, offset: Int) {
        mMp = get1ByteSInt(buf, offset + 0x16)
        mHp = get1ByteSInt(buf, offset + 0x17)
        readCombatStats(buf, offset)
        mlingli = get1ByteSInt(buf, offset + 0x1a)
        mSpeed = get1ByteSInt(buf, offset + 0x1b)
        magicIndex = buf[offset + 0x1c].toInt() and 0xff
        mLuck = get1ByteSInt(buf, offset + 0x1d)
    }

    override fun putOn(p: Player) {
        if (!canPlayerUse(p.index)) return
        super.putOn(p)
        p.coopMagicIndex = magicIndex
    }

    override fun takeOff(p: Player) {
        super.takeOff(p)
        p.coopMagicIndex = 0
    }

    override fun affect(fighter: FightingCharacter) {
        fighter.hp += mHp
        fighter.mp += mMp
    }
}
