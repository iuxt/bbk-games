package fmj.combat

import fmj.combat.actions.*
import fmj.magic.MagicAuxiliary
import fmj.characters.FightingCharacter
import fmj.characters.Player
import fmj.config.GameSettings

import graphics.Canvas

import java.Queue

class ActionExecutor(
        /** 被执行的动作队列 */
        private val mActionQueue: Queue<Action>, private val mCombat: Combat) {

    /** 当前执行的动作 */
    private var mCurrentAction: Action? = null

    private var mIsNewAction = true

    private var recovery: PostAction? = null
    private var postAction: PostAction? = null

    fun reset() {
        mCurrentAction = null
        postAction = null
        recovery = null
        mIsNewAction = true
    }

    /**
     *
     * @param delta
     * @return 执行完毕返回`false`，否则返回`true`
     */
    fun update(delta: Long): Boolean {
        postAction?.let {
            if (it.update(delta)) {
                return true
            }
            postAction = null
            // 所有敌人已死亡（最后一个被本回合更快的行动击杀）：不再弹出/
            // 执行队列中剩余的技能、招式、攻击、回血等，交由 Combat 进入
            // 胜利结算。当前正在执行的致胜一击及其后续动画已在到达此处前
            // 完成，保持自然。cancelRemainingActions 逐个 cancel() 退还
            // 投掷武器/使用道具（数量在选择行动时已扣减）；普通攻击/法术的
            // cancel() 为空操作，法术 MP 在执行时才扣除（此处永不执行）。
            // $26ba7 玩家全灭后不再让后续怪物选招或判定防御。
            if (GameSettings.useOriginalDamageFormula && !mCombat.isAnyPlayerAlive) {
                cancelRemainingActions()
                return false
            }
            if (mCombat.isAllMonsterDead) {
                cancelRemainingActions()
                return false
            }
            mCurrentAction = mActionQueue.pop() // 取下一个动作
            if (mCurrentAction == null) { // 所有动作执行完毕
                return false
            }
            mIsNewAction = true
            return true
        }

        if (mCurrentAction == null) {
            if (mCombat.isAllMonsterDead) {
                cancelRemainingActions()
                return false
            }
            mCurrentAction = mActionQueue.pop()
            if (mCurrentAction == null) {
                return false
            }
            mIsNewAction = true
        }

        if (mIsNewAction) {
            val player = mCurrentAction!!.mAttacker as? Player
            if (GameSettings.useOriginalDamageFormula && player != null && player.isAlive) {
                // 在睡眠、混乱、封印和耗蓝判定前结算，等待飘字时不可重复触发。
                val effect = recovery ?: AwardAndPunishPostAction(listOf(player), beforeAction = true)
                if (effect.update(delta)) {
                    recovery = effect
                    return true
                }
                recovery = null
            }
            prepareAction()
            return true
        }

        if (!mCurrentAction!!.update(delta)) { // 当前动作执行完毕
            mCurrentAction!!.postExecute()
            postAction()
        }

        return true
    }

    private fun cancelRemainingActions() {
        while (true) {
            val a = mActionQueue.pop() ?: break
            a.cancel()
        }
    }

    private fun postAction() {
        postAction = mCurrentAction!!.postAction()
        mCombat.collectDrops()
        mCurrentAction!!.decay()
        mCurrentAction = null
        mIsNewAction = false
    }

    /**
     * 执行完毕返回`false`
     */
    private fun prepareAction() {
        // attacker dead, goto next action
        if (!mCurrentAction!!.isAttackerActionable) {
            mCurrentAction!!.cancel()
            postAction()
            return
        }

        val turn = mCurrentAction
        if (turn is MonsterTurn && !turn.isAttackerConfusing) {
            mCurrentAction = mCombat.monsterAction(turn.monster)
        }
        // 乱
        if (mCurrentAction!!.isAttackerConfusing) {
            mCurrentAction!!.cancel()
            mCurrentAction = ActionSelfHurt(mCurrentAction!!.mAttacker!!)
        }

        val action = mCurrentAction!!
        val spell = action.commandMagic
        val caster = action.mAttacker
        if (spell != null && caster != null) {
            // 真气可能被先行动的敌人抽走，也可能在行动前由饰品补足。
            val insufficient = caster.mp < spell.costMp
            if (insufficient || action.isAttackerSealed) {
                action.cancel()
                mCurrentAction = if (insufficient && caster is Player &&
                    (action is ActionMagicHelpOne || action is ActionMagicHelpAll)) {
                    // 恢复、增强和复活原本选中的是队友，普攻必须重新选敌。
                    mCombat.firstAliveMonster?.let { ActionPhysicalAttackOne(caster, it) } ?: ActionNop(caster)
                } else action.rollbackToPhysical()
            }
        }

        // target dead, get an alive target
        if (!mCurrentAction!!.isTargetAlive) {
            if (!mCurrentAction!!.isSingleTarget) { // 敌人都死了
                // 目标已全灭却无可转移：行动无法命中。投掷/使用道具的数量在
                // 选择时已 deleteGoods 扣减，直接丢弃不 cancel() 会吞道具。
                // 普通攻击/法术的 cancel() 为空操作，安全。
                mCurrentAction!!.cancel()
                postAction()
                return
            } else { // try to find an alive target
                // 检查是否为复活药物动作（只有类型10灵药具有复活功能）
                val isRevivalItemAction = mCurrentAction is ActionUseItemOne &&
                    (mCurrentAction as ActionUseItemOne).goods.let { goods ->
                        goods.type == 10    // 只有GoodsMedicineLife (灵药类) 具有复活功能
                    }

                // 检查是否为复活魔法动作（只有MagicAuxiliary辅助型魔法具有复活功能）
                val isRevivalMagicAction = mCurrentAction is ActionMagicHelpOne &&
                    (mCurrentAction as ActionMagicHelpOne).magic.let { magic ->
                        magic is MagicAuxiliary    // 只有MagicAuxiliary具有复活功能
                    }

                if (isRevivalItemAction || isRevivalMagicAction) {
                    // 复活道具或复活魔法允许对阵亡目标使用，不改变目标
                    println("ActionExecutor: 复活动作保持阵亡目标不变")
                    // Do nothing, keep the dead target
                } else {
                    // 非复活药物需要找存活目标
                    val newTarget =
                            if (mCurrentAction!!.targetIsMonster()) {
                                mCombat.firstAliveMonster
                            } else {
                                mCombat.randomAlivePlayer
                            }
                    if (newTarget == null) {
                        // 无可转移的存活目标：cancel() 退还已扣减的道具。
                        mCurrentAction!!.cancel()
                        postAction()
                        return
                    } else if (mCurrentAction is ActionCoopMagic) {
                        // 合击行动虽 isSingleTarget=true，但它不是
                        // ActionSingleTarget 的子类，走 setTarget 强转会抛
                        // ClassCastException。合击目标存放在 mMonsters[0]，
                        // 通过 mMonster setter 整体替换把目标转移到新存活
                        // 的怪物上。
                        (mCurrentAction as ActionCoopMagic).mMonster = newTarget
                    } else if (mCurrentAction !is ActionFlee) {
                        (mCurrentAction as ActionSingleTarget).setTarget(newTarget)
                    }
                }
            }
        }
        mCurrentAction?.preproccess()
        mIsNewAction = false
    }

    fun drawFighter(canvas: Canvas, fighter: FightingCharacter) {
        if (mCurrentAction?.drawHitReaction(canvas, fighter) != true) {
            fighter.fightingSprite!!.draw(canvas)
        }
    }

    fun draw(canvas: Canvas) {
        recovery?.let { it.draw(canvas); return }
        postAction?.let {
            it.draw(canvas)
            return
        }
        mCurrentAction?.draw(canvas)
    }
}
