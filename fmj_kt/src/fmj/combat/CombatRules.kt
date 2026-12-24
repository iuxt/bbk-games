package fmj.combat

import fmj.characters.Monster
import fmj.characters.Player
import fmj.characters.FightingCharacter
import fmj.combat.actions.CalcDamage
import fmj.config.GameSettings
import fmj.magic.BaseMagic

object CombatRules {
    // GAM $277dd：每次敌方行动前检查，自动防御只对本次攻击生效。
    fun guarded(src: FightingCharacter, dst: FightingCharacter): Boolean =
        GameSettings.useOriginalDamageFormula && src is Monster && dst is Player &&
            (dst.isDefending || (!dst.isConfusing && !dst.isSleeping && CalcDamage.roll() % 100 > 90))

    // $2774b 单体只为选中者判定自动防御。群体先走完三个判定，空槽也会取数。
    fun spellGuards(src: Monster, slots: List<FightingCharacter>, single: FightingCharacter?): BooleanArray {
        val guards = BooleanArray(slots.size)
        for ((i, target) in slots.withIndex()) {
            if (single != null && target !== single) {
                // $42dac 单体吸血也累计其他阵位的数值，保留主动防御，不额外取数。
                guards[i] = target.isDefending
                continue
            }
            // $433b3 倒下后清除混乱、睡眠，后续群攻仍检查这个阵位。
            if (!target.isAlive && !target.isDefending) CalcDamage.roll()
            else guards[i] = guarded(src, target)
        }
        if (single == null) for (i in slots.size until 3) CalcDamage.roll()
        return guards
    }

    // GAM $43153：物理攻击、投掷和法术附加异常状态的吉运判定。
    fun inflictsStatus(luck: Int, roll: Int): Boolean = roll % 90 > minOf(luck, 60)

    // GAM $2475f：先从完整已学列表选定，再检查真气。不能预先过滤或重抽。
    fun monsterMagic(monster: Monster, choice: Int): BaseMagic? {
        if (monster.isSealed || choice < ((100 - monster.mIQ) and 255)) return null
        val chain = monster.magicChain ?: return null
        val count = minOf(chain.learnNum, chain.getMagicCount())
        if (count <= 0) return null
        return chain.getMagic(choice % count)?.takeIf { it.costMp <= monster.mp }
    }

    // GAM $3d033：同一个随机数分别按双方的幸运、身法取模。平手逃跑失败。
    fun canEscape(player: Player, monster: Monster, roll: Int): Boolean {
        fun score(actor: FightingCharacter): Int {
            val sum = roll % (actor.luck + 1) + roll % (actor.speed + 1)
            return if (GameSettings.extendedStats && actor is Player) sum else sum and 255
        }
        return score(player) > score(monster)
    }

    // GAM $435d3：队首与怪物分别取模，再排除四的倍数。
    fun dropsLoot(leaderLuck: Int, monsterLuck: Int, slot: Int, roll: Int): Boolean {
        if (roll % 4 == 0) return false
        // 幸运为零时固件保留上次余数。第一次取模前寄存器指向怪物属性块。
        val player = if (leaderLuck == 0) 0x38 + slot * 0x33 else roll % leaderLuck
        val monster = if (monsterLuck == 0) player else roll % monsterLuck
        return player + 1 > monster
    }

    // 原机百分比乘法只保留低 16 位。增强模式下 9999 × 100 必须先除再截断。
    fun recoveryAmount(target: FightingCharacter, amount: Int, percent: Int): Int {
        val product = amount * percent
        return if (target is Player && GameSettings.enableEnhancedLimits) product / 100
            else (product and 65535) / 100
    }

    // GAM $2c065：全队共享百分比，倒下的角色只恢复到 1 点生命。
    fun recover(player: Player, percent: Int) {
        if (!player.isAlive) {
            player.hp = 1
            return
        }
        player.hp += recoveryAmount(player, player.maxHP - player.hp, percent)
        if (player.mp < player.maxMP) player.mp += recoveryAmount(player, player.maxMP - player.mp, percent)
    }
}
