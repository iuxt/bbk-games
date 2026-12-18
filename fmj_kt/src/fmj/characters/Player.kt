package fmj.characters

import fmj.combat.actions.CalcDamage
import fmj.config.GameSettings
import fmj.goods.GoodsEquipment
import fmj.goods.GoodsDecorations
import fmj.goods.GoodsManage
import fmj.graphics.TextRender
import fmj.graphics.Util
import fmj.lib.DatLib
import fmj.lib.ResImage
import fmj.magic.BaseMagic
import fmj.magic.MagicAttack

import graphics.Canvas

import java.Coder
import java.ObjectInput
import java.ObjectOutput
import kotlin.math.min


class Player : FightingCharacter(), Coder {

    private var mImgHead: ResImage? = null

    lateinit var levelupChain: ResLevelupChain
        private set

    var currentExp: Int = 0 // 当前经验值

    // 原版在升满后再次超过门槛时把等级字节写成 $f3，经验门槛置零。
    // 界面和升级表索引保留可用等级，序列化时还原标记。
    private var mastered = false
    val levelCode get() = if (mastered && level == levelupChain.maxLevel) 0xf3 else level
    var wrappedNextExp: Int? = null
    val nextExp get() = when {
        mastered && level == levelupChain.maxLevel -> 0
        else -> wrappedNextExp ?: levelupChain.getNextLevelExp(level)
    }

    /**
     * 0装饰 1装饰 2护腕 3脚蹬 4手持 5身穿 6肩披 7头戴
     */
    val equipmentsArray = arrayOfNulls<GoodsEquipment>(8)

    // 原生角色记录 +3 只有一个合击法术号。更换任一饰品时覆盖，卸下时清零。
    // 旧存档没有装备先后顺序，按原网页的首槽优先规则恢复。
    private var savedCoopMagic: Int? = null
    var coopMagicIndex: Int
        get() = savedCoopMagic ?: (equipmentsArray[0] as? GoodsDecorations)?.magicIndex
            ?: (equipmentsArray[1] as? GoodsDecorations)?.magicIndex ?: 0
        set(value) { savedCoopMagic = value }

    fun equippedCoopMagic(): MagicAttack? {
        val index = coopMagicIndex
        if (index == 0) return null
        return DatLib.getRes(DatLib.ResType.MRS, 1, index, true) as? MagicAttack
    }

    // 不受限制的总属性值（用于正确处理装备加减）
    var totalMaxHP: Int = 0
    var totalMaxMP: Int = 0
    var totalAttack: Int = 0
    var totalDefend: Int = 0
    var totalSpeed: Int = 0
    var totalLingli: Int = 0
    var totalLuck: Int = 0

    internal fun refreshCombatStats() {
        attack = totalAttack
        defend = totalDefend
    }

    internal fun refreshSecondaryStats() {
        speed = totalSpeed
        lingli = totalLingli
        luck = totalLuck
    }

    // 原机生命、真气的成长上限固定为 999。已有的高数值（ROM 或装备）
    // 不应因为结算无关的属性而被削减。
    internal fun resourceLimit(current: Int): Int =
        maxOf(current, if (GameSettings.enableEnhancedLimits) 9999 else 999)

    var privateLearntMagics = arrayListOf<BaseMagic>()

    // 控制状态查看时的打印标志
    private var hasLoggedStateInfo = false

    // 记录上一次的属性值，用于变化检测
    private var lastHP = 0
    private var lastMP = 0
    private var lastMaxHP = 0
    private var lastMaxMP = 0
    private var lastAttack = 0
    private var lastDefend = 0
    private var lastSpeed = 0
    private var lastLingli = 0
    private var lastLuck = 0
    // 记录不受限制的总属性值
    private var lastTotalMaxHP = 0
    private var lastTotalMaxMP = 0
    private var lastTotalAttack = 0
    private var lastTotalDefend = 0
    private var lastTotalSpeed = 0
    private var lastTotalLingli = 0
    private var lastTotalLuck = 0

