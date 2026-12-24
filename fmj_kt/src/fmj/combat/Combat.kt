package fmj.combat

import fmj.Global
import fmj.ScreenViewType
import fmj.config.GameSettings
import fmj.characters.FightingCharacter
import fmj.characters.Monster
import fmj.characters.Player
import fmj.combat.actions.*
import fmj.combat.ui.CombatSuccess
import fmj.combat.ui.LevelChange
import fmj.combat.ui.CombatUI
import fmj.goods.BaseGoods
import fmj.goods.GoodsManage
import fmj.goods.Throwable
import fmj.lib.DatLib
import fmj.lib.ResImage
import fmj.lib.ResSrs
import fmj.magic.BaseMagic
import fmj.magic.MagicAuxiliary
import fmj.magic.MagicAttack
import fmj.magic.MagicRestore
import fmj.views.BaseScreen
import fmj.views.GameNode

import graphics.Bitmap
import graphics.Canvas
import graphics.Point
import java.*
import kotlin.math.sqrt
import kotlin.math.min
import kotlin.js.js
import kotlin.js.JsExport

class Combat private constructor(override val parent: GameNode) : BaseScreen, CombatUI.CallBack {

    private var mScrb: Int = 0
    private var mScrl: Int = 0
    private var mScrR: Int = 0

    private var mCombatState = CombatState.SelectAction

    /** 是否自动攻击，围攻状态 */
    private var mIsAutoAttack = false

    /** 动作队列，一个回合中，双方的决策 */
    private val mActionQueue = ArrayQueue.create<Action>()

    /** 动作队列的执行者 */
    private val mActionExecutor = ActionExecutor(mActionQueue, this)

    /** 战斗的UI */
    private val mCombatUI = CombatUI(this, this, 0)

    /** 随机战斗中，可能出现的敌人类型 */
    private var mMonsterType: IntArray = intArrayOf()

    /** 参加战斗的怪物队列 */
    private var mMonsterList: MutableList<Monster> = mutableListOf()

    /** 参加战斗的玩家角色队列 */
    private var mPlayerList: List<Player> = listOf()

    /** 本场战斗中已按下的键：用于吞掉没有对应 keydown 的"幽灵"释放
     *  （例如进入战斗前按住的回车，在战斗菜单弹出时才释放，会误确认菜单） */
    private val mPressedKeys = mutableMapOf<Int, Boolean>()

    /** 当前选择动作的角色在[.mPlayerList]中的序号 */
    private var mCurSelActionPlayerIndex = 0

    /** 当前回合 */
    private var mRoundCnt: Int = 0

    private var mHasEventExed: Boolean = false

    /** 最多回合数，0为无限 */
    private var mMaxRound: Int = 0

    /** 触发事件的回合，以及对应的事件号 */
    private var mEventRound: IntArray? = null
    private var mEventNum: IntArray? = null

    /** 战斗失败跳转地址，战斗成功跳转地址 */
    private var mLossAddr: Int = 0
    private var mWinAddr: Int = 0

    private val mFlyPeach: ResSrs = run {
        val res = DatLib.getRes(DatLib.ResType.SRS, 1, 249, false)
        if (res is ResSrs) {
            res
        } else {
            println("Warning: Failed to load mFlyPeach animation, using empty SRS")
            ResSrs() // 返回空的 ResSrs 对象
        }
    }

    private var mIsWin = false

    /**战斗背景图 */
    internal var mBackground: Bitmap = Bitmap(0, 0)

    /** 战斗胜利能获得的金钱和经验 */
    private var mWinMoney: Int = 0
    private var mWinExp: Int = 0
    private val pendingDrops = mutableListOf<Monster>()
    private val wonGoods = mutableListOf<BaseGoods>()

    private var mCombatSuccess: CombatSuccess? = null

    private var mTimeCnt: Long = 0

    /** 是否有玩家角色存活 */
    internal val isAnyPlayerAlive: Boolean
        get() {
            return mPlayerList.any { it.hp > 0 }
        }

    /** 怪物是否都挂了（ActionExecutor 全灭即停时也要查询） */
    internal val isAllMonsterDead: Boolean
        get() = firstAliveMonster == null

    /**
     * 获取下一个存活的主角序号
     * @return 没有就返回-1
     */
    private val nextAlivePlayerIndex: Int
        get() =
            (mCurSelActionPlayerIndex + 1 until mPlayerList.size)
                    .firstOrNull { mPlayerList[it].isAlive }
                    ?: -1

    private val preAlivePlayerIndex: Int
        get() =
            (mCurSelActionPlayerIndex - 1 downTo 0)
                    .firstOrNull { mPlayerList[it].isAlive }
                    ?: -1

    private val firstAlivePlayerIndex: Int
        get() =
            mPlayerList.indices.firstOrNull { mPlayerList[it].isAlive }
                    ?: -1
    /**
     *
     * @return 第一个活着的怪物，`null`怪物都挂了
     */
    val firstAliveMonster: Monster?
        get() = mMonsterList.firstOrNull { it.isAlive }

    /**
     * 随机获取一个或者的玩家角色
     * @return `null`全死了
     */
    val randomAlivePlayer: Player?
        get() {
            var cnt = 0
            for (p in mPlayerList) {
                if (p.isAlive) {
                    ++cnt
                }
            }

            if (cnt == 0) return null

            val arr = arrayOfNulls<Player>(cnt)
            var i = 0
            for (p in mPlayerList) {
                if (p.isAlive) {
                    arr[i++] = p
                }
            }

            return arr[if (GameSettings.useOriginalDamageFormula) CalcDamage.roll() % cnt else sRandom.nextInt(cnt)]
        }

    private enum class CombatState {
        SelectAction, // 玩家操作阶段，制定攻击策略
        PerformAction, // 执行动作队列，播放攻击动画
        Win, // 赢得战斗
        Loss, // 战斗失败
        Exit
    }

