package fmj.goods

import fmj.characters.Player
import fmj.characters.health
import fmj.config.GameSettings
import fmj.lib.CombatVersion
import fmj.lib.DatLib

/**
 * 11仙药类
 * 永久性改变人物属性
 * @author Chen
 */
class GoodsMedicineChg4Ever : BaseGoods(), IEatMedicine {

    private var mMpMax: Int = 0
    private var mHpMax: Int = 0
    private var mdf: Int = 0
    private var mat: Int = 0
    private var mling: Int = 0
    private var mSpeed: Int = 0
    private var cures = 0
    private var mLuck: Int = 0

    override fun setOtherData(buf: ByteArray, offset: Int) {
        mMpMax = get1ByteSInt(buf, offset + 0x16)
        mHpMax = get1ByteSInt(buf, offset + 0x17)
        mdf = get1ByteSInt(buf, offset + 0x18)
        mat = get1ByteSInt(buf, offset + 0x19)
        cures = buf[offset + 0x1c].toInt() and 15
        mling = get1ByteSInt(buf, offset + 0x1a)
        mSpeed = get1ByteSInt(buf, offset + 0x1b)
        mLuck = get1ByteSInt(buf, offset + 0x1d)
    }

    override fun eat(player: Player) {
        val native = GameSettings.useOriginalDamageFormula
        val version = DatLib.instance.combatVersion
        // 老版和完美版按字段位宽回绕，1.3 等版本先将负值归零。
        val wrap = version.legacy || version == CombatVersion.PERFECT
        fun change(total: Int, visible: Int, delta: Int, mask: Int): Int {
            if (mask == 255 && GameSettings.extendedStats) return Player.changeStat(total, delta)
            if (!native) return total + delta
            val next = visible + delta
            if (next in 0..mask) return total + delta
            val limit = if (mask == 255) player.playerStatLimit else player.playerCombatLimit
            return if (wrap) (next and mask).coerceAtMost(limit) else next.coerceIn(0, limit)
        }
        player.totalMaxMP = change(player.totalMaxMP, player.maxMP, mMpMax, 65535)
        player.totalMaxHP = change(player.totalMaxHP, player.maxHP, mHpMax, 65535)
        player.totalDefend = change(player.totalDefend, player.defend, mdf, 65535)
        player.totalAttack = change(player.totalAttack, player.attack, mat, 65535)
        player.totalLingli = change(player.totalLingli, player.lingli, mling, 255)
        player.totalSpeed = change(player.totalSpeed, player.speed, mSpeed, 255)
        player.totalLuck = change(player.totalLuck, player.luck, mLuck, 255)

        if (native) {
            player.totalMaxHP = player.totalMaxHP.coerceIn(0, player.resourceLimit(player.maxHP))
            player.totalMaxMP = player.totalMaxMP.coerceIn(0, player.resourceLimit(player.maxMP))
        }
        // 应用到实际属性（受限制）
        player.maxMP = player.totalMaxMP
        player.maxHP = player.totalMaxHP
        player.refreshCombatStats()
        player.refreshSecondaryStats()
        if (native) {
            if (player.mp > player.maxMP) player.mp = player.maxMP
            health(cures, player.debuff)
        }
    }
}
