package fmj.characters

import fmj.lib.ResBase
import fmj.config.GameSettings

import java.System
import kotlin.math.pow

class ResLevelupChain : ResBase() {

    var maxLevel: Int = 0
        private set // 最高级别

    private var mLevelData = ByteArray(maxLevel * LEVEL_BYTES) // 级别数据

    private var rawData = mLevelData

    override fun setData(buf: ByteArray, offset: Int) {
        type = buf[offset].toInt() and 0xff
        index = buf[offset + 1].toInt() and 0xff
        maxLevel = buf[offset + 2].toInt() and 0xff
        if (maxLevel <= 0) {
            maxLevel = 99
        }
        mLevelData = ByteArray(maxLevel * LEVEL_BYTES)

        System.arraycopy(buf, offset + 4, mLevelData, 0, mLevelData.size)

        // 跨级偏移回绕时可能跨字段读取，保留未修正的原始字节。
        rawData = mLevelData.copyOf()

        // 伏魔记 ROM 中角色法术学满（累计达到 magicSum）后，剩余级别的
        // "已学法术数"(byte19) 被填 0；getLearnMagicNum 直接读该列并赋给
        // magicChain.learnNum，升级越过学满级别时 learnNum 归零、
        // getAllLearntMagics() 返回空，已学法术全失。加载时把该列单调
        // 非递减化（学满后保持峰值），根因修复且能救已损坏存档。
        for (lv in 2..maxLevel) {
            val prev = (lv - 2) * LEVEL_BYTES + 19
            val cur = (lv - 1) * LEVEL_BYTES + 19
            if ((mLevelData[cur].toInt() and 0xFF) < (mLevelData[prev].toInt() and 0xFF)) {
                mLevelData[cur] = mLevelData[prev]
            }
        }
    }

    fun getMaxHP(level: Int): Int {
        return if (level <= maxLevel) {
            get2BytesInt(mLevelData, level * LEVEL_BYTES - LEVEL_BYTES)
        } else 0
    }

    fun getHP(level: Int): Int {
        return if (level <= maxLevel) {
            get2BytesInt(mLevelData, 2 + level * LEVEL_BYTES - LEVEL_BYTES)
        } else 0
    }

    fun getMaxMP(l: Int): Int {
        return if (l <= maxLevel) {
            get2BytesInt(mLevelData, 4 + l * LEVEL_BYTES - LEVEL_BYTES)
        } else 0
    }

    fun getMP(l: Int): Int {
        return if (l <= maxLevel) {
            get2BytesInt(mLevelData, 6 + l * LEVEL_BYTES - LEVEL_BYTES)
        } else 0
    }

    fun getAttack(l: Int): Int {
        return if (l <= maxLevel) {
            get2BytesInt(mLevelData, 8 + l * LEVEL_BYTES - LEVEL_BYTES)
        } else 0
    }

    fun getDefend(l: Int): Int {
        return if (l <= maxLevel) {
            get2BytesInt(mLevelData, 10 + l * LEVEL_BYTES - LEVEL_BYTES)
        } else 0
    }

    fun getNextLevelExp(l: Int): Int {
        return if (l in 1..maxLevel) {
            val exp = get2BytesInt(mLevelData, 14 + l * LEVEL_BYTES - LEVEL_BYTES)
            // 如果读取的经验值无效（小于等于0），使用指数增长算法
            if (exp <= 0 && !GameSettings.useOriginalDamageFormula) {
                // 基础值100，每级增长50%，确保后期需要更多经验
                val baseExp = 100
                val growth = 1.5
                (baseExp * growth.pow(l.toDouble())).toInt()
                // 0级→1级: 100, 1级→2级: 150, 2级→3级: 225, 10级→11级: 5766
            } else {
                exp
            }
        } else 0
    }

    fun getSpeed(l: Int): Int {
        return if (l <= maxLevel) {
            mLevelData[l * LEVEL_BYTES - LEVEL_BYTES + 16].toInt() and 0xff
        } else 0
    }

    fun getLingli(l: Int): Int {
        return if (l <= maxLevel) {
            mLevelData[l * LEVEL_BYTES - LEVEL_BYTES + 17].toInt() and 0xff
        } else 0
    }

    fun getLuck(l: Int): Int {
        return if (l <= maxLevel) {
            mLevelData[l * LEVEL_BYTES - LEVEL_BYTES + 18].toInt() and 0xff
        } else 0
    }

    // GAM $2dcfc 用一个字节保存跨级数乘 20 的结果。
    // 先算出原版实际读取的行偏移，再按属性位宽求本次增量。
    private fun victoryOffset(from: Int, to: Int): Int =
        (from - 1) * LEVEL_BYTES + ((to - from) * LEVEL_BYTES and 255)

    fun wrappedNextExp(from: Int, to: Int): Int? {
        if ((to - from) * LEVEL_BYTES <= 255) return null
        return get2BytesInt(rawData, victoryOffset(from, to) + 14)
    }

    fun victoryGains(from: Int, to: Int, roll: Int): IntArray {
        val start = (from - 1) * LEVEL_BYTES
        val end = victoryOffset(from, to)
        fun wordGain(field: Int): Int =
            get2BytesInt(rawData, end + field) - get2BytesInt(rawData, start + field)
        fun byteGain(field: Int): Int =
            (rawData[end + field].toInt() and 255) - (rawData[start + field].toInt() and 255)
        fun growth(field: Int): Int {
            val delta = wordGain(field)
            val divisor = delta and 65535
            // 增量为零时原机余数寄存器依赖调用栈，网页不额外增加上限。
            return delta + if (divisor == 0) 0 else ((roll % divisor) shr 3) and 255
        }
        return intArrayOf(growth(0), growth(4), wordGain(8), wordGain(10),
            byteGain(16), byteGain(17), byteGain(18))
    }

    fun getLearnMagicNum(l: Int): Int {
        return if (l in 1..maxLevel) {
            mLevelData[l * LEVEL_BYTES - LEVEL_BYTES + 19].toInt() and 0xff
        } else 0
    }

    companion object {
        private val LEVEL_BYTES = 20 // 一个级别数据所占字节数
    }
}
