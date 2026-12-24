package fmj.magic

import fmj.lib.DatLib
import fmj.lib.ResBase
import kotlin.math.min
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
        return getAllLearntMagics(false) // Default behavior for Player
    }
    
    fun getAllLearntMagics(isMonster: Boolean): Collection<BaseMagic> {
        // 安全检查：如果魔法列表为空或未初始化，返回空列表
        if (mMagics.isEmpty() || magicSum == 0) {
            return emptyList()
        }
        
        if (learnNum == 0) {
            if (isMonster) {
                return emptyList() // Monster with no learned magic should return empty
            } else {
                learnNum = mMagics.size // Player behavior: learn all available magic
            }
        }
        
        // 安全的范围检查
        val actualLearnNum = min(learnNum, min(magicSum, mMagics.size))
        if (actualLearnNum <= 0) {
            return emptyList()
        }
        
        val magicss = mMagics.take(actualLearnNum).filterNotNull()
        val magicReverse = sysGetMagicReverse()
        if (magicReverse) {
            return magicss.reversed()
        }
        return magicss
    }
}
