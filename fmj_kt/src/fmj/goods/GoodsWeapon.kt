package fmj.goods

import fmj.characters.BuffMan
import fmj.characters.Player
import fmj.lib.ResSrs


/**
 * 07武器类
 * @author Chen
 */
class GoodsWeapon : GoodsEquipment(), Throwable {
    override val ani = ResSrs()
    override var affectMp: Int = 0
        private set
    override var affectHp: Int = 0
        private set
    override var buff = BuffMan()
        private set

    override fun setOtherData(buf: ByteArray, offset: Int) {
        super.setOtherData(buf, offset)
        // 伏魔记 1.3 GAM @0x40b7f：低 7 位是攻击，其余位表示原始属性字节非零。
        // 直接检查原始字节，避免原码 0x80 被解码为 0。
        var damage = mat and 0x7f
        if (buf[offset + 24].toInt() != 0) damage += 128  // 防御
        if (buf[offset + 23].toInt() != 0) damage += 256  // 生命上限
        if (buf[offset + 22].toInt() != 0) damage += 512  // 真气上限
        if (buf[offset + 27].toInt() != 0) damage += 1024 // 身法
        if (buf[offset + 26].toInt() != 0) damage += 2048 // 灵力
        if (buf[offset + 29].toInt() != 0) damage += 4096 // 幸运
        if (mBitEffect != 0) damage += 8192
        affectHp = damage
        buff = BuffMan.fromRoundAndMask(sumRound, mBitEffect and 0x0f)
    }

    override fun effectAll(): Boolean = mBitEffect and 0x10 != 0

    override fun putOn(p: Player) {
        if (!canPlayerUse(p.index)) return
        super.putOn(p)
        p.setAtbuff(mBitEffect, sumRound)
    }

    override fun takeOff(p: Player) {
        super.takeOff(p)
        p.resetAtbuff()
    }

    fun attackAll(): Boolean {
        return mBitEffect and 0x10 != 0
    }
}
