package fmj.characters

import fmj.combat.CombatRandom
import java.Random
import java.Coder
import java.ObjectOutput
import java.ObjectInput


open class NPC : Character(), Coder {

    /**
     * 暂停状态，等到延时到了后转变为巡逻状态
     */
    protected var mDelay: Int = 0

    private var mCanWalk: ICanWalk? = null

    private val mRandom = Random()
    private var mPauseCnt = (mDelay * 100).toLong()
    private var mActiveCnt: Long = 0
    private var mWalkingCnt: Long = 0
    private var pauseTicks: Int = -1
    private var destinationX: Int = -1
    private var destinationY: Int = -1

    override fun setData(buf: ByteArray, offset: Int) {
        type = buf[offset].toInt() and 0xFF
        index = buf[offset + 1].toInt() and 0xFF
        // 动作状态
        val st = buf[offset + 4].toInt() and 0xFF
        state = State.fromInt(st)
        // 姓名
        name = getString(buf, offset + 9)
        // 延时
        mDelay = buf[offset + 0x15].toInt() and 0xFF
        if (mDelay == 0) {
            state = State.STOP
        }
        // 行走图
        setWalkingSprite(WalkingSprite(2,
                buf[offset + 0x16].toInt() and 0xFF))
        // 面向
        val faceto = buf[offset + 2].toInt() and 0xFF
        direction = Direction.fromInt(faceto)
        // 脚步
        step = buf[offset + 3].toInt() and 0xFF
    }

    override fun encode(out: ObjectOutput) {
        out.writeInt(type)
        out.writeInt(index)
        out.writeInt(state.v)
        out.writeString(name)
        out.writeInt(mDelay)
        out.writeInt(walkingSpriteId)
        out.writeInt(direction.v)
        out.writeInt(step)
        out.writeLong(mPauseCnt)
        out.writeLong(mActiveCnt)
        out.writeLong(mWalkingCnt)
        out.writeInt(posInMap.x)
        out.writeInt(posInMap.y)
        writePatrol(out)
    }

    override fun decode(coder: ObjectInput) {
        type = coder.readInt()
        index = coder.readInt()
        state = State.fromInt(coder.readInt())
        name = coder.readString()
        mDelay = coder.readInt()
        setWalkingSprite(WalkingSprite(2, coder.readInt()))
        direction = Direction.fromInt(coder.readInt())
        step = coder.readInt()
        mPauseCnt = coder.readLong()
        mActiveCnt = coder.readLong()
        mWalkingCnt = coder.readLong()
        setPosInMap(coder.readInt(), coder.readInt())
        readPatrol(coder)
    }

    // 原版地图事件与战斗共用随机流，读档后必须在相同的时刻选择下一段路径。
    // 偏移一位以区分未初始化的 -1 和无符号字节 255。
    protected fun writePatrol(out: ObjectOutput) {
        out.writeInt(pauseTicks + 1)
        out.writeInt(destinationX + 1)
        out.writeInt(destinationY + 1)
    }

    protected fun readPatrol(coder: ObjectInput) {
        fun readValue(): Int {
            if (coder.version < 11) return -1
            val value = coder.readInt() - 1
            require(value in -1..255) { "无效的巡逻状态" }
            return value
        }
        pauseTicks = readValue()
        destinationX = readValue()
        destinationY = readValue()
    }

    interface ICanWalk {
        fun canWalk(x: Int, y: Int): Boolean
    }

    fun setICanWalk(arg: ICanWalk) {
        mCanWalk = arg
    }

    // 1.3 GAM $15865 visits the slots once per map event. A pause expiry
    // chooses a destination. Each subsequent event advances at most one tile.
    internal fun advanceMapEvent() {
        when (state) {
            State.PAUSE -> {
                if (pauseTicks < 0) pauseTicks = mDelay
                pauseTicks = (pauseTicks - 1) and 255
                if (pauseTicks != 0) return
                val roll = CombatRandom.next() % 200
                direction = Direction.fromInt(roll % 4 + 1)
                val distance = roll % 5
                destinationX = (posInMap.x + when (direction) {
                    Direction.East -> distance
                    Direction.West -> -distance
                    else -> 0
                }) and 255
                destinationY = (posInMap.y + when (direction) {
                    Direction.South -> distance
                    Direction.North -> -distance
                    else -> 0
                }) and 255
                state = State.WALKING
            }
            State.FORCE_MOVE, State.WALKING -> {
                val x = posInMap.x
                val y = posInMap.y
                if (destinationX in 0..224 && destinationY in 0..224 &&
                    (destinationX != x || destinationY != y)) {
                    walk()
                    if (posInMap.x != x || posInMap.y != y) return
                }
                destinationX = -1
                destinationY = -1
                pauseTicks = mDelay
                state = State.PAUSE
            }
            State.ACTIVE -> walkStay()
            State.STOP -> Unit
        }
    }

    fun update(delta: Long) {
        when (state) {
            State.PAUSE -> {
                mPauseCnt -= delta
                if (mPauseCnt < 0) {
                    state = State.WALKING
                }
            }

            State.FORCE_MOVE, State.WALKING -> {
                mWalkingCnt += delta
                if (mWalkingCnt < 500) return
                mWalkingCnt = 0
                if (mRandom.nextInt(5) == 0) { // 五分之一的概率暂停
                    mPauseCnt = (mDelay * 100).toLong()
                    state = State.PAUSE
                } else if (mRandom.nextInt(5) == 0) { // 五分之一的概率改变方向
                    val i = mRandom.nextInt(4)
                    var d = Direction.North
                    when (i) {
                        0 -> d = Direction.North
                        1 -> d = Direction.East
                        2 -> d = Direction.South
                        3 -> d = Direction.West
                    }
                    direction = d
                    walk()
                } else {
                    walk()
                }
            }

            State.STOP -> {
            }

            State.ACTIVE -> {
                mActiveCnt += delta
                if (mActiveCnt > 100) {
                    mActiveCnt = 0
                    walkStay()
                }
            }
        }
    }

    override fun walk() {
        var x = posInMap.x
        var y = posInMap.y
        when (direction) {
            Direction.North -> --y
            Direction.East -> ++x
            Direction.South -> ++y
            Direction.West -> --x
        }
        if (mCanWalk!!.canWalk(x, y)) {
            super.walk()
        }
    }

    val isEmpty
        get() = type == 0

    companion object {
        val empty = NPC()
    }
}
