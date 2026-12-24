package fmj.combat.actions

import fmj.characters.FightingCharacter
import fmj.characters.Player
import fmj.config.GameSettings
import fmj.goods.BaseGoods
import fmj.goods.Throwable
import fmj.lib.ResSrs

import graphics.Canvas

class ActionThrowItemAll(attacker: FightingCharacter,
                         targets: List<FightingCharacter>, internal var weapon: Throwable) : ActionMultiTarget(attacker, targets) {

    private var mState = 1

    private var mAni: ResSrs = ResSrs()
    
    private var ox: Int = 0
    private var oy: Int = 0

    override fun preproccess() {
        val attacker = mAttacker?:return
        mTargets.forEach { it.backupStatus() }

        ox = attacker.combatX
        oy = attacker.combatY
        mAni = weapon.ani
        // GAM $409aa 总是查询敌方阵位，即使暗器特效编号大于 200。
        mAni.startSpell(castByPlayer = false, targetsPlayers = false, slot = null)
        if (weapon.affectHp < 0) attacker.backupStatus()
        // $40f2e 有附加状态时遍历三槽，缺位或已倒下的目标只消耗判定。
        val rollStatus = GameSettings.useOriginalDamageFormula && (weapon.buff.mask() and 15) != 0
        mTargets.forEach {
            if (it.isAlive) {
                weapon.attack(attacker, it)
            } else if (rollStatus) {
                CalcDamage.roll()
            }
        }
        if (rollStatus) for (i in mTargets.size until 3) CalcDamage.roll()
        mRaiseAnimations.addAll(mTargets.map { it.diffToAnimation() })
        if (weapon.affectHp < 0) mRaiseAnimations.add(attacker.diffToAnimation())
    }

    override fun update(delta: Long): Boolean {
        super.update(delta)
        when (mState) {
            STATE_PRE -> if (mCurrentFrame < 10) {
                if (mAttacker is Player) {
                    (mAttacker as Player).fightingSprite!!.currentFrame = mCurrentFrame * 3 / 10 + 6
                } else {
                    mAttacker!!.setCombatPos(ox + 2, oy + 2)
                }
            } else {
                mState = STATE_ANI
            }

            STATE_ANI -> if (!mAni.update(delta)) {
                mState = STATE_AFT
                if (mAttacker is Player) {
                    (mAttacker as Player).setFrameByState()
                } else {
                    mAttacker!!.fightingSprite!!.move(-2, -2)
                }
                startHitReaction(mTargets)
            }

            STATE_AFT -> return updateRaiseAnimation(delta)
        }
        return true
    }

    override fun draw(canvas: Canvas) {
        if (mState == STATE_ANI) {
            mAni.drawNativeSpell(canvas)
        } else if (mState == STATE_AFT) {
            drawRaiseAnimation(canvas)
        }
    }

    override fun cancel() {
        Player.sGoodsList.addGoods(weapon as BaseGoods)
    }

    companion object {

        private val STATE_PRE = 1 // 起手动画
        private val STATE_ANI = 2 // 魔法动画
        private val STATE_AFT = 3 // 伤害动画
    }

}