    /**
     * 简单的图片缩放算法 - 最近邻插值
     */
    private fun scaleBitmap(src: Bitmap, newWidth: Int, newHeight: Int): Bitmap {
        val dst = Bitmap.createBitmap(newWidth, newHeight)
        val xRatio = src.width.toFloat() / newWidth
        val yRatio = src.height.toFloat() / newHeight
        
        for (y in 0 until newHeight) {
            for (x in 0 until newWidth) {
                val srcX = (x * xRatio).toInt().coerceIn(0, src.width - 1)
                val srcY = (y * yRatio).toInt().coerceIn(0, src.height - 1)
                val color = src.buffer[srcY * src.width + srcX]
                dst.buffer[y * newWidth + x] = color
            }
        }
        
        return dst
    }

    private fun createBackgroundBitmap(scrb: Int, scrl: Int, scrr: Int) {
        mScrb = scrb
        mScrl = scrl
        mScrR = scrr

        // 160×96 设备原生的三层战斗背景：scrb 整张背景画铺满 +
        // scrl 左下角、scrr 右上角装饰层。上游 H5 改屏时改成单图拉伸
        // 填充并把两个装饰层注释掉了，画面因此变单调。
        mBackground = Bitmap.createBitmap(Global.SCREEN_WIDTH, Global.SCREEN_HEIGHT)
        val canvas = Canvas(mBackground)
        val bg = DatLib.getRes(DatLib.ResType.PIC, 4, scrb, true) as? ResImage
        if (bg != null) {
            bg.draw(canvas, 1, 0, 0)
        } else {
            canvas.drawColor(Global.COLOR_WHITE)
            println("Warning: Failed to load combat background PIC 4/$scrb")
        }
        val bl = DatLib.getRes(DatLib.ResType.PIC, 4, scrl, true) as? ResImage
        if (bl != null) {
            bl.draw(canvas, 1, 0, Global.SCREEN_HEIGHT - bl.height) // 左下角
        }
        val tr = DatLib.getRes(DatLib.ResType.PIC, 4, scrr, true) as? ResImage
        if (tr != null) {
            tr.draw(canvas, 1, Global.SCREEN_WIDTH - tr.width, 0) // 右上角
        }
    }

    private fun prepareForNewCombat() {
        mPlayerList.forEach { it.isDefending = false }
        mActionQueue.clear()
        // 新战斗开始：清掉上一场（或进战前）的按键记录，之后到达的任何
        // 没有对应 keydown 的 keyup 都视为幽灵释放。
        mPressedKeys.clear()

        mIsAutoAttack = false
        mCombatState = CombatState.SelectAction

        mCurSelActionPlayerIndex = 0
        
        // 只使用前MAX_COMBAT_PLAYERS个角色参战（这些是在角色管理器中设置为上线的角色）
        val allPlayers = game.playerList
        mPlayerList = allPlayers.take(MAX_COMBAT_PLAYERS).filter { it.hp > 0 }
        
        // 如果没有活着的角色，至少要有第一个角色
        if (mPlayerList.isEmpty() && allPlayers.isNotEmpty()) {
            val firstPlayer = allPlayers[0]
            if (firstPlayer.hp <= 0) {
                firstPlayer.hp = 1
            }
            mPlayerList = listOf(firstPlayer)
        }
        
        println("[战斗准备] 参战角色: ${mPlayerList.map { it.name }.joinToString(", ")}")

        mCombatUI.reset()
        mCombatUI.setCurrentPlayerIndex(0)
        mCombatUI.setMonsterList(mMonsterList)
        mCombatUI.setPlayerList(mPlayerList)

        mPlayerList.forEach {
            it.resetDebuff()
        }

        setOriginalPlayerPos()
        setOriginalMonsterPos()

        mRoundCnt = 0

        mHasEventExed = false

        // 检查玩家血量
        for (p in mPlayerList) {
            if (p.hp <= 0) { // 确保血量大于0
                p.hp = 1
            }
            p.setFrameByState()
        }

        // 怪物血量设置为其最大值
        for (m in mMonsterList) {
            m.hp = m.maxHP
        }

        // 计算战斗胜利能获得的金钱和经验
        mWinMoney = 0
        mWinExp = 0
        // 在加入剧情战的占位怪物前记录真正的参战者。
        pendingDrops.clear()
        pendingDrops.addAll(mMonsterList.filter { it.isAlive })
        wonGoods.clear()
        for (m in mMonsterList) {
            // 读取JavaScript中的倍数变量，如果没有设置则默认为1
            val winMoneyMultiple = sysGetWinMoneyMultiple()
            val winExpMultiple = sysGetWinExpMultiple()
            
            mWinMoney += m.money * winMoneyMultiple
            mWinExp += m.exp * winExpMultiple
        }

        if (!sIsRandomFight && mMonsterList.size == 1) { // 剧情战斗，只有一个怪时，怪的位置在中间
            val m = mMonsterList[0]
            val res = DatLib.getRes(DatLib.ResType.ARS, m.type, m.index)
            if (res is Monster) {
                val n = res
                n.hp = -1
                n.isVisiable = false
                mMonsterList.add(0, n) // 加入一个看不见的怪
                setOriginalMonsterPos() // 重置位置
            } else {
                println("Warning: Combat init monster type mismatch - expected Monster but got ${res?.let { it::class.simpleName }}")
            }
        }

        mFlyPeach.start()
        mFlyPeach.setIteratorNum(5)
    }

    internal fun collectDrops() {
        if (!GameSettings.useOriginalDamageFormula) return
        val leader = game.playerList.firstOrNull() ?: return
        val defeated = pendingDrops.filter { !it.isAlive }
        for (monster in defeated) {
            pendingDrops.remove(monster)
            val goods = monster.dropGoods ?: continue
            if (CombatRules.dropsLoot(leader.luck, monster.luck, mMonsterList.indexOf(monster), CalcDamage.roll())) {
                wonGoods.add(goods)
            }
        }
    }