    /**
     * 记录属性变化日志
     * @param reason 变化原因
     */
    fun logAttributeChange(reason: String) {
        val hpChanged = hp != lastHP
        val mpChanged = mp != lastMP
        val maxHPChanged = maxHP != lastMaxHP
        val maxMPChanged = maxMP != lastMaxMP
        val attackChanged = attack != lastAttack
        val defendChanged = defend != lastDefend
        val speedChanged = speed != lastSpeed
        val lingliChanged = lingli != lastLingli
        val luckChanged = luck != lastLuck
        
        val totalMaxHPChanged = totalMaxHP != lastTotalMaxHP
        val totalMaxMPChanged = totalMaxMP != lastTotalMaxMP
        val totalAttackChanged = totalAttack != lastTotalAttack
        val totalDefendChanged = totalDefend != lastTotalDefend
        val totalSpeedChanged = totalSpeed != lastTotalSpeed
        val totalLingliChanged = totalLingli != lastTotalLingli
        val totalLuckChanged = totalLuck != lastTotalLuck

        if (hpChanged || mpChanged || maxHPChanged || maxMPChanged || 
            attackChanged || defendChanged || speedChanged || lingliChanged || luckChanged ||
            totalMaxHPChanged || totalMaxMPChanged || totalAttackChanged || totalDefendChanged ||
            totalSpeedChanged || totalLingliChanged || totalLuckChanged) {
            
            println("[PlayerStats] ===== ${this.name}: $reason =====")
            
            // 打印所有属性的前后对比
            println("[PlayerStats] Before: HP=$lastHP/$lastMaxHP, MP=$lastMP/$lastMaxMP")
            println("[PlayerStats] After:  HP=$hp/$maxHP, MP=$mp/$maxMP")
            
            println("[PlayerStats] Before: Attack=$lastAttack, Defend=$lastDefend, Speed=$lastSpeed")
            println("[PlayerStats] After:  Attack=$attack, Defend=$defend, Speed=$speed")
            
            println("[PlayerStats] Before: Lingli=$lastLingli, Luck=$lastLuck")
            println("[PlayerStats] After:  Lingli=$lingli, Luck=$luck")
            
            println("[PlayerStats] Before(Total): MaxHP=$lastTotalMaxHP, MaxMP=$lastTotalMaxMP")
            println("[PlayerStats] After(Total):  MaxHP=$totalMaxHP, MaxMP=$totalMaxMP")
            
            println("[PlayerStats] Before(Total): Attack=$lastTotalAttack, Defend=$lastTotalDefend")
            println("[PlayerStats] After(Total):  Attack=$totalAttack, Defend=$totalDefend")
            
            println("[PlayerStats] Before(Total): Speed=$lastTotalSpeed, Lingli=$lastTotalLingli, Luck=$lastTotalLuck")
            println("[PlayerStats] After(Total):  Speed=$totalSpeed, Lingli=$totalLingli, Luck=$totalLuck")
            
            // 显示变化量
            if (hpChanged || mpChanged || maxHPChanged || maxMPChanged) {
                println("[PlayerStats] 变化量: HP${if (hp != lastHP) " " + (if (hp > lastHP) "+" else "") + (hp - lastHP) else ""}, " +
                       "MP${if (mp != lastMP) " " + (if (mp > lastMP) "+" else "") + (mp - lastMP) else ""}, " +
                       "MaxHP${if (maxHP != lastMaxHP) " " + (if (maxHP > lastMaxHP) "+" else "") + (maxHP - lastMaxHP) else ""}, " +
                       "MaxMP${if (maxMP != lastMaxMP) " " + (if (maxMP > lastMaxMP) "+" else "") + (maxMP - lastMaxMP) else ""}")
            }
            
            if (attackChanged || defendChanged || speedChanged || lingliChanged || luckChanged) {
                println("[PlayerStats] 变化量: Attack${if (attackChanged) " " + (if (attack > lastAttack) "+" else "") + (attack - lastAttack) else ""}, " +
                       "Defend${if (defendChanged) " " + (if (defend > lastDefend) "+" else "") + (defend - lastDefend) else ""}, " +
                       "Speed${if (speedChanged) " " + (if (speed > lastSpeed) "+" else "") + (speed - lastSpeed) else ""}, " +
                       "Lingli${if (lingliChanged) " " + (if (lingli > lastLingli) "+" else "") + (lingli - lastLingli) else ""}, " +
                       "Luck${if (luckChanged) " " + (if (luck > lastLuck) "+" else "") + (luck - lastLuck) else ""}")
            }
            
            println("[PlayerStats] =====================================")

            updateLastAttributes()
        }
    }

    /**
     * 更新记录的上一次属性值
     */
    private fun updateLastAttributes() {
        lastHP = hp
        lastMP = mp
        lastMaxHP = maxHP
        lastMaxMP = maxMP
        lastAttack = attack
        lastDefend = defend
        lastSpeed = speed
        lastLingli = lingli
        lastLuck = luck
        
        // 更新总属性值记录
        lastTotalMaxHP = totalMaxHP
        lastTotalMaxMP = totalMaxMP
        lastTotalAttack = totalAttack
        lastTotalDefend = totalDefend
        lastTotalSpeed = totalSpeed
        lastTotalLingli = totalLingli
        lastTotalLuck = totalLuck
    }

