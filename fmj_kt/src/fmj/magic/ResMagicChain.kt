package fmj.magic

import fmj.lib.DatLib
import fmj.lib.ResBase
import java.sysGetMagicReverse

/**
 * 魔法链资源
 * @author Chen
 */
class ResMagicChain : ResBase() {

    /**
     * 得到魔法总数
     * @return
     */
    private var magicSum: Int = 0

    private var mMagics: List<BaseMagic?> = listOf()

    /**
     * 返回已经学会的魔法数量
     * @return
     */
    var learnNum = 0 // 学会的魔法数量

    override fun setData(buf: ByteArray, offset: Int) {
        type = buf[offset].toInt() and 0xff
        index = buf[offset + 1].toInt() and 0xff
        magicSum = buf[offset + 2].toInt() and 0xff

        // 保留缺失的槽位，不能让后续技能提前学会或改变怪物选招的取模范围。
        mMagics = List(magicSum) { slot ->
            val pos = offset + 3 + slot * 2
            if (pos + 1 >= buf.size) null
            else DatLib.getMrsOrNull(buf[pos].toInt() and 255, buf[pos + 1].toInt() and 255)
        }
    }

    fun getMagic(index: Int): BaseMagic? = mMagics.getOrNull(index)

    fun getMagicCount(): Int {
        return mMagics.size
    }

    fun getAllLearntMagics(): Collection<BaseMagic> {
        // 低等级的零表示尚未习得。旧档的成长链峰值在 Player.decode 中恢复。
        if (learnNum <= 0) return emptyList()
        val learnt = mMagics.take(learnNum).filterNotNull()
        return if (sysGetMagicReverse()) learnt.reversed() else learnt
    }
}