    private fun exitCurrentCombat() {
        mPlayerList.forEach { it.isDefending = false }
        if (!sIsRandomFight) {
            // 检查是否因为达到最大回合数而退出（既不是胜利也不是真正的失败）
            val isMaxRoundExit = mMaxRound > 0 && mRoundCnt >= mMaxRound && !mIsWin
            
            if (isMaxRoundExit) {
                // 达到最大回合数：不跳转，从 EnterFight 的下一条指令继续
                println("[Combat] Exiting due to max rounds, continuing from next instruction")
                
                // 获取脚本进程
                val scriptProcess = game.mainScene.scriptProcess
                
                // 设置索引为 EnterFight 时记录的索引 + 1
                if (sEnterFightScriptIndex >= 0) {
                    val nextIndex = sEnterFightScriptIndex + 1
                    println("[Combat] Setting script index from $sEnterFightScriptIndex to $nextIndex")
                    scriptProcess.setCurrentIndex(nextIndex)
                } else {
                    println("[Combat] Warning: No recorded script index")
                }
                
                // 脚本被 exitScript 停止了，需要重新启动
                if (!scriptProcess.running) {
                    scriptProcess.start()
                }
                
                // 确保可以继续执行
                scriptProcess.goonExecute = true
                
                // 执行当前索引的命令
                println("[Combat] Executing command at index ${scriptProcess.getCurrentIndex()}")
                scriptProcess.executeCurrentCommand()
            } else {
                // 正常的胜利或失败：跳转到相应地址
                val targetAddress = if (mIsWin) mWinAddr else mLossAddr
                game.gotoAddress(targetAddress)
                // 确保可以继续执行
                game.mainScene.scriptProcess.goonExecute = true
            }
            
            sIsRandomFight = true
            sInstance = sInstanceBk
            sInstanceBk = null
            sEnterFightScriptIndex = -1  // 清理索引记录
        } else {
            if (!mIsWin) { // 死了，游戏结束
                game.changeScreen(ScreenViewType.SCREEN_MENU)
            }
        }

        sIsFighting = false
        // 后排先逃跑成功时，前排预扣的投掷或使用道具尚未执行。
        while (mActionQueue.isNotEmpty()) mActionQueue.pop()?.cancel()
        mActionExecutor.reset()
        mCombatUI.reset()
        mIsAutoAttack = false

        // 原版只在胜利时结算恢复，逃跑和剧情限回合退出不恢复。
        if (GameSettings.useOriginalDamageFormula) return
        // 简化模式保留旧的离场恢复。
        for (p in mPlayerList) {
            if (p.hp <= 0) {
                p.hp = 1
            }
            if (p.mp <= 0) {
                p.mp = 1
            }
            p.hp = (p.hp + (p.maxHP - p.hp) / 10)
            p.mp = (p.mp + p.maxMP / 5)
            if (p.mp > p.maxMP) {
                p.mp = p.maxMP
            }
        }
    }

    private fun setOriginalPlayerPos() {
        for (i in mPlayerList.indices) {
            // sPlayerPos array only has 3 positions, so we need to ensure we don't access out of bounds
            if (i < sPlayerPos.size) {
                mPlayerList[i].setCombatPos(sPlayerPos[i].x, sPlayerPos[i].y)
            } else {
                // If we have more than 3 players, place additional players at a default position
                // Using the last available position as a fallback
                val lastPos = sPlayerPos[sPlayerPos.size - 1]
                mPlayerList[i].setCombatPos(lastPos.x, lastPos.y)
            }
        }
    }

    private fun setOriginalMonsterPos() {
        for (i in mMonsterList.indices) {
            mMonsterList[i].setOriginalCombatPos(i)
        }
    }

