package fmj.combat.actions

import fmj.characters.FightingCharacter
import fmj.characters.Monster

abstract class ActionSingleTarget(attacker: FightingCharacter,
                                  protected var mTarget: FightingCharacter) : Action() {

    internal val target get() = mTarget

    override val isTargetAlive: Boolean
        get() = mTarget.isAlive

    override val isSingleTarget: Boolean
        get() = true

    init {
        mAttacker = attacker
    }

    override fun postExecute() {
        mTarget.isVisiable = mTarget.isAlive
    }

    override fun targetIsMonster(): Boolean {
        return mTarget is Monster
    }

    fun setTarget(fc: FightingCharacter) {
        mTarget = fc
    }
}
