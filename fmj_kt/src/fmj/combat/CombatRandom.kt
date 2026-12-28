package fmj.combat

import fmj.lib.DatLib
import java.random

// A4988 系统页 08 的 $7093 / $6fab。网页端只在启动和读档时换种子。
// JS 的普通浮点乘法会丢失乘积低位，必须先按 32 位截断，再无符号右移。
object CombatRandom {
    var state: Int = 0
        private set
    var calls: Int = 0
        private set

    fun reseed() {
        // 保留全部 32 位，避免 Double.toInt() 将高半区的值都截成 Int.MAX_VALUE。
        val seed = random() * 4294967296.0
        restore(js("seed | 0") as Int)
    }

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