    /**
     * 初始化属性记录（在角色加载后调用）
     */
    fun initAttributeTracking() {
        updateLastAttributes()
        println("[PlayerStats] ===== ${this.name}: 属性跟踪已初始化 =====")
        println("[PlayerStats] 初始状态: HP=$hp/$maxHP, MP=$mp/$maxMP")
        println("[PlayerStats] 初始状态: Attack=$attack, Defend=$defend, Speed=$speed")
        println("[PlayerStats] 初始状态: Lingli=$lingli, Luck=$luck")
        println("[PlayerStats] 初始状态(Total): MaxHP=$totalMaxHP, MaxMP=$totalMaxMP")
        println("[PlayerStats] 初始状态(Total): Attack=$totalAttack, Defend=$totalDefend")
        println("[PlayerStats] 初始状态(Total): Speed=$totalSpeed, Lingli=$totalLingli, Luck=$totalLuck")
        println("[PlayerStats] =======================================")
    }

    /**
     * 手动触发属性变化检测（用于外部修改HP/MP等情况）
     * @param reason 变化原因
     */
    fun checkAndLogAttributeChange(reason: String) {
        logAttributeChange(reason)
    }

    fun drawHead(canvas: Canvas, x: Int, y: Int) {
        if (mImgHead != null) {
            mImgHead!!.draw(canvas, 1, x, y)
        }
    }

    fun setFrameByState() {
        if (isAlive) {
            // 血量低于25%需要受伤状态
            if (isSleeping || hp < maxHP / 4) {
                fightingSprite!!.currentFrame = 11
            } else {
                fightingSprite!!.currentFrame = 1
            }
        } else {
            fightingSprite!!.currentFrame = 12
        }
    }

    override fun setData(buf: ByteArray, offset: Int) {
        type = buf[offset].toInt() and 0xFF
        index = buf[offset + 1].toInt() and 0xFF
        if (index > 0)
            mImgHead = DatLib.getRes(DatLib.ResType.PIC, 1, index) as ResImage?
        setWalkingSprite(WalkingSprite(type, buf[offset + 0x16].toInt() and 0xFF))
        fightingSprite = FightingSprite(DatLib.ResType.PIC, index)
        direction = Direction.fromInt(buf[offset + 2].toInt() and 0xFF)
        step = buf[offset + 3].toInt() and 0xff
        setPosInMap(buf[offset + 5].toInt() and 0xFF, buf[offset + 6].toInt() and 0xFF)
        val magicChainId = buf[offset + 0x17].toInt() and 0xff
        magicChain = DatLib.getMlr(1, magicChainId, true)
        magicChain?.learnNum = buf[offset + 9].toInt() and 0xff
        name = getString(buf, offset + 0x0a)
        level = buf[offset + 0x20].toInt() and 0xff
        coopMagicIndex = buf[offset + 0x23].toInt() and 255
        maxHP = get2BytesInt(buf, offset + 0x26)
        hp = get2BytesInt(buf, offset + 0x28)
        maxMP = get2BytesInt(buf, offset + 0x2a)
        mp = get2BytesInt(buf, offset + 0x2c)
        attack = get2BytesInt(buf, offset + 0x2e)
        defend = get2BytesInt(buf, offset + 0x30)
        totalSpeed = buf[offset + 0x36].toInt() and 0xff
        totalLingli = buf[offset + 0x37].toInt() and 0xff
        totalLuck = buf[offset + 0x38].toInt() and 0xff
        refreshSecondaryStats()

        // 初始化总属性值（这里还包含了装备的加成，但我们暂时这样初始化）
        totalMaxHP = maxHP
        totalMaxMP = maxMP
        totalAttack = attack
        totalDefend = defend
        currentExp = get2BytesInt(buf, offset + 0x32)
        val levelupRes = DatLib.getRes(DatLib.ResType.MLR, 2, index, true)
        levelupChain = if (levelupRes is ResLevelupChain) levelupRes else ResLevelupChain()

        var tmp = buf[offset + 0x1e].toInt() and 0xff
        if (tmp != 0) {
            val equipment = DatLib.getRes(DatLib.ResType.GRS, 6, tmp)
            equipmentsArray[0] = if (equipment is GoodsEquipment) equipment else {
                println("Warning: Failed to load equipment[0] for player $name")
                null
            }
        }

        tmp = buf[offset + 0x1f].toInt() and 0xff
        if (tmp != 0) {
            val equipment = DatLib.getRes(DatLib.ResType.GRS, 6, tmp)
            equipmentsArray[1] = if (equipment is GoodsEquipment) equipment else {
                println("Warning: Failed to load equipment[1] for player $name")
                null
            }
        }

        tmp = buf[offset + 0x1b].toInt() and 0xff
        if (tmp != 0) {
            val equipment = DatLib.getRes(DatLib.ResType.GRS, 5, tmp)
            equipmentsArray[2] = if (equipment is GoodsEquipment) equipment else {
                println("Warning: Failed to load equipment[2] for player $name")
                null
            }
        }

        tmp = buf[offset + 0x1d].toInt() and 0xff
        if (tmp != 0) {
            val equipment = DatLib.getRes(DatLib.ResType.GRS, 3, tmp)
            equipmentsArray[3] = if (equipment is GoodsEquipment) equipment else {
                println("Warning: Failed to load equipment[3] for player $name")
                null
            }
        }

        tmp = buf[offset + 0x1c].toInt() and 0xff
        if (tmp != 0) {
            val equipment = DatLib.getRes(DatLib.ResType.GRS, 7, tmp)
            equipmentsArray[4] = if (equipment is GoodsEquipment) equipment else {
                println("Warning: Failed to load equipment[4] for player $name")
                null
            }
        }

        tmp = buf[offset + 0x19].toInt() and 0xff
        if (tmp != 0) {
            val equipment = DatLib.getRes(DatLib.ResType.GRS, 2, tmp)
            equipmentsArray[5] = if (equipment is GoodsEquipment) equipment else {
                println("Warning: Failed to load equipment[5] for player $name")
                null
            }
        }

        tmp = buf[offset + 0x1a].toInt() and 0xff
        if (tmp != 0) {
            val equipment = DatLib.getRes(DatLib.ResType.GRS, 4, tmp)
            equipmentsArray[6] = if (equipment is GoodsEquipment) equipment else {
                println("Warning: Failed to load equipment[6] for player $name")
                null
            }
        }

        tmp = buf[offset + 0x18].toInt() and 0xff
        if (tmp != 0) {
            val equipment = DatLib.getRes(DatLib.ResType.GRS, 1, tmp)
            equipmentsArray[7] = if (equipment is GoodsEquipment) equipment else {
                println("Warning: Failed to load equipment[7] for player $name")
                null
            }
        }
        
        // 初始化属性跟踪
        initAttributeTracking()
    }

