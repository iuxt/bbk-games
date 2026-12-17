package fmj.combat.actions

import fmj.characters.FightingCharacter
import fmj.characters.Player
import fmj.config.GameSettings
import fmj.goods.GoodsDecorations
import fmj.combat.anim.Animation
import fmj.combat.anim.RaiseAnimation
import graphics.Canvas

class AwardAndPunishPostAction(attackers: Iterable<FightingCharacter>, beforeAction: Boolean = false): PostAction() {
    var animations: MutableList<Animation> = arrayListOf()
    init {
        for (attacker in attackers) {
            if (!attacker.isAlive) {
                continue
            }
            if (attacker is Player && (beforeAction || !GameSettings.useOriginalDamageFormula)) {
                attacker.backupStatus()
                val decs = if (beforeAction) emptyList() else attacker.equipmentsArray
                        .sliceArray(0..1)
                        .filterIsInstance<GoodsDecorations>()
                if (beforeAction || decs.isNotEmpty()) {
                    if (beforeAction) {
                        // GAM $3d20c 读取角色 +4/+5，两个饰品先合成一个无符号字节。
                        val hp = attacker.turnRecovery(true)
                        val mp = attacker.turnRecovery(false)
                        if (hp != 0) attacker.hp += hp
                        if (mp != 0) attacker.mp += mp
                    } else {
                        decs.forEach { it.affect(attacker) }
                    }
                    // hp/mp setter 钳制到上限，因此 hp - backup.hp 是实际
                    // 恢复量：满血/满真气不飘字，近满只飘实际值。
                    // （不用 diffToAnimation：deltaSinceBackup 是未钳制的
                    // 名义值，满血时仍会飘 "+N"。）
                    val hpDelta = attacker.hp - attacker.backup.hp
                    if (hpDelta != 0) {
                        animations.add(RaiseAnimation(attacker.combatX, attacker.combatTop, hpDelta, 0))
                    }
                    // 装饰品每回合回真气此前没有任何飘字（diff.mp 被丢弃）。
                    val mpDelta = attacker.mp - attacker.backup.mp
                    if (mpDelta != 0) {
                        animations.add(RaiseAnimation(attacker.combatX, attacker.combatTop, mpDelta, 0))
                    }
                }
            }

            if (!beforeAction && attacker.isPoisoned) {
                // GAM $3e1e4 先右移再扣血，剩余 1～3 点生命时本次毒伤为零。
                val damage = if (GameSettings.useOriginalDamageFormula) attacker.hp shr 2
                             else attacker.hp - (attacker.hp * 0.75).toInt()
                if (damage > 0) {
                    attacker.backupStatus()
                    attacker.hp -= damage
                    animations.add(attacker.diffToAnimation())
                }
            }
        }
    }

    override fun update(delta: Long): Boolean {
        if (animations.isEmpty())
            return false
        if (!animations.first().update(delta))
            animations.removeAt(0)
        return !animations.isEmpty()
    }

    override fun draw(canvas: Canvas) {
        if (animations.isEmpty())
            return
        animations.first().draw(canvas)
    }

}