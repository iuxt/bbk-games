package fmj.lib

import fmj.Global

import graphics.Bitmap
import graphics.Canvas
import graphics.Color
import java.System

class ResImage(private val vertical: Boolean = false) : ResBase() {
    /**
     * 切片宽
     */
    var width: Int = 0
        protected set

    /**
     * 切片高
     */
    var height: Int = 0
        protected set

    /**
     * 切片数量
     */
    /**
     *
     * @return 切片数量
     */
    var number: Int = 0
        protected set

    /**
     * 是否透明
     */
    protected var mTransparent: Boolean = false

    /**
     * 图像数据 不透明：一位一像素，0白，1黑。
     * 透明：两位一像素，高位（0不透明，1透明），低位（0白，1黑）。
     * 注意：有冗余数据。
     */
    protected var mData: ByteArray? = null

    /**
     * 图片数组
     */
    protected var mBitmaps: Array<Bitmap>? = null
    
    init {
        // 初始化空的位图数组，避免 null 引用问题
        mBitmaps = arrayOf()
    }

    /**
     * 得到资源的大小
     * @return
     */
    val bytesCount: Int
        get() = mData!!.size + 6

    override fun setData(buf: ByteArray, offset: Int) = readImage(buf, offset, buf.size)

    internal fun readImage(buf: ByteArray, offset: Int, end: Int) {
        type = buf[offset].toInt() and 0xFF
        index = (buf[offset + 1].toInt() and 0xFF)
        width = buf[offset + 2].toInt() and 0xFF
        height = buf[offset + 3].toInt() and 0xFF
        number = buf[offset + 4].toInt() and 0xFF
        mTransparent = buf[offset + 5].toInt() == 2

        val planes = buf[offset + 5].toInt() and 255
        val stride = if (vertical) width * ((height + 7) / 8) else height * ((width + 7) / 8)
        // 原图只有单色和带掩码两种。论坛风云录的一个头像位置实际存放了脚本。
        // 先检查记录边界和格式，再分配像素，不能按错误头部展开数百万像素。
        val len = number * stride * planes
        if (planes !in 1..2 || len <= 0 || len > end - offset - 6) {
            width = 0
            height = 0
            number = 0
            mData = ByteArray(0)
            mBitmaps = emptyArray()
            return
        }

        mData = ByteArray(len)
        if (len > 0) {
            System.arraycopy(buf, offset + 6, mData!!, 0, len)
        }
        createBitmaps()
    }

    /**
     * 根据[.mData]创建位图数组
     */
    private fun createBitmaps() {
        // 如果宽度或高度为0，或者没有图片数量，创建一个空的位图数组
        if (width <= 0 || height <= 0 || number <= 0) {
            mBitmaps = arrayOf()
            return
        }
        
        // 如果数据为空或长度为0，创建空的位图数组
        if (mData == null || mData!!.isEmpty()) {
            mBitmaps = arrayOf()
            return
        }
        
        // 防护性检查
        val totalPixels = width.toLong() * height.toLong()
        if (totalPixels > Int.MAX_VALUE || totalPixels < 0) {
            throw Error("ResImage createBitmaps: dimensions too large width=$width, height=$height, total=$totalPixels")
        }
        
        var iOfData = 0
        mBitmaps = Array(number) {
            val tmp = Array((width * height).toInt()) { Color.WHITE }
            if (vertical) {
                // 每组横跨整幅图，组内自低位向高位存放纵向的 8 个点或 4 个透明点。
                val bits = if (mTransparent) 2 else 1
                val data = mData!!
                for (y in 0 until height) {
                    val row = iOfData + y * bits / 8 * width
                    val shift = y * bits % 8
                    for (x in 0 until width) {
                        val pixel = data[row + x].toInt() shr shift
                        tmp[y * width + x] = when {
                            mTransparent && pixel and 2 != 0 -> Global.COLOR_TRANSP
                            pixel and 1 != 0 -> Global.COLOR_BLACK
                            else -> Global.COLOR_WHITE
                        }
                    }
                }
                iOfData += width * ((height + 7) / 8) * bits
                Bitmap.createBitmap(tmp, width, height)
            } else if (mTransparent) {
                var cnt = 0
                var iOfTmp = 0
                for (y in 0 until height) {
                    for (x in 0 until width) {
                        if (iOfData < mData!!.size && mData!![iOfData].toInt() shl cnt and 0x80 != 0) {
                            tmp[iOfTmp] = Global.COLOR_TRANSP
                        } else {
                            tmp[iOfTmp] = if (iOfData < mData!!.size && mData!![iOfData].toInt() shl cnt shl 1 and 0x80 != 0)
                                Global.COLOR_BLACK
                            else
                                Global.COLOR_WHITE
                        }
                        ++iOfTmp
                        cnt += 2
                        if (cnt >= 8) {
                            cnt = 0
                            ++iOfData
                        }
                    }

                    if (cnt in 1..7) {
                        cnt = 0
                        ++iOfData
                    }
                    if (iOfData % 2 != 0) ++iOfData
                }
                // RETURN:
                Bitmap.createBitmap(tmp, width, height)
            } else { // 不透明
                var cnt = 0
                var iOfTmp = 0
                for (y in 0 until height) {
                    for (x in 0 until width) {
                        tmp[iOfTmp++] = if (iOfData < mData!!.size && mData!![iOfData].toInt() shl cnt and 0x80 != 0)
                            Global.COLOR_BLACK
                        else
                            Global.COLOR_WHITE
                        if (++cnt >= 8) {
                            cnt = 0
                            ++iOfData
                        }
                    }
                    if (cnt != 0) { // 不足一字节的舍去
                        cnt = 0
                        ++iOfData
                    }
                } // end for (int y = ...
                // RETURN:
                Bitmap.createBitmap(tmp, width, height)
            } // end if
        }
    }