    fun getEquipmentByIndex(index: Int): GoodsEquipment? {
        return equipmentsArray[index]
    }

    fun getCurrentEquipment(type: Int): GoodsEquipment? {
        for (i in 0..7) {
            if (sEquipTypes[i] == type) {
                return equipmentsArray[i]
            }
        }
        return null
    }

    /**
     * 是否已经装备该装备，对装饰检测空位
     * @param type
     * @param id
     * @return
     */
    fun hasEquipt(type: Int, id: Int): Boolean {
        if (type == 6) {
            // 装饰有两个槽位（equipmentsArray[0..1]），任一槽位匹配即视为已
            // 装备：原实现的 lambda 里写了非局部 return，首轮即返回，1 号
            // 槽永远查不到"已装备"，同一装饰可以双戴、属性加成翻倍。
            for (slot in 0..1) {
                equipmentsArray[slot]?.let {
                    if (it.type == type && it.index == id) {
                        return true
                    }
                }
            }
            return false
        }

        for (i in 2..7) {
            equipmentsArray[i]?.let {
                if (it.type == type && it.index == id) {
                    return true
                }
            }
        }
        return false
    }

    private fun putOnAt(goods: GoodsEquipment, index: Int) {
        if (equipmentsArray[index] == null) {
            goods.putOn(this)
            equipmentsArray[index] = goods
            logAttributeChange("穿上装备: ${goods.name} (位置$index)")
        }
    }

    /**
     * 穿上goods装备
     * @param goods
     */
    fun putOn(goods: GoodsEquipment, at: Int? = null) {
        if (!goods.canPlayerUse(index)) return
        at?.let {
            putOnAt(goods, at)
            return
        }

        for (i in 0..7) {
            if (goods.type == sEquipTypes[i]) {
                if (equipmentsArray[i] == null) { // 适用2个装饰
                    goods.putOn(this)
                    equipmentsArray[i] = goods
                    logAttributeChange("穿上装备: ${goods.name} (类型${goods.type})")
                    break
                }
            }
        }
    }

    /**
     * 脱下类型号为type的装备
     * @param type
     */
    fun takeOff(type: Int, index: Int? = null) {
        index?.let {
            takeOffByIndex(it)
            return
        }
        for (i in 0..7) {
            if (type == sEquipTypes[i]) {
                if (equipmentsArray[i] != null) {
                    val equipment = equipmentsArray[i]!!
                    equipment.takeOff(this)
                    equipmentsArray[i] = null
                    logAttributeChange("脱下装备: ${equipment.name} (类型$type)")
                    break
                }
            }
        }
    }

    private fun takeOffByIndex(index: Int) {
        val equipment = equipmentsArray[index]
        if (equipment != null) {
            equipment.takeOff(this)
            equipmentsArray[index] = null
            logAttributeChange("脱下装备: ${equipment.name} (位置$index)")
        }
    }

