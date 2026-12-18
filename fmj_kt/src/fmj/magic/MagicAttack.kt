package fmj.magic

import fmj.characters.BuffMan
import fmj.characters.FightingCharacter
import fmj.characters.Player
import fmj.characters.Monster
import fmj.combat.actions.CalcDamage
import fmj.combat.CombatRules
import fmj.config.GameSettings
import fmj.lib.CombatVersion
import fmj.lib.DatLib
import kotlin.math.abs
import kotlin.math.max

/**
 * 01攻击型
 * @author Chen
 */
class MagicAttack : BaseMagic() {
    internal val usesNativeAnimation: Boolean
        get() = GameSettings.useOriginalDamageFormula && DatLib.instance.combatVersion == CombatVersion.V13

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

    fun useSingle(src: FightingCharacter, target: FightingCharacter, opponents: List<FightingCharacter>) {
        if (!GameSettings.useOriginalDamageFormula || target !in opponents) {
            use(src, target)
            return
        }
        src.mp -= costMp
        applyNative(src, opponents, target)
    }

    fun useCoop(src: FightingCharacter, opponents: List<FightingCharacter>, single: FightingCharacter?) {
        src.payCoopCost(costMp)
        applyNative(src, opponents, single)
    }

    private fun applyAttack(src: FightingCharacter, dst: List<FightingCharacter>) {
        if (GameSettings.useOriginalDamageFormula) {
            applyNative(src, dst, null)
            return
        }
        val effects = buff
        for (target in dst) {
            if (CalcDamage.missed(src, target, 0, magic = true)) {
                target.missed = true
                continue
            }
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
            target.beAttackedWithBuff(effects)
        }
    }

    // GAM $3eca9 / $42399 先按阵位计算两组伤害，之后才写回目标并判定状态。
    private fun applyNative(src: FightingCharacter, slots: List<FightingCharacter>, single: FightingCharacter?) {
        val hp = IntArray(slots.size)
        val mp = IntArray(slots.size)
        val missed = BooleanArray(slots.size)
        val guardTarget = if (isForAll) null else single ?: slots.singleOrNull()
        val guards = if (src is Monster) CombatRules.spellGuards(src, slots, guardTarget) else null
        for ((i, target) in slots.withIndex()) {
            if (!target.isAlive) continue
            val guard = guards?.get(i) ?: false
            val roll = CalcDamage.magicRoll(src, target)
            missed[i] = CalcDamage.missed(src, target, roll, magic = true)
            if (missed[i]) {
                if (mHp != 0) hp[i] = 65535
                if (mMp != 0) mp[i] = 65535
            } else {
                hp[i] = CalcDamage.magic(abs(mHp), src, target, roll, mp = false, guard = guard).coerceAtMost(target.hp)
                mp[i] = CalcDamage.magic(abs(mMp), src, target, roll, mp = true, guard = guard).coerceAtMost(target.mp)
            }
        }
        // $25286 / $25d32 单体指令将选中槽的数字复制到首槽供显示。
        // 后续吸取也会读取这两组数，未选中的目标自身不扣血。
        if (single != null && slots.firstOrNull()?.isAlive == true) {
            val index = slots.indexOf(single)
            if (index < 0) return
            hp[0] = hp[index]
            mp[0] = mp[index]
        }
        for ((i, target) in slots.withIndex()) {
            if (!target.isAlive || (single != null && target !== single)) continue
            if (missed[i]) {
                target.missed = true
                hp[i] = 0
                mp[i] = 0
            } else {
                target.hp -= hp[i]
                target.mp -= mp[i]
            }
            // $25656 / $260f9 闪避只清除伤害，附加状态仍独立判定。
            applySpellEffects(target)
            // $210f4 法术写回时同时检查怪物智力上限，影响下一次选招。
            if (target is Monster) target.mIQ = minOf(target.mIQ, DatLib.instance.combatVersion.statLimit)
        }
        if (mHp >= 0 && mMp >= 0) return
        // $3f62b 玩家吸取按怪物槽累计。$42dac 怪物吸取检查扣血后的角色生命。
        var gainedHP = 0
        var gainedMP = 0
        for ((i, target) in slots.withIndex()) {
            if (target is Player && !target.isAlive) continue
            gainedHP += hp[i]
            gainedMP += mp[i]
        }
        src.hp = ((src.hp + gainedHP) and 65535).coerceAtMost(src.maxHP)
        src.mp = (src.mp + gainedMP) and 65535
        if (src is Monster) src.mIQ = minOf(src.mIQ, DatLib.instance.combatVersion.statLimit)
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
