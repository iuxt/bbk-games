package fmj.script

import fmj.DebugLogger
import java.ObjectInput
import java.ObjectOutput
import java.sysInitBoxMapping
import java.sysAddBoxMapping
import java.sysLoadBoxMappingsIntoKotlin

object ScriptResources {

    // 事件号与变量地址同为 16 位。旧档只保存 1..2400，《盗墓录》还使用 8617。
    val globalEvents = BooleanArray(1 shl 16)

    /**
     * 全局变量0-199,局部变量200-239,脚本用无符号 16 位寻址（如《牛妞历险记》的 999）
     */
    val variables = IntArray(1 shl 16)
    
    /**
     * 宝箱位置到事件ID的映射表
     * key: "mapType_mapIndex_x_y_boxType_boxIndex" 格式的唯一标识符
     * value: 对应的全局事件ID (如1004、1005等)
     * 
     * 这个映射表用于记录每个宝箱对应的事件ID，
     * 通过动态学习建立映射，并持久化到存档中
     */
    private val boxEventMapping = mutableMapOf<String, Int>()
    
    /**
     * 当前正在触发的宝箱信息（临时变量）
     */
    data class TriggeringBoxInfo(
        val mapType: Int,
        val mapIndex: Int,
        val npcId: Int,
        val boxType: Int,
        val boxIndex: Int,
        val x: Int,
        val y: Int
    ) {
        fun toKey(): String = "${mapType}_${mapIndex}_${x}_${y}_${boxType}_${boxIndex}"
    }
    
    var currentTriggeringBox: TriggeringBoxInfo? = null

    /**
     * 初始化局部变量
     */
    fun initLocalVar() {
        for (i in 200..239) {
            variables[i] = 0
        }
    }

    /**
     * 安全获取变量值，越界时返回0
     */
    fun getVariable(index: Int): Int {
        return if (index >= 0 && index < variables.size) {
            variables[index]
        } else {
            println("[ScriptResources] Warning: variable[$index] out of bounds (size=${variables.size}), returning 0")
            0
        }
    }

    /**
     * 安全设置变量值，越界时忽略
     */
    fun setVariable(index: Int, value: Int) {
        if (index >= 0 && index < variables.size) {
            variables[index] = value
        } else {
            println("[ScriptResources] Warning: variable[$index] out of bounds (size=${variables.size}), ignoring set")
        }
    }

    /**
     * 初始化全局变量
     */
    fun initGlobalVar() {
        for (i in 0..199) {
            variables[i] = 0
        }
        // 初始化扩展变量区域
        variables.fill(0, 240)
    }

    /**
     * 初始化全局事件
     */
    fun initGlobalEvents() {
        globalEvents.fill(false)
        currentTriggeringBox = null
        // 新游戏时清空宝箱映射
        boxEventMapping.clear()
        
        // 初始化JavaScript端的宝箱映射
        initBoxMappingFromJS()
    }
    
    /**
     * 设置宝箱与事件ID的映射关系
     */
    fun setBoxEventMapping(boxKey: String, eventId: Int) {
        if (!boxEventMapping.containsKey(boxKey)) {
            boxEventMapping[boxKey] = eventId
            println("[BOX_MAPPING] Established: $boxKey -> Event $eventId")
            
            // 通过外部函数保存到Cookie
            try {
                sysAddBoxMapping(boxKey, eventId)
            } catch (e: Exception) {
                println("[BOX_MAPPING] Failed to save to cookie: ${e.message}")
            }
        }
    }
    
    /**
     * 获取宝箱对应的事件ID
     */
    fun getBoxEventId(boxKey: String): Int? {
        return boxEventMapping[boxKey]
    }
    
    /**
     * 检查宝箱是否已被收集
     */
    fun isBoxCollected(boxKey: String): Boolean {
        val eventId = boxEventMapping[boxKey]
        return if (eventId != null) {
            globalEvents[eventId]
        } else {
            false
        }
    }

    /**
     * 将全局事件num标志设置为true
     * @param num 脚本中的无符号 16 位事件号
     */
    fun setEvent(num: Int) {
        globalEvents[num] = true
    }

    /**
     * 将全局事件num标志设置为false
     */
    fun clearEvent(num: Int) {
        globalEvents[num] = false
    }

    fun write(out: ObjectOutput) {
        // 写全局事件
        for (i in 1..2400) {
            out.writeBoolean(globalEvents[i])
        }

        // 写全局变量&局部变量
        for (i in 0..239) {
            out.writeInt(variables[i])
        }
        // v10 追加非零扩展变量。保留带符号值，不为每个空地址写入数据。
        var count = 0
        for (i in 240 until variables.size) if (variables[i] != 0) ++count
        out.writeInt(count)
        for (i in 240 until variables.size) if (variables[i] != 0) {
            out.writeInt(i)
            out.writeLong(variables[i].toLong())
        }
        // v11 仅追加旧格式未覆盖且已触发的事件号。
        val extra = globalEvents.indices.filter { it !in 1..2400 && globalEvents[it] }
        out.writeInt(extra.size)
        for (id in extra) out.writeInt(id)
    }

    fun read(coder: ObjectInput) {
        readInto(coder, globalEvents, variables)
        currentTriggeringBox = null
        boxEventMapping.clear()
        initBoxMappingFromJS()
    }

    internal fun readInto(coder: ObjectInput, globalEvents: BooleanArray, variables: IntArray) {
        // 旧档没有扩展标志，不能继承上一次游戏的状态。
        globalEvents.fill(false)
        for (i in 1..2400) {
            globalEvents[i] = coder.readBoolean()
        }

        // 读全局变量&局部变量（保持兼容性，只读取原有的240个变量）
        for (i in 0..239) {
            variables[i] = coder.readInt()
        }
        // 扩展变量区域初始化为0
        variables.fill(0, 240)

        if (coder.version >= 10) {
            var previous = 239
            repeat(coder.readInt()) {
                val address = coder.readInt()
                require(address > previous && address < variables.size) { "无效的剧情变量地址" }
                variables[address] = coder.readLong().toInt()
                previous = address
            }
        }
        if (coder.version >= 11) {
            var previous = -1
            repeat(coder.readInt()) {
                val id = coder.readInt()
                require(id > previous && id !in 1..2400 && id < globalEvents.size) { "无效的扩展事件号" }
                globalEvents[id] = true
                previous = id
            }
        }
    }
    
    /**
     * 从JavaScript端初始化宝箱映射
     */
    private fun initBoxMappingFromJS() {
        try {
            // 初始化JavaScript端（自动识别游戏MOD）
            sysInitBoxMapping()
            
            // 通过回调函数加载映射
            sysLoadBoxMappingsIntoKotlin { key, value ->
                boxEventMapping[key] = value
            }
            
            println("[BOX_MAPPING] Loaded ${boxEventMapping.size} mappings from JavaScript/Cookie")
        } catch (e: Exception) {
            println("[BOX_MAPPING] Failed to load from JavaScript: ${e.message}")
        }
    }
}
