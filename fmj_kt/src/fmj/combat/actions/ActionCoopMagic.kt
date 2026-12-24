package fmj.combat.actions

import fmj.characters.FightingCharacter
import fmj.characters.Player
import fmj.config.GameSettings
import fmj.goods.GoodsDecorations
import fmj.lib.DatLib
import fmj.lib.ResSrs
import fmj.magic.MagicAttack

import graphics.Canvas

class ActionCoopMagic private constructor(
    val initiator: Player,
    private val party: List<Player>,
    internal val magic: MagicAttack?,
    private val opponents: List<FightingCharacter>,
    targets: List<FightingCharacter>,
    override val isSingleTarget: Boolean
) : Action() {

    init { mAttacker = initiator }

    private var mState = STATE_MOV

    internal val mActors = party.filter { it.isAlive }

    private var mMonsters = targets.toMutableList()

    internal var mMonster: FightingCharacter
        get() = mMonsters[0]
        set(value) {
            mMonsters = mutableListOf(value)
        }

    private var mAni: ResSrs = ResSrs()

    private var dxy: Array<FloatArray>? = null
    private var oxy: Array<IntArray>? = null

    private var mAniX: Int = 0
    private var mAniY: Int = 0

    override val priority: Int
        get() = if (GameSettings.useOriginalDamageFormula) super.priority else initiator.computedDefend

    override val isAttackerActionable: Boolean
        get() = if (GameSettings.useOriginalDamageFormula) super.isAttackerActionable
                else mActors.count { it.isAlive && !it.isSleeping } >= 2

    override val isAttackerSleep: Boolean
        get() = if (GameSettings.useOriginalDamageFormula) initiator.isSleeping else mActors.all { it.isSleeping }

    override val isAttackerConfusing: Boolean
        get() = GameSettings.useOriginalDamageFormula && initiator.isConfusing

    override val isTargetAlive: Boolean
        get() = if (isSingleTarget) {
            mMonster.isAlive
        } else {
            mMonsters.any { it.isAlive }
        }

    override fun preproccess() {
        mMonsters.removeAll { !it.isAlive }
        if (mMonsters.isEmpty())
            return
        mMonsters.forEach { it.backupStatus() }
        mActors.forEach { it.backupStatus() }

        val midpos = arrayOf(intArrayOf(92, 52), intArrayOf(109, 63), intArrayOf(126, 74))
        dxy = Array(mActors.size) { FloatArray(2) }
        oxy = Array(mActors.size) { IntArray(2) }
        for (i in mActors.indices) {
            oxy!![i][0] = mActors[i].combatX
            oxy!![i][1] = mActors[i].combatY
        }
        for (i in dxy!!.indices) {
            dxy!![i][0] = (midpos[i][0] - oxy!![i][0]).toFloat()
            dxy!![i][0] /= MOV_FRAME.toFloat()
            dxy!![i][1] = (midpos[i][1] - oxy!![i][1]).toFloat()
            dxy!![i][1] /= MOV_FRAME.toFloat()
        }

        mAni = if (magic == null) {
            // GAM $26e07 按发起人的角色编号分配相邻两张单体和群体特效。
            val pair = ((initiator.index.coerceAtLeast(1) - 1) * 2) and 255
            val offset = if (DatLib.instance.combatVersion.legacy) pair else pair % 15
            val effect = (240 + offset + (if (isSingleTarget) 0 else 1)) and 255
            val aniRes = DatLib.getRes(DatLib.ResType.SRS, 2, effect, false)
            if (aniRes is ResSrs) aniRes else {
                println("Warning: Failed to load SRS animation for ActionCoopMagic")
                ResSrs() // 使用空的 ResSrs
            }
        } else {
            magic.magicAni ?: ResSrs()
        }
        val mgc = magic
        if (GameSettings.useOriginalDamageFormula) {
            if (mgc != null) {
                // GAM 指令 4 只进入一次施法流程，扣发起者一份真气。
                mgc.useCoop(initiator, opponents, if (isSingleTarget) mMonster else null)
            } else {
                // GAM $26ecd：从发起者所在队列位置向后累加，各项分别右移。
                var power = 0
                // $26f16 检查队列槽位是否有角色，倒下不等于空位。
                val first = party.indexOf(initiator)
                for (i in first until party.size) {
                    val member = party[i]
                    val shift = i - first
                    val bonus = (member.computedAttack - member.attack) and 65535
                    power += (member.attack shr shift) + (bonus shr shift)
                }
                initiator.attackGroup(mMonsters, power and 65535)
            }
        } else mActors.forEach {
            val player = it
            if (mgc != null) {
                if (isSingleTarget) {
                    mgc.use(it, mMonster)
                } else {
                    mgc.use(it, mMonsters)
                }
            } else {
                mMonsters.forEach {
                    player.attack(it, 1.6)
                }
            }
        }
        mMonsters.forEach { mRaiseAnimations.add(it.diffToAnimation()) }
        mActors.forEach { mRaiseAnimations.add(it.diffToAnimation()) }
        // 普通合击先查阵位，只有饰品施法走大编号全屏特效分支。
        mAni.startSpell(castByPlayer = magic != null, targetsPlayers = false,
            slot = if (isSingleTarget) opponents.indexOf(mMonster) else null)
        if (!mAni.isNativeSpell && isSingleTarget) {
            mAniX = mMonster.combatX
            mAniY = mMonster.combatY - mMonster.fightingSprite!!.height / 2
        }
    }

    override fun update(delta: Long): Boolean {
        if (mMonsters.isEmpty())
            return false
        super.update(delta)
        when (mState) {
            STATE_MOV -> if (mCurrentFrame < MOV_FRAME) {
                for (i in mActors.indices) {
                    if (!mActors[i].isAlive) continue
                    val x = (oxy!![i][0] + dxy!![i][0] * mCurrentFrame)
                    val y = (oxy!![i][1] + dxy!![i][1] * mCurrentFrame)
                    mActors[i].setCombatPos(x.toInt(), y.toInt())
                }
            } else {
                mState = STATE_PRE
            }

            STATE_PRE -> if (mCurrentFrame < 10 + MOV_FRAME) {
                for (i in mActors.indices) {
                    if (!mActors[i].isAlive) continue
                    mActors[i].fightingSprite!!.currentFrame = (mCurrentFrame - MOV_FRAME) * 3 / 10 + 6
                }
            } else {
                mState = STATE_ANI
            }

            STATE_ANI -> if (!mAni.update(delta)) {
                mState = STATE_AFT
                startHitReaction(mMonsters)
                for (i in mActors.indices) {
                    mActors[i].setFrameByState()
                    mActors[i].setCombatPos(oxy!![i][0], oxy!![i][1])
                }
            }

            STATE_AFT -> if (!updateRaiseAnimation(delta)) {
                return false
            }
        }
        return true
    }

    override fun draw(canvas: Canvas) {
        when (mState) {
            STATE_ANI -> if (mAni.isNativeSpell) mAni.drawNativeSpell(canvas)
                         else mAni.drawAbsolutely(canvas, mAniX, mAniY)
            STATE_AFT -> drawRaiseAnimation(canvas)
        }
    }

    override fun postExecute() {
        mMonsters.forEach { it.isVisiable = it.isAlive }
    }

    override fun postAction(): PostAction {
        return if (GameSettings.useOriginalDamageFormula) super.postAction() else AwardAndPunishPostAction(mActors)
    }

    override fun targetIsMonster(): Boolean {
        return true
    }

    override fun decay() {
        if (GameSettings.useOriginalDamageFormula) super.decay() else mActors.forEach { it.decay() }
    }

    companion object {
        fun canCombine(party: List<Player>): Boolean =
            party.count { it.isAlive && (GameSettings.useOriginalDamageFormula || !it.isSleeping) } >= 2

        fun targetsAll(leader: Player): Boolean {
            if (!GameSettings.useOriginalDamageFormula) return false
            return leader.equippedCoopMagic()?.isForAll ?: leader.hasAtbuff(FightingCharacter.BUFF_MASK_ALL)
        }

        fun create(leader: Player, party: List<Player>, monsters: List<FightingCharacter>,
                   target: FightingCharacter): ActionCoopMagic {
            val original = GameSettings.useOriginalDamageFormula
            val actors = if (original) party.toList() else listOf(leader) + party.filter { it !== leader }
            val magic = if (original) leader.equippedCoopMagic()
                        else (leader.equipmentsArray[0] as? GoodsDecorations)?.coopMagic
            val all = original && (magic?.isForAll ?: leader.hasAtbuff(FightingCharacter.BUFF_MASK_ALL))
            return ActionCoopMagic(leader, actors, magic, monsters, if (all) monsters else listOf(target), !all)
        }

        private val STATE_MOV = 0 // 移位动画
        private val STATE_PRE = 1 // 起手动画
        private val STATE_ANI = 2 // 魔法动画
        private val STATE_AFT = 3 // 伤害动画

        private val MOV_FRAME = 5 // 移位帧数
    }


}