    /**
     * type型装备位置是否已经有装备
     * @param type 装备类型号
     * @return 是否有空
     */
    fun hasSpace(type: Int): Boolean {
        if (type == 6) { // 饰品
            return equipmentsArray[0] == null || equipmentsArray[1] == null
        } else {
            for (i in 0..7) {
                if (sEquipTypes[i] == type && equipmentsArray[i] == null) {
                    return true
                }
            }
        }
        return false
    }

    fun drawState(canvas: Canvas, page: Int) {
        // 160×96 设备原生的两页属性面板（上游 H5 改屏时重设计成单页
        // 10+ 行、行距 19，内容画到 y=194 超出屏幕；PAGEUP/PAGEDOWN
        // 翻页由各界面处理）。
        canvas.drawLine(37, 10, 37, 87, Util.sBlackPaint)
        if (page == 0) {
            TextRender.drawText(canvas, "等级   $level", 41, 4)
            // 右栏只有 119 像素，四位数的当前值和上限同时出现时缩短间距。
            fun resource(label: String, value: Int, limit: Int, y: Int) {
                val numbers = "$value/$limit"
                val gap = " ".repeat((10 - numbers.length).coerceIn(0, 3))
                TextRender.drawText(canvas, "$label$gap$numbers", 41, y)
            }
            resource("生命", hp, maxHP, 23)
            resource("真气", mp, maxMP, 41)
            TextRender.drawText(canvas, "攻击力 $attack", 41, 59)
            TextRender.drawText(canvas, "防御力 $defend", 41, 77)
        } else if (page == 1) {
            TextRender.drawText(canvas, "经验值", 41, 4)
            val w = Util.drawSmallNum(canvas, currentExp, 97, 4)
            TextRender.drawText(canvas, "/", 97 + w + 2, 4)
            Util.drawSmallNum(canvas, nextExp, 97 + w + 9, 10)
            TextRender.drawText(canvas, "身法   $speed", 41, 23)
            TextRender.drawText(canvas, "灵力   $lingli", 41, 41)
            TextRender.drawText(canvas, "吉运   $luck", 41, 59)
            val sb = StringBuilder("免疫   ")
            val tmp = StringBuilder()
            if (hasBuff(FightingCharacter.BUFF_MASK_DU)) tmp.append('毒')
            if (hasBuff(FightingCharacter.BUFF_MASK_LUAN)) tmp.append('乱')
            if (hasBuff(FightingCharacter.BUFF_MASK_FENG)) tmp.append('封')
            if (hasBuff(FightingCharacter.BUFF_MASK_MIAN)) tmp.append('眠')
            if (tmp.isNotEmpty()) sb.append(tmp) else sb.append('无')
            TextRender.drawText(canvas, sb.toString(), 41, 77)
        }
    }