    /**
     *
     * @param canvas
     * 目标画布
     * @param num
     * 要画的切片编号,>0
     * @param left
     * 画到画布的最左端位置
     * @param top
     * 画到画布的最上端位置
     */
    fun draw(canvas: Canvas, num: Int, left: Int, top: Int) {
        // 检查是否有有效的位图数组
        if (mBitmaps == null || mBitmaps!!.isEmpty()) {
            return
        }

        // 确保索引在有效范围内
        if (num <= number && num > 0 && num <= mBitmaps!!.size) {
            val bitmap = mBitmaps!![num - 1]
            if (bitmap != null) {
                canvas.drawBitmap(bitmap, left, top)
            }
        } else {
            if (number > 0) {
                canvas.drawBitmap(mBitmaps!![0], left, top)
            }
        }
    }

    // GAM $18000 clips signed Y and addresses unsigned X in the packed LCD
    // buffer. Pixels carried past the right edge continue on the next line.
    internal fun drawBattleSprite(canvas: Canvas, left: Int, top: Int) {
        val bitmap = mBitmaps?.firstOrNull() ?: return
        if (!mTransparent) {
            drawOpaqueBattleSprite(canvas, bitmap, left, top)
            return
        }
        if (vertical) {
            drawVerticalSpell(canvas, left, top)
            return
        }
        val target = canvas.buffer
        val width = canvas.width
        for (row in maxOf(0, -top) until minOf(bitmap.height, canvas.height - top)) {
            val destination = (top + row) * width + left
            for (col in 0 until bitmap.width) {
                val color = bitmap.buffer[row * bitmap.width + col]
                if (color.a > 0 && destination + col < target.size) {
                    target[destination + col] = color
                }
            }
        }
    }

    // 纵向版 GAM $18000：每字节四个带掩码的像素，屏幕每八行占 159 字节。
    // 顶端以四行一组跳过，右边缘越界则进入下一组屏幕行。
    private fun drawVerticalSpell(canvas: Canvas, left: Int, top: Int) {
        val data = mData ?: return
        val skipped = maxOf(0, -top)
        if (skipped >= height) return
        val y0 = maxOf(0, top)
        val first = skipped / 4
        for (group in first until (height + 3) / 4) {
            val y = y0 + (group - first) * 4
            if (y >= canvas.height) break
            for (col in 0 until width) {
                var bits = data[group * width + col].toInt()
                val x = (left + col) % 159
                val row = y + (left + col) / 159 * 8
                for (dy in 0..3) {
                    if (row + dy >= canvas.height) break
                    if (bits and 2 == 0) {
                        canvas.buffer[(row + dy) * canvas.width + x] =
                            if (bits and 1 != 0) Global.COLOR_BLACK else Global.COLOR_WHITE
                    }
                    bits = bits shr 2
                }
            }
        }
    }

    // The firmware's opaque blitter clips the height before copying from
    // source row zero. Its single-byte branch ORs the row's padding bits.
    private fun drawOpaqueBattleSprite(canvas: Canvas, bitmap: Bitmap, left: Int, top: Int) {
        // 固件 $5b18 先按单字节计算右端，再交换逆序端点（气剑指）。
        val right = (left + bitmap.width - 1) and 255
        if (right >= canvas.width || left >= canvas.width) return
        val y = maxOf(0, top)
        val height = minOf(top + bitmap.height, canvas.height) - y
        if (right < left) {
            val data = mData ?: return
            val stride = (left - right + 8) / 8
            for (row in 0 until height) {
                for (col in 0..left - right) {
                    val value = data.getOrNull(row * stride + (col shr 3)) ?: return
                    canvas.buffer[(y + row) * canvas.width + right + col] =
                        if (value.toInt() and (128 shr (col and 7)) != 0) Global.COLOR_BLACK else Global.COLOR_WHITE
                }
            }
            return
        }
        val rowBytes = (bitmap.width + 7) / 8
        val singleByte = (left shr 3) == (right shr 3) && !vertical
        for (row in 0 until height) {
            val offset = (y + row) * canvas.width + left
            for (col in 0 until bitmap.width) {
                canvas.buffer[offset + col] = bitmap.buffer[row * bitmap.width + col]
            }
            if (singleByte) {
                val source = mData?.getOrNull(row * rowBytes)?.toInt() ?: 0
                for (col in bitmap.width until (8 - (left and 7))) {
                    if ((source and (128 shr col)) != 0) canvas.buffer[offset + col] = Global.COLOR_BLACK
                }
            }
        }
    }

    fun getBitmap(index: Int): Bitmap? {
        // 检查是否有有效的位图数组
        if (mBitmaps == null || mBitmaps!!.isEmpty() || index >= number || index < 0) {
            return null
        }
        return mBitmaps!![index].copy()
    }
}
