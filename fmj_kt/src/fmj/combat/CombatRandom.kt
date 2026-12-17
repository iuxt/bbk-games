package fmj.combat

import fmj.lib.DatLib

// A4988 系统页 08 的 $7093 / $6fab。GAM 启动时取 RTC 秒数，战斗间不重新播种。
// JS 的普通浮点乘法会丢失乘积低位，必须先按 32 位截断，再无符号右移。
object CombatRandom {
    var state: Int = 0
        private set
    var calls: Int = 0
        private set

    @JsName("restore")
    fun restore(value: Int) {
        state = value
        calls = 0
    }

    fun next(): Int {
        val previous = state
        state = (js("Math.imul(previous, 1103515245)") as Int) + 12345
        calls++
        return (state ushr 16) % DatLib.instance.combatVersion.rollCount
    }
}