    override fun update(delta: Long) {
        mTimeCnt += delta
        when (mCombatState) {
            Combat.CombatState.SelectAction -> {
                if (!mHasEventExed && !sIsRandomFight) {
                    mHasEventExed = true
                    for (i in mEventRound!!.indices) {
                        if (mRoundCnt == mEventRound!![i] && mEventNum!![i] != 0) {
                            game.triggerEvent(mEventNum!![i])
                        }
                    }
                }
                if (mIsAutoAttack) { // 自动生成动作队列
                    generateAutoActionQueue()
                    mCombatState = CombatState.PerformAction
                } else { // 玩家决策
                    mCombatUI.update(delta)
                }
            }

            Combat.CombatState.PerformAction -> if (!mActionExecutor.update(delta)) { // 动作执行完毕
                if (isAllMonsterDead) { // 怪物全挂
                    mTimeCnt = 0 // 计时器清零
                    mCombatState = CombatState.Win

                    collectDrops()
                    Player.sMoney += mWinMoney // 获得金钱
                    val lvuplist = mutableListOf<LevelChange>()
                    val recovery = if (GameSettings.useOriginalDamageFormula) 15 + CalcDamage.roll() % 10 else 0
                    for (p in mPlayerList) { // 获得经验
                        val survived = p.isAlive
                        if (recovery > 0) CombatRules.recover(p, recovery)
                        if (survived) {
                            if (GameSettings.useOriginalDamageFormula) {
                                val change = LevelChange(p)
                                if (p.gainVictoryExp(mWinExp)) lvuplist.add(change)
                                continue
                            }
                            // 新版魔塔，最大的等级为0，只需要添加exp即可
                            if (p.levelupChain.maxLevel <= 0) {
                                val nextExp = p.levelupChain.getNextLevelExp(p.level)
                                val exp = mWinExp + p.currentExp
                                p.currentExp = exp
                                continue
                            }
                            if (p.level >= p.levelupChain.maxLevel)
                            // 满级
                                continue
                            var nextExp = p.levelupChain.getNextLevelExp(p.level)
                            var exp = mWinExp + p.currentExp
                            while (p.level < p.levelupChain.maxLevel && exp >= nextExp) {
                                val cl = p.level // 当前等级
                                exp -= nextExp
                                p.currentExp = exp
                                println("[Combat] ${p.name} 战斗升级: Level $cl -> ${cl + 1}, 剩余经验: ${p.currentExp}")
                                // 使用统一的 levelUp 方法，确保逻辑一致
                                lvuplist.add(LevelChange(p))
                                p.levelUp(cl + 1)
                                nextExp = p.levelupChain.getNextLevelExp(p.level)
                            }
                            p.currentExp = exp
                        }
                    }

                    if (!GameSettings.useOriginalDamageFormula) {
                        val chance = ((mPlayerList.maxOfOrNull { it.luck } ?: 0) - 10).coerceIn(0, 100)
                        for (m in pendingDrops) {
                            val goods = m.dropGoods ?: continue
                            if (sRandom.nextInt(101) < chance) wonGoods.add(goods)
                        }
                    }

                    val gm = GoodsManage()
                    val gl = mutableListOf<BaseGoods>()
                    val itemMultiple = sysGetWinItemMultiple()
                    for (g in wonGoods) {
                        val finalGoodsNum = g.goodsNum * itemMultiple
                        gm.addGoods(g.type, g.index, finalGoodsNum)
                        Player.sGoodsList.addGoods(g.type, g.index, finalGoodsNum)
                    }
                    gl.addAll(gm.goodsList)
                    gl.addAll(gm.equipList)
                    mCombatSuccess = CombatSuccess(this, mWinExp, mWinMoney, gl, lvuplist) // 显示玩家的收获
                } else { // 还有怪物存活
                    if (isAnyPlayerAlive) { // 有玩家角色没挂，继续打怪
                        ++mRoundCnt
                        
                        // 检查是否达到最大回合数（参考C代码的逻辑）
                        if (mMaxRound > 0 && mRoundCnt >= mMaxRound) {
                            println("[Combat] Max rounds reached ($mRoundCnt/$mMaxRound), ending combat")
                            // 达到最大回合数，不算失败，但需要结束战斗
                            // 根据C代码，这种情况应该继续执行脚本
                            mIsWin = false  // 不算胜利
                            mCombatState = CombatState.Exit  // 直接退出，让exitCurrentCombat处理
                        } else {
                            // 继续下一回合
                            mHasEventExed = false  // 重置事件标志，允许新回合触发事件
                            updateFighterState()
                            mCombatState = CombatState.SelectAction
                            mCurSelActionPlayerIndex = firstAlivePlayerIndex
                            mCombatUI.setCurrentPlayerIndex(mCurSelActionPlayerIndex)
                            for (p in mPlayerList) {
                                p.setFrameByState()
                            }
                        }
                    } else { // 玩家角色全挂，战斗失败
                        mTimeCnt = 0
                        mCombatState = CombatState.Loss
                    }
                }
            }

            Combat.CombatState.Win -> {
                mIsWin = true
                if (mCombatSuccess?.update(delta) ?: true) {
                    mCombatState = CombatState.Exit
                }
            }

            Combat.CombatState.Loss ->
                if (sIsRandomFight && mFlyPeach.update(delta)) {

                } else {
                    mIsWin = false
                    mCombatState = CombatState.Exit
                }

            Combat.CombatState.Exit -> exitCurrentCombat()
        }
    }

    override fun draw(canvas: Canvas) {
        canvas.drawBitmap(mBackground, 0, 0)

        // draw the monsters and players
        for (i in mMonsterList.indices) {
            val fc = mMonsterList[i]
            if (fc.isVisiable) {
                mActionExecutor.drawFighter(canvas, fc)
            }
        }

        for (i in mPlayerList.indices.reversed()) {
            mActionExecutor.drawFighter(canvas, mPlayerList[i])
        }

        if (mCombatState == CombatState.SelectAction && !mIsAutoAttack) {
            mCombatUI.draw(canvas)
        } else if (mCombatState == CombatState.PerformAction) {
            mActionExecutor.draw(canvas)
        } else if (mCombatState == CombatState.Win) {
            //			TextRender.drawText(canvas, "Win", 20, 40);
            mCombatSuccess?.draw(canvas)
        } else if (mCombatState == CombatState.Loss && sIsRandomFight) {
            //			TextRender.drawText(canvas, "Loss", 20, 40);
            mFlyPeach.draw(canvas, 0, 0)
        }
    }

    override fun onKeyDown(key: Int) {
        mPressedKeys[key] = true
        if (mCombatState == CombatState.SelectAction) {
            if (!mIsAutoAttack) {
                if (key == Global.KEY_REPEAT) {
                    handleRepeatAction()
                } else {
                    mCombatUI.onKeyDown(key)
                }
            }
        } else if (mCombatState == CombatState.Win) {
            mCombatSuccess?.onKeyDown(key)
        }
    }

    override fun onKeyUp(key: Int) {
        // 吞掉幽灵 keyup：本场战斗没有对应 keydown 的释放（战斗开始前按
        // 住的键在菜单弹出时释放），照常路由会误确认战斗菜单。
        if (mPressedKeys[key] != true) {
            return
        }
        mPressedKeys[key] = false
        if (mCombatState == CombatState.SelectAction) {
            if (!mIsAutoAttack) {
                mCombatUI.onKeyUp(key)
            }
        } else if (mCombatState == CombatState.Win) {
            mCombatSuccess?.onKeyUp(key)
        }

        if (mIsAutoAttack && key == Global.KEY_CANCEL) { // 退出“围攻”模式
            mIsAutoAttack = false
        }
    }

    private fun generateAutoActionQueue() {
        val monster = firstAliveMonster

        mActionQueue.clear()

        // 玩家的Action
        for (p in mPlayerList) {
            if (p.isAlive) {
                mActionQueue.add(if (p.hasAtbuff(FightingCharacter.BUFF_MASK_ALL))
                    ActionPhysicalAttackAll(p, mMonsterList)
                else
                    ActionPhysicalAttackOne(p, monster!!))
            }
        }

        // 怪物的Action
        generateMonstersActions()

        sortActionQueue()
    }

    private fun generateMonstersActions() {
        for (m in mMonsterList.filter { it.isAlive }) {
            if (GameSettings.useOriginalDamageFormula) {
                // 原版到怪物行动时才选招，使用当时的存活、封印和真气状态。
                mActionQueue.add(MonsterTurn(m))
            } else {
                generateMonsterActionSimplified(m, randomAlivePlayer ?: return)
            }
        }
    }