    override fun decode(coder: ObjectInput) {
        type = coder.readInt()
        index = coder.readInt()
        if (index > 0)
            mImgHead = DatLib.getRes(DatLib.ResType.PIC, 1, index) as ResImage?
        levelupChain = DatLib.getRes(DatLib.ResType.MLR, 2, index, true) as ResLevelupChain? ?: ResLevelupChain()
        setWalkingSprite(WalkingSprite(type, coder.readInt()))
        fightingSprite = FightingSprite(DatLib.ResType.PIC, index)
        direction = Direction.fromInt(coder.readInt())
        step = coder.readInt()
        setPosInMap(coder.readInt(), coder.readInt())
        magicChain = DatLib.getMlr(1, coder.readInt(), true)
        magicChain?.learnNum = coder.readInt()
        name = coder.readString()
        val savedLevel = coder.readInt()
        mastered = savedLevel == 0xf3 && levelupChain.maxLevel in 1..242
        level = if (mastered) levelupChain.maxLevel else savedLevel
        // 防御：修复前的存档可能已把 magicChain.learnNum 存坏（如 0），读档
        // 后按当前等级的 levelupChain 峰值校正，避免要再升一级才恢复法术。
        magicChain?.let {
            val peak = levelupChain.getLearnMagicNum(level)
            if (peak > it.learnNum) {
                it.learnNum = peak
            }
        }
        rawStatWrite = coder.version >= 7 && GameSettings.useOriginalDamageFormula
        maxHP = coder.readInt()
        hp = coder.readInt()
        maxMP = coder.readInt()
        mp = coder.readInt()
        attack = coder.readInt()
        defend = coder.readInt()
        speed = coder.readInt()
        lingli = coder.readInt()
        luck = coder.readInt()
        rawStatWrite = false
        currentExp = coder.readInt()
        for (i in 0..7) {
            val type = coder.readInt()
            val index = coder.readInt()
            if (type != 0 && index != 0) {
                equipmentsArray[i] = DatLib.getRes(DatLib.ResType.GRS, type, index) as GoodsEquipment?
            }
        }
        val size = coder.readInt()
        for (i in 0 until size) {
            val type = coder.readInt()
            val index = coder.readInt()
            // Skip invalid magic resources (type 0 or index 0)
            if (type > 0 && index > 0) {
                try {
                    val magic = DatLib.getMrsOrNull(type, index)
                    if (magic != null) {
                        privateLearntMagics.add(magic)
                    }
                } catch (e: Exception) {
                    println("WARNING: Failed to load magic type=$type, index=$index: ${e.message}")
                }
            }
        }
        if (coder.version >= 3) {
            buff.decode(coder)
            debuff.decode(coder)
            atbuff.decode(coder)
        }

        // 版本6：添加总属性值
        if (coder.version >= 6) {
            totalMaxHP = coder.readInt()
            totalMaxMP = coder.readInt()
            // 诅咒装备能把总值减至负数。存档按 16 位无符号读取，
            // 仅在实际值已被截到零时还原负数，保证卸装后能恢复原属性。
            fun readTotal(visible: Int): Int {
                val raw = coder.readInt()
                return if (visible == 0 && raw >= 0x8000) raw - 0x10000 else maxOf(visible, raw)
            }
            totalAttack = readTotal(attack)
            totalDefend = readTotal(defend)
            totalSpeed = readTotal(speed)
            totalLingli = readTotal(lingli)
            totalLuck = readTotal(luck)
            // v6 起存档另存了换装前后的真实总值，读档即恢复旧上限隐藏的部分。
            if (GameSettings.extendedStats) refreshSecondaryStats()
            if (GameSettings.enableEnhancedLimits && coder.version >= 7) {
                if (attack == 999) attack = totalAttack
                if (defend == 999) defend = totalDefend
            }

            // 确保总值不小于当前值
            if (totalMaxHP < maxHP) totalMaxHP = maxHP
            if (totalMaxMP < maxMP) totalMaxMP = maxMP
            if (coder.version == 6) {
                // 只修正旧引擎保存时仍穿着的装备。已卸下的装备没有残留差额。
                equipmentsArray.filterNotNull().forEach { it.correctLegacyStats(this) }
            }
        } else {
            // 兼容旧版本：使用当前属性值初始化
            totalMaxHP = maxHP
            totalMaxMP = maxMP
            totalAttack = attack
            totalDefend = defend
            totalSpeed = speed
            totalLingli = lingli
            totalLuck = luck
        }
    }

    override fun encode(out: ObjectOutput) {
        out.writeInt(type)
        out.writeInt(index)
        out.writeInt(walkingSpriteId)
        out.writeInt(direction.v)
        out.writeInt(step)
        out.writeInt(posInMap.x)
        out.writeInt(posInMap.y)
        out.writeInt(magicChain?.index ?: 0)
        magicChain?.let {
            out.writeInt(it.learnNum)
        }
        out.writeString(name)
        out.writeInt(levelCode)
        out.writeInt(maxHP)
        out.writeInt(hp)
        out.writeInt(maxMP)
        out.writeInt(mp)
        out.writeInt(attack)
        out.writeInt(defend)
        out.writeInt(speed)
        out.writeInt(lingli)
        out.writeInt(luck)
        out.writeInt(currentExp)
        for (i in 0..7) {
            equipmentsArray[i]?.let {
                out.writeInt(it.type)
                out.writeInt(it.index)
            } ?: run {
                out.writeInt(0)
                out.writeInt(0)
            }
        }
        out.writeInt(privateLearntMagics.size)
        privateLearntMagics.forEach {
            out.writeInt(it.type)
            out.writeInt(it.index)
        }
        buff.encode(out)
        debuff.encode(out)
        atbuff.encode(out)

        // 版本6：保存总属性值
        out.writeInt(totalMaxHP)
        out.writeInt(totalMaxMP)
        out.writeInt(totalAttack)
        out.writeInt(totalDefend)
        out.writeInt(totalSpeed)
        out.writeInt(totalLingli)
        out.writeInt(totalLuck)
    }

    // 脚本可以直接改写角色记录 +4/+5。保存相对饰品的差值，换装仍按增量结算。
    var turnHpAdjustment = 0
    var turnMpAdjustment = 0

    fun turnRecovery(hp: Boolean): Int {
        var amount = if (hp) turnHpAdjustment else turnMpAdjustment
        for (i in 0..1) {
            val item = equipmentsArray[i] as? GoodsDecorations ?: continue
            amount += if (hp) item.mHp else item.mMp
        }
        return amount and 255
    }

