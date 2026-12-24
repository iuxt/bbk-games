package fmj.gamemenu

import fmj.Global
import fmj.characters.Player
import fmj.graphics.TextRender
import fmj.graphics.Util
import fmj.views.BaseScreen
import fmj.views.GameNode
import graphics.Canvas

/**
 * 角色管理器界面
 * 允许用户管理队伍中的角色，选择哪些角色上线（参战）或下线（待机）
 * 战斗时只有前3个上线的角色会参战
 */
class ScreenPlayerManager(override val parent: GameNode) : BaseScreen {
    
    companion object {
        const val MAX_ACTIVE_PLAYERS = 3  // 最多3个角色可以上线
    }
    
    override val isPopup: Boolean
        get() = true
    
    override val screenName: String
        get() = "ScreenPlayerManager"
    
    private val bmpFrame = Util.getFrameBitmap(Global.SCREEN_WIDTH, Global.SCREEN_HEIGHT)
    private val columnWidth = Global.SCREEN_WIDTH / 2
    // 顶部两列状态、底部完整姓名，各占一行。
    private val visibleRows = (Global.SCREEN_HEIGHT - 12) / 16 - 2
    private var firstInactive = 0

    private val activePlayers = mutableListOf<Player>()  // 上线的角色（最多3个）
    private val inactivePlayers = mutableListOf<Player>()  // 下线的角色
    
    private var cursorPosition = 0
    
    init {
        refreshPlayerList()
    }
    
    /**
     * 刷新角色列表
     */
    private fun refreshPlayerList() {
        // 根据当前队伍顺序分配角色状态
        activePlayers.clear()
        inactivePlayers.clear()
        
        for ((index, player) in game.playerList.withIndex()) {
            if (index < MAX_ACTIVE_PLAYERS) {
                activePlayers.add(player)
            } else {
                inactivePlayers.add(player)
            }
        }
    }
    
    override fun update(delta: Long) {
        // 不需要更新逻辑
    }
    
    override fun draw(canvas: Canvas) {
        canvas.drawBitmap(bmpFrame, 0, 0)
        TextRender.drawText(canvas, "参战", 6, 5)
        TextRender.drawText(canvas, "待机 ${inactivePlayers.size}", columnWidth + 6, 5)
        canvas.drawLine(columnWidth, 4, columnWidth, 22 + 16 * visibleRows, Util.sBlackPaint)

        fun drawPlayer(player: Player, index: Int, x: Int, row: Int) {
            val label = player.name.fitMenuWidth(columnWidth - 12)
            val y = 22 + 16 * row
            if (index == cursorPosition) {
                TextRender.drawSelText(canvas, label, x, y)
                TextRender.drawText(canvas, "当前 ${player.name}".fitMenuWidth(Global.SCREEN_WIDTH - 12),
                        6, Global.SCREEN_HEIGHT - 21)
            } else {
                TextRender.drawText(canvas, label, x, y)
            }
        }

        for ((index, player) in activePlayers.withIndex()) {
            drawPlayer(player, index, 6, index)
        }
        val end = minOf(inactivePlayers.size, firstInactive + visibleRows)
        for (index in firstInactive until end) {
            drawPlayer(inactivePlayers[index], activePlayers.size + index, columnWidth + 6, index - firstInactive)
        }
    }

    private fun scrollToCursor() {
        val row = cursorPosition - activePlayers.size
        firstInactive = when {
            row < 0 -> 0
            row < firstInactive -> row
            row >= firstInactive + visibleRows -> row - visibleRows + 1
            else -> firstInactive
        }
    }

    override fun onKeyDown(key: Int) {
        when (key) {
            Global.KEY_UP -> {
                if (cursorPosition > 0) {
                    cursorPosition--
                }
            }
            Global.KEY_DOWN -> {
                val totalPlayers = activePlayers.size + inactivePlayers.size
                if (cursorPosition < totalPlayers - 1) {
                    cursorPosition++
                }
            }
            Global.KEY_LEFT -> {
                // 如果在右列，跳到左列
                if (cursorPosition >= activePlayers.size && activePlayers.isNotEmpty()) {
                    cursorPosition = minOf(cursorPosition - activePlayers.size - firstInactive, activePlayers.size - 1)
                }
            }
            Global.KEY_RIGHT -> {
                // 如果在左列，跳到右列
                if (cursorPosition < activePlayers.size && inactivePlayers.isNotEmpty()) {
                    cursorPosition = activePlayers.size
                }
            }
        }
        scrollToCursor()
    }
    
    override fun onKeyUp(key: Int) {
        when (key) {
            Global.KEY_CANCEL -> {
                // 取消按钮 - 保存更改并关闭页面
                saveChanges()
                parent.popScreen()
            }
            Global.KEY_ENTER -> {
                // 点击确认键切换角色状态
                togglePlayerStatus()
                scrollToCursor()
            }
            Global.KEY_PAGEDOWN -> {
                // PageDown键也可以保存并退出
                saveChanges()
                parent.popScreen()
            }
        }
    }
    
    /**
     * 切换选中角色的上线/下线状态
     */
    private fun togglePlayerStatus() {
        if (cursorPosition < activePlayers.size) {
            // 选中的是上线角色，将其下线
            val player = activePlayers[cursorPosition]
            
            // 检查是否是第一个角色（第一个角色不能下线）
            if (cursorPosition == 0) {
                showMessage("队首必须参战", 1500)
                return
            }
            
            // 将角色下线
            activePlayers.removeAt(cursorPosition)
            inactivePlayers.add(player)
            
            // 调整光标位置
            if (cursorPosition >= activePlayers.size && activePlayers.isNotEmpty()) {
                cursorPosition = activePlayers.size - 1
            }
            
            showMessage("${player.name}待机", 1000)
        } else {
            // 选中的是下线角色，尝试将其上线
            val inactiveIndex = cursorPosition - activePlayers.size
            if (inactiveIndex < inactivePlayers.size) {
                val player = inactivePlayers[inactiveIndex]
                
                // 检查是否已达上线上限
                if (activePlayers.size < MAX_ACTIVE_PLAYERS) {
                    inactivePlayers.removeAt(inactiveIndex)
                    activePlayers.add(player)
                    
                    // 光标跟随角色移动到上线列表
                    cursorPosition = activePlayers.size - 1
                    
                    showMessage("${player.name}参战", 1000)
                } else {
                    showMessage("最多${MAX_ACTIVE_PLAYERS}人参战", 1500)
                }
            }
        }
    }
    
    /**
     * 保存更改，重新排列游戏的玩家列表
     */
    private fun saveChanges() {
        // 重新排列玩家列表：上线的在前，下线的在后
        game.playerList.clear()
        game.playerList.addAll(activePlayers)
        game.playerList.addAll(inactivePlayers)
        
        // 不在退出时显示消息，避免屏幕栈问题
        // showMessage("角色状态已更新", 1000)
        
        // 打印调试信息
        println("[角色管理器] 队伍更新完成")
        println("[角色管理器] 上线角色: ${activePlayers.map { it.name }.joinToString(", ")}")
        println("[角色管理器] 下线角色: ${inactivePlayers.map { it.name }.joinToString(", ")}")
    }
}