    internal fun monsterAction(monster: Monster): Action {
        monster.battleSlot = mMonsterList.indexOf(monster)
        val choice = CalcDamage.roll() % 100
        val magic = CombatRules.monsterMagic(monster, choice)
        // GAM $24c69 / $24d93 从同一次选择的余数开始，空位向后循环补选。
        fun target(team: List<FightingCharacter>): FightingCharacter? {
            for (offset in 0..2) {
                val candidate = team.getOrNull((choice + offset) % 3)
                if (candidate != null && candidate.isAlive) return candidate
            }
            return null
        }
        if (magic is MagicRestore || magic is fmj.magic.MagicEnhance || magic is fmj.magic.MagicAuxiliary) {
            // $2774b 在区分攻击和辅助法术前按目标编号检查防御。
            if (magic.isForAll) {
                CombatRules.spellGuards(monster, mPlayerList, null)
                return ActionMagicHelpAll(monster, mMonsterList, magic)
            }
            val target = target(mMonsterList) ?: monster
            val player = mPlayerList.getOrNull(mMonsterList.indexOf(target))
            if (player != null) CombatRules.guarded(monster, player) else CalcDamage.roll()
            return ActionMagicHelpOne(monster, target, magic, mMonsterList)
        }
        if (magic is MagicAttack && magic.isForAll) return ActionMagicAttackAll(monster, mPlayerList, magic)
        val target = target(mPlayerList) ?: return ActionNop(monster)
        return if (magic is MagicAttack) ActionMagicAttackOne(monster, target, magic, mPlayerList)
               else ActionPhysicalAttackOne(monster, target)
    }

    /**
     * 简化算法（原有逻辑）
     */
    private fun generateMonsterActionSimplified(monster: Monster, targetPlayer: Player) {
        val iq = monster.mIQ.toDouble() / 100.0
        
        // 安全获取魔法列表
        val magics = try {
            monster.magicChain?.getAllLearntMagics()?.filter {
                try {
                    it.costMp <= monster.mp
                } catch (e: Exception) {
                    println("Error checking MP cost in simplified algorithm: ${e.message}")
                    false
                }
            }
        } catch (e: Exception) {
            println("Error getting magics in simplified algorithm: ${e.message}")
            null
        }
        
        if (!monster.isSealed && magics != null && magics.isNotEmpty()) {
            val dying = monster.maxHP / monster.hp > 3

            val restoreMagic = magics.firstOrNull { it is MagicRestore }
            val attackMagic = magics.firstOrNull {
                it is MagicAttack
            } as? MagicAttack

            if (dying && restoreMagic != null && random() < sqrt(iq)) {
                if (restoreMagic.isForAll) {
                    mActionQueue.add(ActionMagicHelpAll(monster, mMonsterList, restoreMagic))
                } else {
                    mActionQueue.add(ActionMagicHelpOne(monster, monster, restoreMagic, mMonsterList))
                }
                return
            }
            
            if (attackMagic != null && random() < iq) {
                if (attackMagic.isForAll) {
                    mActionQueue.add(ActionMagicAttackAll(monster, mPlayerList, attackMagic))
                } else {
                    mActionQueue.add(ActionMagicAttackOne(monster, targetPlayer, attackMagic, mPlayerList))
                }
                return
            }
        }
        
        addPhysicalAttackAction(monster, targetPlayer)
    }
    
    /**
     * 添加物理攻击动作
     */
    private fun addPhysicalAttackAction(monster: Monster, targetPlayer: Player) {
        mActionQueue.add(if (monster.hasAtbuff(FightingCharacter.BUFF_MASK_ALL))
            ActionPhysicalAttackAll(monster, mPlayerList)
        else
            ActionPhysicalAttackOne(monster, targetPlayer))
    }

    /** 按敏捷从大到小排列 */
    private fun sortActionQueue() {
        mPlayerList.forEachIndexed { slot, player ->
            player.battleSlot = slot
            player.isDefending = false
        }
        // 防御是本轮的指令标志，速度较快的敌人行动时也有效。
        mActionQueue.filterIsInstance<ActionDefend>().forEach { it.mAttacker?.isDefending = true }
        mActionQueue.sortByDescending { it.priority }
    }

    /** index 之后的主角是否都挂 */
    private fun isPlayerBehindDead(index: Int): Boolean {
        return (index + 1 until mPlayerList.size)
                .none { mPlayerList[it].isAlive }
    }

    /** 更新双方状态 */
    private fun updateFighterState() {
        mPlayerList.forEach { it.isDefending = false }
    }

    // 原机将其他队员指令改为 $aa。各自仍按身法处理回复、中毒和状态倒计时。
    private fun addCoopPartners(action: ActionCoopMagic) {
        if (!GameSettings.useOriginalDamageFormula) return
        for (player in action.mActors) {
            if (player !== action.initiator) mActionQueue.add(ActionNop(player))
        }
    }

    private fun startRound() {
        generateMonstersActions()
        sortActionQueue()
        mCombatState = CombatState.PerformAction
    }

    override fun onActionSelected(action: Action) {
        mActionQueue.add(action)
        mCombatUI.reset()

        if (action is ActionCoopMagic) {
            // 合击取代之前的指令，退还已扣减的道具。
            while (mActionQueue.size > 1) {
                mActionQueue.pop()?.cancel()
            }
            val target = if (action.isSingleTarget) mMonsterList.indexOf(action.mMonster) else -1
            val coop = Command.Coop(action.initiator.index, target)
            sLastCommands = mPlayerList.indices.associateWith { coop }
            addCoopPartners(action)
            startRound()
        } else if (isPlayerBehindDead(mCurSelActionPlayerIndex)) {
            rememberCommands()
            startRound()
        } else {
            mCurSelActionPlayerIndex = nextAlivePlayerIndex
            mCombatUI.setCurrentPlayerIndex(mCurSelActionPlayerIndex)
        }
    }

