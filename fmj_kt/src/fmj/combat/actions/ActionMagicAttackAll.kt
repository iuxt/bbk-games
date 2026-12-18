package fmj.combat.actions

import fmj.characters.FightingCharacter
import fmj.characters.Monster
import fmj.characters.Player
import fmj.combat.Combat
import fmj.config.GameSettings
import fmj.lib.ResSrs
import fmj.magic.MagicAttack

import graphics.Canvas

class ActionMagicAttackAll(attacker: FightingCharacter,
                           targets: List<FightingCharacter>, internal val magic: MagicAttack
) : ActionMultiTarget(attacker, targets) {

    private var mState = 1

    private var mAni: ResSrs? = null
    private var nativeAnimation = false
    
    // 动画显示位置
    private var mAnix: Int = 0
    private var mAniy: Int = 0

    private var ox: Int = 0
    private var oy: Int = 0

    override val isMagic = true

    override fun preproccess() {
        val attacker = mAttacker?:return
        println("ActionMagicAttackAll: 准备执行群体攻击，施术者: ${attacker.name}, 目标数量: ${mTargets.size}")
        attacker.backupStatus()
        mTargets.forEach { 
            println("  目标: ${it.name} at (${it.combatX}, ${it.combatY}), isPlayer=${it is Player}")
            it.backupStatus() 
        }

        ox = attacker.combatX
        oy = attacker.combatY
        mAni = magic.magicAni
        nativeAnimation = magic.usesNativeAnimation
        if (nativeAnimation) {
            mAni?.startNativeSpell(mTargets.firstOrNull() is Player, null)
        } else {
            mAni?.start()
            mAni?.setIteratorNum(2)
            setFormationAnchor()
        }

        // 结算前截取活着的目标，保留本次击杀的飘字。
        val aliveTargets = mTargets.filter { it.isAlive }
        // 怪物群攻在伤害前按原阵位取自动防御随机数，不能提前压缩掉倒下的角色。
        if (attacker is Monster && GameSettings.useOriginalDamageFormula) magic.use(attacker, mTargets)
        else magic.use(attacker, aliveTargets)

        mRaiseAnimations.add(attacker.diffToAnimation())
        mRaiseAnimations.addAll(aliveTargets.map { it.diffToAnimation() })
    }

    private fun setFormationAnchor() {
        var sumW = 0
        var sumH = 0
        var sampled = 0
        mTargets.forEach {
            val fs = it.fightingSprite
            if (fs != null) {
                sumW += fs.width
                sumH += fs.height
                sampled++
            }
        }
        if (sampled > 0 && mTargets.isNotEmpty()) {
            val slots: dynamic = if (mTargets[0] is Player) Combat.sPlayerPos else Monster.arr
            val width = sumW / sampled
            val height = sumH / sampled
            val center = js("typeof window.BBKSrsAnchor !== 'undefined'" +
                    " ? window.BBKSrsAnchor.formationCenter(slots, width, height) : null")
            if (center != null) {
                mAnix = center.x
                mAniy = center.y
            } else {
                val firstTarget = mTargets[0]
                mAnix = firstTarget.combatX
                mAniy = firstTarget.combatY - (firstTarget.fightingSprite?.height ?: 16) / 2
            }
            println("ActionMagicAttackAll: 动画位置计算完成（目标阵营中心） -> ($mAnix, $mAniy)")
        }

    }

    override fun update(delta: Long): Boolean {
        super.update(delta)
        when (mState) {
            STATE_PRE -> if (mCurrentFrame < 10) {
                if (mAttacker is Player) {
                    mAttacker!!.fightingSprite!!.currentFrame = mCurrentFrame * 3 / 10 + 6
                } else {
                    mAttacker!!.setCombatPos(ox + 2, oy + 2)
                }
            } else {
                mState = STATE_ANI
            }

            STATE_ANI -> if (mAni?.let { if (nativeAnimation) it.updateNativeSpell(delta) else it.update(delta) } != true) {
                mState = STATE_AFT
                if (mAttacker is Player) {
                    (mAttacker as Player).setFrameByState()
                } else {
                    mAttacker!!.fightingSprite!!.move(-2, -2)
                }
                if (mTargets[0] is Player) {
                    for (fc in mTargets) {
                        fc.fightingSprite!!.currentFrame = 10
                    }
                } else {
                    for (fc in mTargets) {
                        fc.fightingSprite!!.move(2, 2)
                    }
                }
            }

            STATE_AFT -> if (!updateRaiseAnimation(delta)) {
                if (mTargets[0] is Player) {
                    for (fc in mTargets) {
                        (fc as Player).setFrameByState()
                    }
                } else {
                    for (fc in mTargets) {
                        fc.fightingSprite!!.move(-2, -2)
                    }
                }
                return false
            }
        }
        return true
    }

    override fun draw(canvas: Canvas) {
        super.draw(canvas)
        if (mState == STATE_ANI) {
            if (nativeAnimation) mAni?.drawNativeSpell(canvas)
            else mAni?.drawAtTarget(canvas, mAnix, mAniy)
        } else if (mState == STATE_AFT) {
            drawRaiseAnimation(canvas)
        }
    }

    override fun rollbackToPhysical(): Action {
        val attacker = mAttacker!!
        return if (attacker.hasAtbuff(FightingCharacter.BUFF_MASK_ALL))
            ActionPhysicalAttackAll(attacker, mTargets)
        else
            ActionPhysicalAttackOne(attacker, mTargets[0])
    }

    companion object {

        private val STATE_PRE = 1 // 起手动画
        private val STATE_ANI = 2 // 魔法动画
        private val STATE_AFT = 3 // 伤害动画
    }

}
