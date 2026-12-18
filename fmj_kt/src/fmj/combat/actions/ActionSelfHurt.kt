package fmj.combat.actions

import fmj.characters.FightingCharacter
import fmj.characters.Player
import fmj.config.GameSettings
import graphics.Canvas

class ActionSelfHurt(target: FightingCharacter): ActionSingleTarget(target, target) {
    enum class State {Acting, Hurting}
    private var state = State.Acting

    private var ox = target.combatX
    private var oy = target.combatY

    override fun preproccess() {
        val target = mTarget

        target.backupStatus()
        if (GameSettings.useOriginalDamageFormula) {
            // $3daa7 混乱自伤仅取一次随机数，无闪避、自动防御或武器附加状态。
            val player = target is Player
            val power = target.computedAttack
            val base = power / ((target.computedDefend shr (if (player) 2 else 3)) + 1)
            val extra = CalcDamage.roll() % ((power shr (if (player) 4 else 2)) + 1)
            target.hp -= (base + extra) and 65535
        } else target.attack(target, allowMiss = false)
        mRaiseAnimations.add(target.diffToAnimation())
    }

    override fun update(delta: Long): Boolean {
        super.update(delta)
        when (state) {
            State.Acting -> if (mCurrentFrame < 10) {
                mTarget.setCombatPos(ox + 2, oy + 2)
            } else {
                mTarget.setCombatPos(ox, oy)
                state = State.Hurting
                startHitReaction(listOf(mTarget))
            }
            State.Hurting -> return updateRaiseAnimation(delta)
        }
        return true
    }

    override fun draw(canvas: Canvas) {
        if (state == State.Hurting) {
            drawRaiseAnimation(canvas)
        }
    }
}