    override fun onAutoAttack() {
        mCombatUI.reset()
        // 围攻同样取代已排队的行动：清空前逐个 cancel() 退还已扣减的
        // 投掷/使用道具（clear() 会吞道具，见 onActionSelected 合击分支）。
        while (true) {
            val a = mActionQueue.pop() ?: break
            a.cancel()
        }
        mCurSelActionPlayerIndex = firstAlivePlayerIndex
        mCombatUI.setCurrentPlayerIndex(mCurSelActionPlayerIndex)
        sLastCommands = mPlayerList.indices.associateWith { Command.Auto }
        mIsAutoAttack = true
        mCombatState = CombatState.SelectAction
    }

    override fun onFlee() {
        mCombatUI.reset() // 重置战斗UI

        rememberCommands(fleeFrom = mCurSelActionPlayerIndex)
        for (i in mCurSelActionPlayerIndex until mPlayerList.size) {
            val player = mPlayerList[i]
            if (!player.isAlive) continue
            val success = sIsRandomFight && if (GameSettings.useOriginalDamageFormula) {
                CombatRules.canEscape(player, mMonsterList.first(), CalcDamage.roll())
            } else sRandom.nextBoolean()
            if (success) {
                mActionQueue.add(ActionFlee(mPlayerList[i], true, object : Runnable {

                    override fun run() {
                        // 逃跑成功后执行
                        mIsWin = true
                        mCombatState = CombatState.Exit
                    }
                }))
                break
            } else { // 逃跑失败
                mActionQueue.add(ActionFlee(mPlayerList[i], false, null))
            }
        }
        startRound()
    }

    override fun onCancel() {
        val i = preAlivePlayerIndex
        if (i >= 0) { // 不是第一个角色
            // 重选上一个角色的动作
            mActionQueue.removeAt(mActionQueue.size-1).cancel()
            mCurSelActionPlayerIndex = i
            mCombatUI.setCurrentPlayerIndex(mCurSelActionPlayerIndex)
            if (mCurSelActionPlayerIndex > 0) {
                val p = mPlayerList[mCurSelActionPlayerIndex]
                if (p.isSleeping || p.isConfusing) {
                    onCancel()
                }
            }
            mCombatUI.reset()
        }
    }

    // 只保存指令和目标位置。行动对象包含动画进度、可变目标和本场战斗的回调。
    private sealed class Command {
        object Auto : Command()
        object Flee : Command()
        object Defend : Command()
        class Coop(val leaderId: Int, val target: Int) : Command()
        class Attack(val target: Int) : Command()
        class Spell(magic: BaseMagic, val offensive: Boolean, val target: Int?) : Command() {
            private val id = magic.resourceId
            // 手动构造的法术没有索引，只有仍在已学列表中的原对象可以重放。
            private val unindexed = magic.takeIf { id == null }
            fun matches(other: BaseMagic) = if (id != null) other.resourceId == id else other === unindexed
        }
        class Item(goods: BaseGoods, val thrown: Boolean, val target: Int?) : Command() {
            val type = goods.type
            val index = goods.index
        }
    }

    // 所有人选定后再记录，取消和改选不会覆盖上一轮。逃跑成功会提前停止判定，
    // 但从发起者开始的所有队员都应记住逃跑指令。
    private fun rememberCommands(fleeFrom: Int = mPlayerList.size) {
        val commands = mutableMapOf<Int, Command>()
        for (action in mActionQueue) {
            val slot = mPlayerList.indexOf(action.mAttacker)
            commands[slot] = when (action) {
                is ActionPhysicalAttackOne -> Command.Attack(mMonsterList.indexOf(action.target))
                is ActionPhysicalAttackAll -> Command.Attack(-1)
                is ActionDefend -> Command.Defend
                is ActionMagicAttackOne -> Command.Spell(action.magic, true, mMonsterList.indexOf(action.target))
                is ActionMagicAttackAll -> Command.Spell(action.magic, true, null)
                is ActionMagicHelpOne -> Command.Spell(action.magic, false, mPlayerList.indexOf(action.target))
                is ActionMagicHelpAll -> Command.Spell(action.magic, false, null)
                is ActionThrowItemOne -> Command.Item(action.weapon as BaseGoods, true, mMonsterList.indexOf(action.target))
                is ActionThrowItemAll -> Command.Item(action.weapon as BaseGoods, true, null)
                is ActionUseItemOne -> Command.Item(action.goods, false, mPlayerList.indexOf(action.target))
                is ActionUseItemAll -> Command.Item(action.goods, false, null)
                else -> continue
            }
        }
        for (slot in fleeFrom until mPlayerList.size) commands[slot] = Command.Flee
        sLastCommands = commands
    }

    private fun repeatEnemy(slot: Int, fallback: Monster): Monster =
        mMonsterList.getOrNull(slot)?.takeIf { it.isAlive } ?: fallback

    private fun repeatAlly(slot: Int, revive: Boolean): Player? =
        mPlayerList.getOrNull(slot)?.takeIf { it.isAlive || revive }
            ?: mPlayerList.filter { it.isAlive }.minByOrNull { it.hp }

    private fun repeatCoop(command: Command.Coop, fallback: Monster): ActionCoopMagic? {
        val leader = mPlayerList.firstOrNull { it.index == command.leaderId } ?: return null
        if (!leader.isAlive || leader.isSleeping || leader.isConfusing) return null
        if (!ActionCoopMagic.canCombine(mPlayerList)) return null
        val target = repeatEnemy(command.target, fallback)
        val coop = ActionCoopMagic.create(leader, mPlayerList, mMonsterList, target)
        val cost = coop.magic?.costMp ?: 0
        if (!GameSettings.useOriginalDamageFormula && coop.mActors.any { it.mp < cost }) return null
        return coop
    }

