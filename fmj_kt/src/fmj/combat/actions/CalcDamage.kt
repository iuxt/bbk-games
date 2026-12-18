package fmj.combat.actions

import fmj.characters.FightingCharacter
import fmj.characters.Player
import fmj.characters.Monster
import fmj.config.GameSettings
import fmj.combat.CombatRandom
import fmj.lib.CombatVersion
import fmj.lib.DatLib
import java.Random
import kotlin.math.max

object CalcDamage {
    private val random = Random()
    private val version get() = DatLib.instance.combatVersion

    fun roll(): Int = CombatRandom.next()

    private val checkMiss: Boolean
        get() = when (version) {
            CombatVersion.PERFECT, CombatVersion.FIXED_MISS -> true
            CombatVersion.V13, CombatVersion.FINAL, CombatVersion.FINAL_127 -> GameSettings.allowMiss
            else -> false
        }

    // $42714 关闭闪避时跳过取数。1.3 的 $29d17 在同一个栈地址写过
    // 怪物动作表指针，$429e8 的伤害浮动仍会读到它。独立计算的调用帧为零。
    fun magicRoll(src: FightingCharacter, target: FightingCharacter): Int {
        if (target !is Player || version.legacy || checkMiss) return roll()
        if (version == CombatVersion.V13 && src is Monster && src.battleSlot in 0..2)
            return 0x8729 + 6 * src.battleSlot
        return 0
    }

    fun missed(src: FightingCharacter, dst: FightingCharacter, roll: Int, magic: Boolean): Boolean {
        if (!GameSettings.useOriginalDamageFormula) {
            if (!GameSettings.allowMiss) return false
            val speed = src.computedSpeed + (if (src is Player) 50 else 0) -
                dst.computedSpeed - (if (dst is Player) 50 else 0)
            return random.nextInt(200) >= (if (speed > 0) speed else 10)
        }
        if (!checkMiss) return false
        val bonus = if (magic) 20 else 50
        fun speed(actor: FightingCharacter, extra: Int): Int {
            val value = actor.computedSpeed + extra
            return if (GameSettings.extendedStats && actor is Player) value else value and 255
        }
        val gap = speed(dst, bonus) - speed(src, 0)
        if (magic || version == CombatVersion.PERFECT) return roll % 100 < gap
        val threshold = if (gap > 0) gap else 10
        return roll % 200 < threshold
    }

    fun physical(attack: Int, dst: FightingCharacter, roll: Int, guard: Boolean): Int {
        val defense = dst.computedDefend
        if (!GameSettings.useOriginalDamageFormula) {
            return max(attack - defense, 1) + random.nextInt(10)
        }
        val divisor = defense shr 3
        val damage = when {
            dst !is Player -> attack / max(1, divisor) + roll % ((attack shr 2).takeIf { it > 0 } ?: 10)
            !version.legacy -> attack / (divisor + 1) + roll % ((attack shr 4) + 1)
            else -> {
                // 旧版直接调用固件除法。除数为零时，非零被除数得到
                // $ffff，余数寄存器保留上次除法的值。
                val base = if (divisor > 0) attack / divisor else if (attack == 0) 0 else 65535
                val extra = when {
                    roll == 0 -> 0
                    attack >= 16 -> roll % (attack shr 4)
                    divisor > 0 -> attack % divisor
                    else -> 0
                }
                base + extra
            }
        } and 65535
        return if (guard) damage shr 1 else damage
    }

    // 每一步均写回 16 位，下一步基于新值计算。怪物扣玩家真气时先减怪物灵力再加玩家灵力。
    fun magic(base: Int, src: FightingCharacter, dst: FightingCharacter, roll: Int, mp: Boolean, guard: Boolean): Int {
        val rules = version
        if (base == 0) return 0
        // 超过 99 的玩家灵力可能使减伤大于原伤害，按无符号数回绕会反而秒杀。
        val wide = GameSettings.extendedStats &&
            ((src is Player && src.lingli > 99) || (dst is Player && dst.lingli > 99))
        fun spirit(value: Int, stat: Int) = when {
            !rules.legacy -> stat * (value shr rules.spiritShift)
            wide -> value * stat / 100
            else -> ((value * stat) and 65535) / 100
        }
        fun word(value: Int) = if (wide) value.coerceIn(0, 65535) else value and 65535

        var n = base
        var previous = 0
        if (mp && dst is Player) {
            n = word(n - spirit(n, src.lingli))
            n = word(n + spirit(n, dst.lingli))
        } else {
            n = word(n + spirit(n, src.lingli))
            previous = if (rules.legacy) ((n * dst.lingli) and 65535) % 100 else n
            n = word(n - spirit(n, dst.lingli))
        }
        if (wide && n == 0) return 0
        // 灵力恰好抵消时，固件取模的零除分支沿用上一步的寄存器。
        val remainder = if (n > 0) roll % n else if (roll != 0) previous else 0
        n = word(n + (remainder shr 4))
        return if (!mp && guard) n - (n shr 2) else n
    }
}