    // GAM $699b。攻击状态掩码和持续回合是两个独立字节，脚本可按任意顺序写入。
    fun scriptAttribute(type: Int): Int = when (type) {
        0 -> levelCode
        1 -> attack
        2 -> defend
        3 -> speed
        4 -> hp
        5 -> mp
        6 -> currentExp
        7 -> lingli
        8 -> luck
        9 -> atbuff.buffs.maxOf { it.round }
        10 -> buff.mask()
        11 -> atbuff.mask()
        12 -> coopMagicIndex
        13 -> turnRecovery(true)
        14 -> turnRecovery(false)
        23 -> maxHP
        24 -> maxMP
        else -> 0
    }

    // GAM $a2f8 原样赋值，$a891 先在对应位宽内相加，再调用 $21fe3 检查上限。
    fun writeScriptAttribute(type: Int, operand: Int, add: Boolean) {
        if (type !in 0..(if (add) 11 else 16)) return
        val lib = DatLib.instance
        if (lib.combatVersion == fmj.lib.CombatVersion.V12 && type >= (if (add) 10 else 15)) return
        val clamp = add && lib.clampAttributeAdd
        val field = when {
            add && type >= 10 -> type + 13
            !add && type >= 15 -> type + 8
            else -> type
        }
        // 扩展模式按有符号增量加到总值，不让 255 + 1 回绕成 0，
        // 也不让剧情加点覆盖当前装备超出上限的部分。
        if (add && GameSettings.extendedStats && (field == 3 || field == 7 || field == 8)) {
            when (field) {
                3 -> totalSpeed = changeStat(totalSpeed, operand)
                7 -> totalLingli = changeStat(totalLingli, operand)
                8 -> totalLuck = changeStat(totalLuck, operand)
            }
            refreshSecondaryStats()
            return
        }
        val hpLimit = resourceLimit(maxHP)
        val mpLimit = resourceLimit(maxMP)
        val mask = if (field in 1..2 || field in 4..6 || field >= 23) 65535 else 255
        val value = (operand + if (add) scriptAttribute(field) else 0) and mask
        rawStatWrite = !clamp
        try {
            when (field) {
                0 -> {
                    mastered = false
                    wrappedNextExp = null
                    level = value
                }
                1 -> { attack = value; totalAttack = attack }
                2 -> { defend = value; totalDefend = defend }
                3 -> { speed = value; totalSpeed = speed }
                4 -> hp = value
                5 -> mp = value
                6 -> currentExp = value
                7 -> { lingli = value; totalLingli = lingli }
                8 -> { luck = value; totalLuck = luck }
                9 -> atbuff.buffs.forEach { it.round = value }
                10 -> buff = BuffMan.fromRoundAndMask(0, value)
                11 -> setAtbuff(value, scriptAttribute(9))
                12 -> coopMagicIndex = value
                13 -> turnHpAdjustment = (turnHpAdjustment + value - turnRecovery(true)) and 255
                14 -> turnMpAdjustment = (turnMpAdjustment + value - turnRecovery(false)) and 255
                23 -> {
                    // 仅 ATTRIBSET 保留原生命，普通换装和 ATTRIBADD 仍同步降低生命。
                    val previous = hp
                    maxHP = value
                    totalMaxHP = maxHP
                    if (!clamp) hp = previous
                }
                24 -> { maxMP = value; totalMaxMP = maxMP }
            }
        } finally {
            rawStatWrite = false
        }
        if (clamp) {
            if (maxHP > hpLimit) { maxHP = hpLimit; totalMaxHP = maxHP }
            if (maxMP > mpLimit) { maxMP = mpLimit; totalMaxMP = maxMP }
            if (hp > maxHP) hp = maxHP
            if (mp > maxMP) mp = maxMP
            if (attack > playerCombatLimit) { attack = playerCombatLimit; totalAttack = attack }
            if (defend > playerCombatLimit) { defend = playerCombatLimit; totalDefend = defend }
            if (speed > playerStatLimit) { speed = playerStatLimit; totalSpeed = speed }
            if (lingli > playerStatLimit) { lingli = playerStatLimit; totalLingli = lingli }
            if (luck > playerStatLimit) { luck = playerStatLimit; totalLuck = luck }
        }
    }

    fun setLevel(level: Int) {
        mastered = false
        wrappedNextExp = null
        this.level = min(level, levelupChain.maxLevel)
    }

    override fun getAllMagics(): Collection<BaseMagic> {
        return privateLearntMagics + super.getAllMagics()
    }

    fun learnMagic(magic: BaseMagic) {
        privateLearntMagics.add(magic)
    }

