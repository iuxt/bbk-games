package fmj.combat.actions

import fmj.characters.FightingCharacter
import fmj.characters.Monster

class MonsterTurn(val monster: Monster) : ActionNop(monster)

open class ActionNop(target: FightingCharacter): ActionSingleTarget(target, target) {
    override fun update(delta: Long): Boolean {
        return false
    }
}