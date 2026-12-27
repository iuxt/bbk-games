package fmj.scene

import fmj.characters.NPC
import fmj.characters.Player
import fmj.characters.SceneObj
import fmj.goods.GoodsManage
import fmj.combat.Combat
import fmj.combat.CombatRandom
import fmj.lib.DatLib
import fmj.script.ScriptProcess
import fmj.views.Game
import fmj.DebugLogger
import fmj.Global
import fmj.config.GameSettings
import fmj.script.ScriptResources
import java.ObjectInputStream
import java.hexDecode
import java.ObjectInput
import java.ObjectOutput
import java.readArray
import java.writeArray
import kotlin.sequences.sequence

object SaveLoadGame {
    // 旧版写入 0x67736176，但 writeInt 始终只保留低 16 位。
    const val magicNum = 0x6176
    const val version = 11

    /**
     * 是否开始新游戏
     */
    var startNewGame = true

    /**
     * 当前地图编号
     */
    var MapType = 1
    var MapIndex = 1

    /**
     * 屏幕左上角在地图中的位置
     */
    var MapScreenX = 1
    var MapScreenY = 1

    /**
     * 当前脚本编号
     */
    var ScriptType = 1
    var ScriptIndex = 1

    /**
     * 场景名称
     */
    var SceneName = ""

    var NpcObjs: Array<NPC> = arrayOf()
    internal var npcEventElapsed = 0L
    internal const val NPC_EVENT_INTERVAL = 450
    var scriptProcess: ScriptProcess? = null

    var playerDb: MutableList<Player> = arrayListOf()

    var allowTossArm = true

    fun loadPlayers() {
        playerDb = sequence {
            (0..25).forEach {
                yield(DatLib.getRes(DatLib.ResType.ARS, 1, it, true) as Player?)
            }
        }.filterNotNull().toMutableList()
    }

    fun getPlayerByIndex(index: Int): Player? {
        for (p in playerDb) {
            if (p.index == index)
                return p
        }
        return null
    }

    fun write(game: Game, out: ObjectOutput) {
        DebugLogger.SaveLoad.saveStarted(-1, SceneName)
        
        out.writeString(SceneName)
        val actorNum = game.playerList.size
        out.writeInt(actorNum)
        for (i in 0 until actorNum) {
            out.writeInt(game.playerList[i].index)
        }
        out.writeInt(magicNum)
        out.writeInt(version)
        out.writeInt(MapType)
        out.writeInt(MapIndex)
        
        // 🔧 检查并修正存档时的屏幕位置坐标
        val safeScreenX = if (MapScreenX < 0 || MapScreenX > 1000) {
            DebugLogger.warn(DebugLogger.Tags.SAVE_LOAD, "FixSaveScreenPos", 
                "存档时修正异常的MapScreenX: $MapScreenX -> 4")
            4
        } else MapScreenX
        
        val safeScreenY = if (MapScreenY < 0 || MapScreenY > 1000) {
            DebugLogger.warn(DebugLogger.Tags.SAVE_LOAD, "FixSaveScreenPos", 
                "存档时修正异常的MapScreenY: $MapScreenY -> 4")
            4
        } else MapScreenY
        
        out.writeInt(safeScreenX)
        out.writeInt(safeScreenY)
        out.writeInt(ScriptType)
        out.writeInt(ScriptIndex)

        // version 2
        out.writeBoolean(GameSettings.allowMiss)
        // version 2
        out.writeBoolean(allowTossArm)

        game.mainScene.scriptProcess.encode(out)

        out.writeInt(playerDb.size)
        for (i in 0 until playerDb.size) {
            playerDb[i].encode(out)
        }
        out.writeLong(Player.sMoney.toLong())
        Player.sGoodsList.write(out)
            
        // 保存前打印NPC信息
        println("===== 保存时的NPC列表 =====")
        for (i in NpcObjs.indices) {
            if (!NpcObjs[i].isEmpty) {
                val npc = NpcObjs[i]
                println("保存NPC[$i]: type=${npc.type}, index=${npc.index}, name='${npc.name}', " +
                        "pos=(${npc.posInMap.x},${npc.posInMap.y}), isSceneObj=${npc is SceneObj}")
            }
        }
        println("总共保存 ${NpcObjs.count { !it.isEmpty }} 个NPC")
        println("=========================")
        
        writeArray(out, NpcObjs) {
            io, obj ->

            if (obj.isEmpty) {
                io.writeByte(0)
                DebugLogger.trace(DebugLogger.Tags.SAVE_LOAD, "SaveEmpty", "保存空NPC槽位")
            } else {
                if(obj is SceneObj) {
                    io.writeByte(2)
                    println("保存SceneObj: type=${obj.type}, index=${obj.index}, name='${obj.name}'")
                } else {
                    io.writeByte(1)
                    println("保存NPC: type=${obj.type}, index=${obj.index}, name='${obj.name}'")
                }
                obj.encode(io)
            }
        }
        Combat.write(out)
        // 只在旧格式末尾追加，保留所有原有字段的偏移。
        for (p in playerDb) out.writeInt(p.coopMagicIndex)
        for (p in playerDb) {
            out.writeBoolean(p.wrappedNextExp != null)
            p.wrappedNextExp?.let { out.writeInt(it) }
            out.writeByte(p.turnHpAdjustment.toByte())
            out.writeByte(p.turnMpAdjustment.toByte())
        }
        // 存档流的 writeInt 仅写 16 位。第 9 版在剧情变量之前保存完整的 32 位状态。
        out.writeLong(CombatRandom.state.toLong())
        // v11 同步保存禁存状态和下一次地图事件的计时相位。
        out.writeBoolean(Global.disableSave)
        out.writeInt(npcEventElapsed.toInt())
    }

