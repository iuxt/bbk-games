package fmj.magic

import fmj.characters.BuffMan
import fmj.characters.FightingCharacter
import fmj.combat.actions.CalcDamage
import fmj.combat.CombatRules
import fmj.config.GameSettings
import kotlin.math.abs
import kotlin.math.max

/**
 * 01攻击型
 * @author Chen
 */
class MagicAttack : BaseMagic() {

    private var mHp: Int = 0//-8000~+8000，为正数时表示敌人损失生命的基数，为负数时表示从敌人身上吸取生命的基数
    private var mMp: Int = 0//-8000~+8000，为正数时表示敌人损失真气的基数，为负数时表示从敌人身上吸取真气的基数
    private var mDf: Int = 0//0~100，表示敌人的防御力减弱的百分比
    private var mAt: Int = 0//0~100，表示敌人的攻击力减弱的百分比
    private var mBuff: Int = 0//高四位 持续回合，低四位毒、乱、封、眠
    private var mSu: Int = 0//速 0~100，表示敌人的身法减慢的百分比

    private val buff: BuffMan
        get() {
            val atbuff = BuffMan.fromInt(mBuff)
            atbuff.buffs[FightingCharacter.maskToIndex(FightingCharacter.BUFF_MASK_FANG)].value = mDf
            atbuff.buffs[FightingCharacter.maskToIndex(FightingCharacter.BUFF_MASK_GONG)].value = mAt
            atbuff.buffs[FightingCharacter.maskToIndex(FightingCharacter.BUFF_MASK_SU)].value = mSu
            return atbuff
        }

    override fun setOtherData(buf: ByteArray, offset: Int) {
        mHp = get2BytesSInt(buf, offset + 0x12)
        mMp = get2BytesSInt(buf, offset + 0x14)
        mDf = buf[offset + 0x16].toInt() and 0xff
        mAt = buf[offset + 0x17].toInt() and 0xff
        mBuff = buf[offset + 0x18].toInt() and 0xff
        mSu = buf[offset + 0x19].toInt() and 0xff
    }

    override fun use(src: FightingCharacter, dst: FightingCharacter) = use(src, listOf(dst))

    fun use(src: FightingCharacter, dst: List<FightingCharacter>) {
        src.mp -= costMp
        applyAttack(src, dst)
    }

    fun useCoop(src: FightingCharacter, dst: List<FightingCharacter>) {
        src.payCoopCost(costMp)
        applyAttack(src, dst)
    }

    private fun applyAttack(src: FightingCharacter, dst: List<FightingCharacter>) {
        val original = GameSettings.useOriginalDamageFormula
        val effects = if (original) null else buff
        for (target in dst) {
            // 每个目标独立掷一次，命中、生命及真气的浮动共用该值。
            val guard = CombatRules.guarded(src, target)
            val roll = if (original) CalcDamage.magicRoll(target) else 0
            if (CalcDamage.missed(src, target, roll, magic = true)) {
                target.missed = true
                continue
            }

            if (original) {
                val hp = CalcDamage.magic(abs(mHp), src, target, roll, mp = false, guard = guard).coerceAtMost(target.hp)
                val mp = CalcDamage.magic(abs(mMp), src, target, roll, mp = true, guard = guard).coerceAtMost(target.mp)
                target.hp -= hp
                target.mp -= mp
                // 原程序对两个通道共用吸取标志。
                if (mHp < 0 || mMp < 0) {
                    src.hp = (src.hp + hp).coerceAtMost(src.maxHP)
                    src.mp += mp
                }
            } else {
                val add = max(src.lingli - target.lingli, 0).toDouble() / 100
                val rate = when {
                    target.level <= 8 -> 1
                    target.level <= 16 -> 2
                    else -> 3
                }
                val hp = if (mHp < 0) mHp * rate else mHp + (mHp * add).toInt()
                target.hp -= abs(hp)
                if (hp < 0) src.hp -= hp
                target.mp -= max(mMp + (mMp * add).toInt(), 0)
            }
            if (original) applySpellEffects(target) else target.beAttackedWithBuff(effects!!)
        }
    }

    // 1.3 GAM $20472/$20cfd 判定属性削弱，$20521/$20dac 另掷一次，
    // 毒、乱、封、眠共用后一次结果，再逐项检查免疫。
    private fun applySpellEffects(target: FightingCharacter) {
        val rounds = mBuff shr 4
        if ((mDf or mAt or mSu) != 0 && CombatRules.inflictsStatus(target.luck, CalcDamage.roll())) {
            val stats = BuffMan()
            fun set(mask: Int, amount: Int) {
                val effect = stats.buffs[FightingCharacter.maskToIndex(mask)]
                effect.value = amount
                effect.round = rounds
            }
            set(FightingCharacter.BUFF_MASK_FANG, mDf)
            set(FightingCharacter.BUFF_MASK_GONG, mAt)
            set(FightingCharacter.BUFF_MASK_SU, mSu)
            target.beAttackedWithBuff(stats, 0)
        }
        if (mBuff and 15 != 0 && CombatRules.inflictsStatus(target.luck, CalcDamage.roll())) {
            target.beAttackedWithBuff(BuffMan.fromInt(mBuff), 0)
        }
    }
}