    private fun repeatAction(player: Player, command: Command?, fallback: Monster): Action? {
        when (command) {
            Command.Defend -> return ActionDefend(player)
            is Command.Spell -> {
                // 跨战斗保留阵位指令，但离队、换人后须按当前队员已学法术重新查找。
                val magic = player.getAllMagics().firstOrNull(command::matches) ?: return null
                if (player.isSealed || player.mp < magic.costMp) return null
                if (command.offensive) {
                    return if (command.target == null) ActionMagicAttackAll(player, mMonsterList, magic as MagicAttack)
                    else ActionMagicAttackOne(player, repeatEnemy(command.target, fallback), magic, mMonsterList)
                }
                return if (command.target == null) ActionMagicHelpAll(player, mPlayerList, magic)
                else ActionMagicHelpOne(player, repeatAlly(command.target, magic is MagicAuxiliary) ?: return null, magic, mPlayerList)
            }
            is Command.Item -> {
                val bag = Player.sGoodsList
                val item = bag.getGoods(command.type, command.index) ?: return null
                val action = if (command.thrown) {
                    if (item !is Throwable || (item.type == 7 && !fmj.scene.SaveLoadGame.allowTossArm)) return null
                    if (command.target == null) ActionThrowItemAll(player, mMonsterList, item)
                    else ActionThrowItemOne(player, repeatEnemy(command.target, fallback), item, mMonsterList)
                } else {
                    if (command.target == null) ActionUseItemAll(player, mPlayerList, item)
                    else ActionUseItemOne(player, repeatAlly(command.target, item.type == 10) ?: return null, item)
                }
                return if (bag.deleteGoods(item.type, item.index)) action else null
            }
            else -> return null
        }
    }

    private fun handleRepeatAction() {
        val target = firstAliveMonster ?: return
        // 伏魔记 1.3 $1c7cb：R 结束选招，队首为围攻时恢复自动攻击。
        // 已手动选过指令时，只补齐剩余队员，不能再次扣除前面队员的道具。
        if (mActionQueue.all { it is ActionNop }) {
            val command = sLastCommands[mCurSelActionPlayerIndex]
            if (command == Command.Auto) return onAutoAttack()
            if (command is Command.Coop) {
                repeatCoop(command, target)?.let { return onActionSelected(it) }
            }
        }

        for (i in mCurSelActionPlayerIndex until mPlayerList.size) {
            val player = mPlayerList[i]
            if (!player.isAlive) continue
            val command = sLastCommands[i]
            if (command == Command.Flee) return onFlee()
            val action = if (player.isSleeping || player.isConfusing) {
                ActionNop(player)
            } else {
                repeatAction(player, command, target) ?: when {
                    player.hasAtbuff(FightingCharacter.BUFF_MASK_ALL) -> ActionPhysicalAttackAll(player, mMonsterList)
                    command is Command.Attack -> ActionPhysicalAttackOne(player, repeatEnemy(command.target, target))
                    else -> ActionPhysicalAttackOne(player, target)
                }
            }
            onActionSelected(action)
        }
    }

