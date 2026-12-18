package fmj.combat.actions

import fmj.characters.FightingCharacter
import fmj.characters.Player
import fmj.config.GameSettings
import fmj.magic.BaseMagic
import fmj.combat.anim.Animation
import graphics.Canvas

abstract class Action {

    /** 动作的发起者 */
    var mAttacker: FightingCharacter? = null
        protected set

    private var mTimeCnt: Long = 0
    protected var mCurrentFrame = 0
    protected var mRaiseAnimations: MutableList<Animation> = arrayListOf()


    /**
     *
     * @return 动作发起者的身法
     */
    open val priority: Int
        get() {
            val speed = mAttacker!!.computedSpeed
            if (!GameSettings.useOriginalDamageFormula) return speed
            val fast = mAttacker is Player && when (this) {
                is ActionMagicHelpOne -> magic.type in 3..4
                is ActionMagicHelpAll -> magic.type in 3..4
                is ActionUseItemOne -> goods.type in 9..10
                is ActionUseItemAll -> goods.type in 9..10
                else -> false
            }
            val priority = if (fast) speed + (speed shr 1) else speed
            // 高身法叠加加速或回复指令后可超过一个字节。
            return if (GameSettings.extendedStats && mAttacker is Player) priority else priority and 255
        }

    open val isAttackerActionable: Boolean
        get() = mAttacker!!.isAlive && !isAttackerSleep

    open val isAttackerSleep: Boolean
        get() = mAttacker!!.isSleeping

    open val isAttackerConfusing: Boolean
        get() = mAttacker!!.isConfusing

    open val isAttackerSealed: Boolean
        get() = mAttacker!!.isSealed

    // 普通施法指令在出手时复核真气。合击有独立的扣费规则。
    open val commandMagic: BaseMagic? get() = null

    abstract val isTargetAlive: Boolean

    abstract val isSingleTarget: Boolean

    /**
     * 动作产生的影响，播放动作动画之前执行一次。
     */
    open fun preproccess() {

    }

    /**
     * 隐藏死亡角色
     */
    abstract fun postExecute()

    open fun postAction(): PostAction {
        val attacker = mAttacker ?: return PostAction()
        return AwardAndPunishPostAction(arrayListOf(attacker))
    }

    private var hitTargets: List<FightingCharacter> = emptyList()
    private var hitFrame = 0
    private val recoiling get() = hitTargets.isNotEmpty() && hitFrame < 2

    protected fun startHitReaction(targets: List<FightingCharacter>) {
        hitTargets = targets.filter { !it.missed && it.deltaSinceBackup < 0 }
        hitFrame = 0
        for (target in hitTargets) {
            if (target is Player) target.fightingSprite!!.currentFrame = 10
        }
    }

    // 伏魔记 1.3 $2afb2：前两帧沿对角线后退，第三帧回弹。只偏移绘制位置。
    fun drawHitReaction(canvas: Canvas, target: FightingCharacter): Boolean {
        if (hitFrame !in 0..2 || target !in hitTargets) return false
        val step = if (target is Player) 2 else -2
        val dy = when (hitFrame) {
            0 -> step
            1 -> step * 2
            else -> 0
        }
        val dx = if (hitFrame == 2) -2 else dy
        target.fightingSprite!!.draw(canvas, target.combatLeft + dx, target.combatTop + dy)
        return true
    }

    open fun updateRaiseAnimation(delta: Long): Boolean {
        if (recoiling) return true
        mRaiseAnimations.removeAll { !it.update(delta) }
        if (mRaiseAnimations.isNotEmpty()) return true
        for (target in hitTargets) {
            if (target is Player) target.setFrameByState()
        }
        return false
    }

    open fun drawRaiseAnimation(canvas: Canvas) {
        if (recoiling) return
        mRaiseAnimations.forEach {
            it.draw(canvas)
        }
    }

    /**
     *
     * @param delta
     * @return 执行完毕返回`false`，否则返回`true`
     */
    open fun update(delta: Long): Boolean {
        // 每个游戏时刻推进一帧受击动作，不受起手动画的计时余量影响。
        if (hitTargets.isNotEmpty() && hitFrame < 3) ++hitFrame
        mTimeCnt += delta
        if (mTimeCnt >= DELTA) {
            ++mCurrentFrame
            mTimeCnt = 0
        }
        return true
    }

    open fun draw(canvas: Canvas) {}

    abstract fun targetIsMonster(): Boolean

    open fun decay() {
        mAttacker?.decay()
    }

    open fun cancel() {}

    open fun rollbackToPhysical(): Action {
        return ActionNop(mAttacker!!)
    }

    companion object {

        private val DELTA = 1000 / 20
    }
}