    // GAM $2c606、$2e655。结算一场胜利，返回是否应显示升级画面。
    fun gainVictoryExp(reward: Int): Boolean {
        currentExp = (currentExp + reward) and 65535
        val chain = levelupChain
        if (level !in 1..chain.maxLevel || nextExp == 0 || currentExp <= nextExp) return false
        if (level == chain.maxLevel) {
            CalcDamage.roll()
            wrappedNextExp = null
            mastered = true
            hp = maxHP
            mp = maxMP
            return true
        }
        var remaining = currentExp
        var target = level
        var lastCost = 0
        while (target < chain.maxLevel) {
            val cost = chain.getNextLevelExp(target)
            if (remaining <= cost) break
            remaining -= cost
            lastCost = cost
            target++
        }
        if (target == level) return false
        // 循环用临时余额判定跨级数，写回时只减去最后跨过的那一级。
        currentExp -= lastCost
        val gains = chain.victoryGains(level, target, CalcDamage.roll())
        wrappedNextExp = chain.wrappedNextExp(level, target)
        level = target
        totalMaxHP = ((totalMaxHP + gains[0]) and 65535).coerceAtMost(resourceLimit(maxHP))
        totalMaxMP = ((totalMaxMP + gains[1]) and 65535).coerceAtMost(resourceLimit(maxMP))
        // 字段先按原机位宽写回，再受角色上限约束。未溢出时保留装备的隐藏加成。
        fun add(visible: Int, total: Int, gain: Int, mask: Int): Int {
            if (mask == 255 && GameSettings.extendedStats) return changeStat(total, gain)
            val next = visible + gain
            return if (next in 0..mask) total + gain else next and mask
        }
        totalAttack = add(attack, totalAttack, gains[2], 65535)
        totalDefend = add(defend, totalDefend, gains[3], 65535)
        totalSpeed = add(speed, totalSpeed, gains[4], 255)
        totalLingli = add(lingli, totalLingli, gains[5], 255)
        totalLuck = add(luck, totalLuck, gains[6], 255)
        maxHP = totalMaxHP
        maxMP = totalMaxMP
        refreshCombatStats()
        refreshSecondaryStats()
        hp = maxHP
        mp = maxMP
        magicChain?.learnNum = chain.getLearnMagicNum(level)
        return true
    }

    fun levelUp(to: Int) {
        if (to <= level )
            return
        val cl = level
        val c = levelupChain
        val p = this

        wrappedNextExp = null
        p.level = to

        // 更新不受限制的总属性值
        val hpIncrease = c.getMaxHP(to) - c.getMaxHP(cl)
        val mpIncrease = c.getMaxMP(to) - c.getMaxMP(cl)
        val attackIncrease = c.getAttack(to) - c.getAttack(cl)
        val defendIncrease = c.getDefend(to) - c.getDefend(cl)
        val speedIncrease = c.getSpeed(to) - c.getSpeed(cl)
        val lingliIncrease = c.getLingli(to) - c.getLingli(cl)
        val luckIncrease = c.getLuck(to) - c.getLuck(cl)

        p.totalMaxHP += hpIncrease
        p.totalMaxMP += mpIncrease
        p.totalAttack += attackIncrease
        p.totalDefend += defendIncrease
        p.totalSpeed = changeStat(p.totalSpeed, speedIncrease)
        p.totalLingli = changeStat(p.totalLingli, lingliIncrease)
        p.totalLuck = changeStat(p.totalLuck, luckIncrease)

        // 应用到实际属性（受限制）
        p.maxHP = p.totalMaxHP
        p.maxMP = p.totalMaxMP
        p.refreshCombatStats()
        p.refreshSecondaryStats()

        p.hp = p.maxHP
        p.mp = p.maxMP
        p.magicChain?.learnNum = c.getLearnMagicNum(to)

        logAttributeChange("升级: Level $cl -> $to (HP恢复满, MP恢复满)")
        
        // 输出详细的升级增量信息
        println("[LevelUp] 升级增量: MaxHP+$hpIncrease, MaxMP+$mpIncrease, Attack+$attackIncrease")
        println("[LevelUp] 升级增量: Defend+$defendIncrease, Speed+$speedIncrease, Lingli+$lingliIncrease, Luck+$luckIncrease")
    }

    companion object {
        // 装备可以让总值暂时超过 255 或小于零，永久增减不能吞掉这部分差额。
        internal fun changeStat(total: Int, delta: Int): Int =
            if (GameSettings.extendedStats) (total + delta).coerceIn(minOf(total, 0), maxOf(total, 255))
            else total + delta

        /** 装备界面从左至右的装备类型号 */
        val sEquipTypes = intArrayOf(6, 6, 5, 3, 7, 2, 4, 1)

        var sGoodsList = GoodsManage()

        var sMoney = 0
    }

}