    companion object {
        
        /** 战斗中最多允许的玩家数量 */
        const val MAX_COMBAT_PLAYERS = 3

        private var sIsEnable: Boolean = false
        private var globalDisableFighting: Boolean = false
        private var sIsFighting: Boolean = false

        private var sInstance: Combat? = null
        private var sInstanceBk: Combat? = null

        private var sIsRandomFight: Boolean = false
        private var sEnterFightScriptIndex: Int = -1  // 记录进入战斗时的脚本索引
        
        // R键功能：静态存储玩家动作历史，跨战斗保持
        private var sLastCommands: Map<Int, Command> = emptyMap()
        
        fun setEnterFightScriptIndex(index: Int) {
            sEnterFightScriptIndex = index
            println("[Combat] EnterFight script index set to: $index")
        }

        fun IsActive(): Boolean {
            return sIsEnable && sInstance != null && sIsFighting
        }

        /**
         * 开启随即战斗
         */
        fun FightEnable() {
            sIsEnable = true
        }

        /**
         * 关闭随即战斗
         */
        fun FightDisable() {
            sIsEnable = false
            if (sInstance != null) {
                sInstance = null
            }
        }

        /**
         * 初始化并开启随即战斗
         * @param monstersType 0-7 可能出现的敌人种类
         * @param scrb 战斗背景
         * @param scrl 左下角图
         * @param scrr 右上角图
         */
        fun InitFight(parent: GameNode, monstersType: IntArray, scrb: Int, scrl: Int, scrr: Int) {
            sIsEnable = true
            sIsRandomFight = true
            sIsFighting = false

            val instance = Combat(parent)
            sInstance = instance
            sInstanceBk = null

            instance.mMonsterType = monstersType.filter { it != 0 }
                    .toIntArray()
            instance.mRoundCnt = 0
            instance.mMaxRound = 0 // 回合数无限制
            instance.createBackgroundBitmap(scrb, scrl, scrr)
        }

        fun write(out: ObjectOutput) {
            val instance = sInstance
            val fightEnabled = sIsEnable && instance != null
            out.writeBoolean(fightEnabled)
            if (sIsEnable && instance != null) {
                out.writeIntArray(instance.mMonsterType)
                out.writeInt(instance.mScrb)
                out.writeInt(instance.mScrl)
                out.writeInt(instance.mScrR)
            }
        }

        fun read(parent: GameNode, coder: ObjectInput, apply: Boolean) {
            val enabled = coder.readBoolean()
            if (apply) sIsEnable = enabled
            if (enabled) {
                val monsterType = coder.readIntArray()
                val scrb = coder.readInt()
                val scrl = coder.readInt()
                val scrr = coder.readInt()
                if (apply) InitFight(parent, monsterType, scrb, scrl, scrr)
            }
        }

        /**
         * 剧情战斗
         * @param roundMax 最多回合数，0为无限
         * @param monstersType 0-3 敌人
         * @param scr 0战斗背景，1左下角图，2右上角图
         * @param evtRnds 0-3 战斗中，触发事件的回合
         * @param evts 0-3 对应的事件号
         * @param lossto 战斗失败跳转的地址
         * @param winto 战斗成功跳转的地址
         */
        fun EnterFight(parent: GameNode, roundMax: Int, monstersType: IntArray, scr: IntArray, evtRnds: IntArray, evts: IntArray, lossto: Int, winto: Int) {
            sIsRandomFight = false

            sInstanceBk = sInstance // 保存当前随机战斗的引用
            val instance = Combat(parent)
            sInstance = instance

            instance.mMonsterList = mutableListOf()
            monstersType.indices
                    .filter { monstersType[it] > 0 }
                    .mapNotNull { 
                        val res = DatLib.getRes(DatLib.ResType.ARS, 3, monstersType[it])
                        if (res is Monster) {
                            res
                        } else {
                            println("Warning: Combat monster type mismatch at index $it - expected Monster but got ${res?.let { it::class.simpleName }}")
                            null
                        }
                    }
                    .forEach { instance.mMonsterList.add(it) }

            instance.mMaxRound = roundMax
            instance.mRoundCnt = 0

            prepareForNewCombat(instance)

            instance.createBackgroundBitmap(scr[0], scr[1], scr[2])

            instance.mEventRound = evtRnds
            instance.mEventNum = evts

            instance.mLossAddr = lossto
            instance.mWinAddr = winto
            // 脚本将在 EnterFight 返回后暂停，下一帧借助正常退出流程恢复脚本。
            // 缺失全部怪物资源走失败分支，确有怪物但均为零血走胜利分支，均不发奖励。
            if (instance.isAllMonsterDead) {
                instance.mIsWin = instance.mMonsterList.isNotEmpty()
                instance.mCombatState = CombatState.Exit
            }
        }

        private fun prepareForNewCombat(combat: Combat) {
            sIsEnable = true
            sIsFighting = true
            combat.prepareForNewCombat()
        }

        private var COMBAT_PROBABILITY = 20
        private val sRandom = Random()

        /**
         * 进入一个随机战斗
         * @return `true`新战斗 `false`不开始战斗
         */
        fun StartNewRandomCombat(): Boolean {
            val instance = sInstance

            val combatProbability = sysGetCombatProbability()
            if (combatProbability > 0) {
                COMBAT_PROBABILITY = combatProbability
            }

            val original = GameSettings.useOriginalDamageFormula
            fun pick(range: Int) = if (original) CalcDamage.roll() % range else sRandom.nextInt(range)
            // 1.3 GAM $167d9。保留网页自定义遇敌率。
            fun encounter() = if (original && combatProbability <= 0) pick(100) <= 3
                              else pick(COMBAT_PROBABILITY) == 0
            if (globalDisableFighting
                    || !sIsEnable
                    || instance == null
                    || instance.mMonsterType.isEmpty()
                    || !encounter()) {
                sIsFighting = false
                return false
            }

            // 随机添加怪物
            instance.mMonsterList.clear()
            val i = pick(3)
            (0..i).forEach {
                val x = pick(instance.mMonsterType.size)
                val res = DatLib.getRes(DatLib.ResType.ARS, 3, instance.mMonsterType[x])
                if (res is Monster) {
                    instance.mMonsterList.add(res)
                } else {
                    println("Warning: Random combat monster type mismatch - expected Monster but got ${res?.let { it::class.simpleName }}")
                }
            }

            // 洛特传奇等改版有填充为 FF 的空怪物记录。不要进入空战斗或重抽随机数。
            if (instance.mMonsterList.none { it.maxHP > 0 }) {
                sIsFighting = false
                return false
            }
            instance.mRoundCnt = 0
            instance.mMaxRound = 0 // 回合不限

            prepareForNewCombat(instance)

            return true
        }

        fun Update(delta: Long) {
            sInstance?.update(delta)
        }

        fun Draw(canvas: Canvas) {
            sInstance?.draw(canvas)
        }

        fun KeyDown(key: Int) {
            sInstance?.onKeyDown(key)
        }

        fun KeyUp(key: Int) {
            sInstance?.onKeyUp(key)
        }

        /** 玩家角色中心坐标（160×96 设备原生气槽位） */
        val sPlayerPos = arrayOf(
                Point(76, 70),
                Point(108, 66),
                Point(140, 58))

        fun ForceWin() {
            sInstance?.mCombatState = CombatState.Win
        }

        /**
         * 动态添加Player到当前战斗中
         * 用于脚本中途通过cmd_createactor添加新角色的情况
         * @param player 要添加到战斗的玩家
         */
        fun addPlayerToCombat(player: Player) {
            val instance = sInstance
            if (instance == null) {
                println("[Combat.addPlayerToCombat] No active combat instance")
                return
            }

            // 检查是否超过最大参战人数
            if (instance.mPlayerList.size >= MAX_COMBAT_PLAYERS) {
                println("[Combat.addPlayerToCombat] Combat is full (${instance.mPlayerList.size}/$MAX_COMBAT_PLAYERS), cannot add ${player.name}")
                return
            }

            // 检查Player是否已经在战斗中
            if (instance.mPlayerList.any { it.index == player.index }) {
                println("[Combat.addPlayerToCombat] Player ${player.name} is already in combat")
                return
            }

            // 将Player添加到战斗列表（转为可变列表）
            val newPlayerList = instance.mPlayerList.toMutableList()
            newPlayerList.add(player)
            instance.mPlayerList = newPlayerList

            // 确保Player血量大于0
            if (player.hp <= 0) {
                player.hp = 1
            }

            // 重置Player的Debuff状态
            player.resetDebuff()

            // 设置Player的战斗位置
            val playerIndex = newPlayerList.size - 1
            if (playerIndex < sPlayerPos.size) {
                player.setCombatPos(sPlayerPos[playerIndex].x, sPlayerPos[playerIndex].y)
            } else {
                // 如果超过3个玩家，使用最后一个位置
                val lastPos = sPlayerPos[sPlayerPos.size - 1]
                player.setCombatPos(lastPos.x, lastPos.y)
            }

            // 更新战斗UI的玩家列表
            instance.mCombatUI.setPlayerList(instance.mPlayerList)

            // 设置Player的战斗帧状态
            player.setFrameByState()

            println("[Combat.addPlayerToCombat] Successfully added ${player.name} to combat (${instance.mPlayerList.size}/$MAX_COMBAT_PLAYERS)")
        }
    }
}