    // 在临时角色、背包和剧情变量上完整试读。导入和槽位预览不修改运行中的游戏。
    fun validate(game: Game, hex: String): Boolean {
        if (hex.isEmpty() || hex.length % 2 != 0 || !hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) return false
        return try {
            val input = ObjectInputStream(null, hexDecode(hex))
            if (!readData(game, input, false)) return false
            ScriptResources.readInto(input, BooleanArray(ScriptResources.globalEvents.size),
                    IntArray(ScriptResources.variables.size))
            input.remaining == 0
        } catch (error: Throwable) {
            println("存档校验失败: $error")
            false
        }
    }

    fun read(game: Game, coder: ObjectInput): Boolean = readData(game, coder, true)

    private fun readData(game: Game, coder: ObjectInput, apply: Boolean): Boolean {
        val name = coder.readString()
        val actorNum = coder.readInt()
        if (actorNum > 26) return false
        val playerIds = List(actorNum) { coder.readInt() }
        if (coder.readInt() != magicNum) return false
        val version = coder.readInt()
        if (version !in 4..SaveLoadGame.version) return false
        coder.version = version

        val mapType = coder.readInt()
        val mapIndex = coder.readInt()
        val screenX = coder.readInt()
        val screenY = coder.readInt()
        val scriptType = coder.readInt()
        val scriptIndex = coder.readInt()
        val miss = coder.readBoolean()
        val toss = coder.readBoolean()
        val process = game.vm.loadScript(scriptType, scriptIndex)
        if (!apply && (process.getCommandsSize() == 0 ||
            DatLib.getRes(DatLib.ResType.MAP, mapType, mapIndex, true) == null)) return false
        process?.decode(coder)

        val size = coder.readInt()
        if (size > 26) return false
        val players = MutableList(size) { Player().apply { decode(coder) } }
        val party = playerIds.map { id -> players.find { it.index == id } ?: return false }
        val money = if (version >= 5) coder.readLong().toInt() else coder.readInt()
        val bag = GoodsManage()
        bag.read(coder)
        val npcs = readArray(coder) {
            val type = it.readByte().toInt()
            val npc = when (type) {
                0, 1 -> NPC()
                2 -> SceneObj()
                else -> throw Error("Bad obj type: $type")
            }
            if (type != 0) npc.decode(it)
            npc
        }
        if (npcs.size > 41) return false
        if (apply) {
            SceneName = name
            MapType = mapType
            MapIndex = mapIndex
            MapScreenX = if (screenX <= 1000) screenX else 4
            MapScreenY = if (screenY <= 1000) screenY else 3
            ScriptType = scriptType
            ScriptIndex = scriptIndex
            GameSettings.allowMiss = miss
            allowTossArm = toss
            scriptProcess = process
            playerDb = players
            game.playerList.clear()
            game.playerList.addAll(party)
            Player.sMoney = money
            Player.sGoodsList.mEquipList = bag.mEquipList
            Player.sGoodsList.mGoodsList = bag.mGoodsList
            NpcObjs = npcs
        }

        Combat.read(game, coder, apply)
        if (version >= 7) for (p in players) p.coopMagicIndex = coder.readInt()
        if (version >= 8) for (p in players) {
            p.wrappedNextExp = if (coder.readBoolean()) coder.readInt() else null
            p.turnHpAdjustment = coder.readByte().toInt() and 255
            p.turnMpAdjustment = coder.readByte().toInt() and 255
        }
        if (version >= 9) {
            val randomState = coder.readLong().toInt()
            if (apply) CombatRandom.restore(randomState)
        }
        val disabled = version >= 11 && coder.readBoolean()
        val elapsed = if (version >= 11) coder.readInt() else 0
        if (elapsed >= NPC_EVENT_INTERVAL) return false
        if (apply) {
            Global.disableSave = disabled
            npcEventElapsed = elapsed.toLong()
        }
        return true
    }
}
