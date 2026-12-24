package fmj.lib

// 提取后的 LIB 不含 GAM 的战斗代码。按资源内容匹配，导入改名的包也适用。
// 依据见 tests/fmj_combat_reference.c，未识别的资源沿用 1.3 分支。
enum class CombatVersion(val legacy: Boolean = false, val rollCount: Int = 2001, val spiritShift: Int = 6,
                         val statLimit: Int = 99) {
    V10(true, 401), V12(true), PERFECT, FIXED_MISS, FINAL(spiritShift = 7, statLimit = 128),
    FINAL_127(spiritShift = 7, statLimit = 127), V13;

    val combatLimit get() = if (statLimit > 99) 9999 else 999

    companion object {
        fun fingerprint(lib: ByteArray): Int {
            var hash = -2128831035 // FNV-1a
            for (i in lib.indices) {
                hash = (hash xor (lib[i].toInt() and 255)) * 16777619
            }
            return hash
        }

        fun identify(hash: Int): CombatVersion {
            return when (hash) {
                // 内置 伏魔记-1.2.lib 比 1.2 的内嵌资源多一个结尾零。
                -741531683 -> V12
                // 内置异版 LIB 与 GAM 内嵌库内容不同，按各自的完整指纹登记。
                // hazx, hlsg, jmfy, mrcs, qj, rxcq, wd, yskyj, yskyj2
                166369105, -357851779, -2087725751, -1444513931, -723460332,
                1236371125, -1681233882, 1171962421, -366638877 -> FIXED_MISS
                // 虎啸飞剑、屠魔修正版的战斗字段与同名 4988 包相同，始终检查闪避。
                -1803258553, -567077707 -> FIXED_MISS
                // node scripts/fmj-combat-versions.mjs
                898366990, -2047169096, 1311482474, 1601535941, 571158383, 1356184001,
                -1895575151, 1009051293, -966648257, -79042860, 2014667031, 1960919596,
                1927540878, 1112715173, -388502246, -885446046, 1090038993, 1754910596,
                -698631575, -488718277, 27917380, 755924576, 1053095322, -1653976326,
                -485793656, -396460343, -2137481939, -1539205402, -990174541, -1559914277,
                -439454821, -557041830, 853642921, 517345379, 1078367785, 85087504,
                -484830731, -1132185768 -> FIXED_MISS
                1930709275, -46832334, 1508280876, 1745686475, 164077947, 1604885729,
                170594213, 2093981889, 1164884785, 1709828220, 1622359221 -> FINAL
                1279751692, 516848617, -725180589, -1876406005, 604017805, 1077305115,
                -107975720, 770749204 -> PERFECT
                1916372016 -> V10
                -447414577 -> V12
                -1752738619 -> FINAL_127
                else -> V13
            }
        }
    }
}
