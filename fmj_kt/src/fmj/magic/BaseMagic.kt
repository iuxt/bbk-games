package fmj.magic

import fmj.characters.FightingCharacter
import fmj.lib.DatLib
import fmj.lib.ResBase
import fmj.lib.ResSrs

abstract class BaseMagic : ResBase() {

    // 部分改版的 MRS 记录头与索引表不符。回放使用索引表，原始字段仍供战斗计算使用。
    internal var resourceId: DatLib.Res? = null
        private set

    /**
     * 获取魔法的持续回合
     * @return
     */
    var roundNum: Int = 0
        private set // 持续回合

    /**
     * 魔方是否影响全体
     * @return
     */
    var isForAll: Boolean = false
        private set // 是否影响全体

    /**
     * 魔方耗费真气
     * @return
     */
    var costMp: Int = 0
        private set // 耗费真气

    /**
     * 战斗中使用魔法时播放的动画
     * @return
     */
    var magicAni: ResSrs? = null
        private set // 魔法动画

    var magicName: String = ""
        private set // 魔法名

    var magicDescription: String = ""
        private set  // 魔方描述

    protected abstract fun setOtherData(buf: ByteArray, offset: Int)

    override fun setData(buf: ByteArray, offset: Int) = readMagic(buf, offset, buf.size)

    internal fun readMagic(buf: ByteArray, offset: Int, end: Int, id: DatLib.Res? = null) {
        resourceId = id
        type = buf[offset].toInt() and 0xFF
        index = buf[offset + 1].toInt() and 0xFF
        roundNum = buf[offset + 3].toInt() and 0x7f
        isForAll = buf[offset + 3].toInt() and 0x80 != 0
        costMp = buf[offset + 4].toInt() and 0xFF // 无符号：百火炼金术等高耗蓝读成负数会反向回蓝
        val aniRes = DatLib.getRes(DatLib.ResType.SRS, 2, buf[offset + 5].toInt() and 0xFF, false)
        magicAni = if (aniRes is ResSrs) aniRes else {
            println("Warning: Failed to load magic animation SRS for magic ${buf[offset + 5].toInt() and 0xFF}")
            ResSrs() // 使用空的 ResSrs
        }
        magicName = getFieldString(buf, offset + 6, minOf(offset + 0x12, end))
        // 不同版本的说明长度不一，按 MRS 长度和下一资源位置取较小边界。
        val len = buf[offset + 2].toInt() and 0xff
        magicDescription = getFieldString(buf, offset + 0x1a, minOf(offset + len, end))
        setOtherData(buf, offset)
    }

    open fun use(src: FightingCharacter, dst: FightingCharacter) {

    }

}
