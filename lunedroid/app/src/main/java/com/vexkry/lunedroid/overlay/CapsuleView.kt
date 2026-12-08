package com.vexkry.lunedroid.overlay

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.os.SystemClock
import android.text.TextPaint
import android.view.Choreographer
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import com.vexkry.lunedroid.LuneApp
import com.vexkry.lunedroid.data.SweepStyle
import com.vexkry.lunedroid.karaoke.KLine
import com.vexkry.lunedroid.karaoke.KaraokeTiming

/**
 * Yuzen kapsul: kapak + tek satir karaoke sweep (soluk metin hazir, parlak katman LinearGradient ile ustunden akar).
 * Choreographer ile ekran yenileme hizinda cizilir; yalnizca pencereye bagliyken calisir.
 */
@SuppressLint("ViewConstructor")
class CapsuleView(
    context: Context, private val app: LuneApp,
    private val onMove: (Int) -> Unit, private val onOpen: () -> Unit, private val onClose: () -> Unit,
) : View(context), Choreographer.FrameCallback {
    private val d = resources.displayMetrics.density
    private val bg = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xE6121216.toInt() }
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = d; color = 0x33FFFFFF }
    private val dim = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x4DFFFFFF; typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD) }
    private val lit = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFFFFFF.toInt(); typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD) }
    private val small = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x99FFFFFF.toInt(); textSize = 11 * d }
    private val artPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val barPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    // isik dalgasi ucu: bir kez olusturulur, her karede yalnizca matrisle kaydirilir (ayirma yok)
    private val sweepSoft = 14 * d
    private val sweepShader = LinearGradient(-sweepSoft, 0f, sweepSoft, 0f, 0xFFFFFFFF.toInt(), 0x00FFFFFF, Shader.TileMode.CLAMP)
    private val sweepM = Matrix()
    private val rect = RectF()
    private var shaderBmp: Bitmap? = null
    private val m = Matrix()
    private var line: KLine? = null
    private var lineIdx = Int.MIN_VALUE
    private var lineKey = ""
    private var shown = ""

    private val gestures = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(e: MotionEvent) = true
        override fun onDoubleTap(e: MotionEvent): Boolean { onOpen(); return true }
        override fun onLongPress(e: MotionEvent) { onClose() }
        override fun onScroll(e1: MotionEvent?, e2: MotionEvent, dx: Float, dy: Float): Boolean { onMove((-dy).toInt()); return true }
    })

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean = gestures.onTouchEvent(event)

    override fun onMeasure(w: Int, h: Int) = setMeasuredDimension(MeasureSpec.getSize(w), (76 * d).toInt())

    override fun onAttachedToWindow() { super.onAttachedToWindow(); Choreographer.getInstance().postFrameCallback(this) }
    override fun onDetachedFromWindow() { Choreographer.getInstance().removeFrameCallback(this); super.onDetachedFromWindow() }
    override fun doFrame(frameTimeNanos: Long) { invalidate(); Choreographer.getInstance().postFrameCallback(this) }

    override fun onDraw(c: Canvas) {
        val media = app.media.state.value
        val ls = app.lyrics.state.value
        val st = app.settings.value
        val pad = 12 * d
        rect.set(pad, 6 * d, width - pad, height - 6 * d)
        val r = rect.height() / 2
        c.drawRoundRect(rect, r, r, bg); c.drawRoundRect(rect, r, r, stroke)
        if (!media.active) { c.drawText("LuneDroid · medya bekleniyor", rect.left + r, rect.centerY() + 4 * d, small); return }
        // kapak (daire)
        val artSize = rect.height() - 14 * d
        val ax = rect.left + 7 * d; val ay = rect.top + 7 * d
        val art = media.art
        if (art != null) {
            if (shaderBmp !== art) { shaderBmp = art; artPaint.shader = BitmapShader(art, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP) }
            val s = artSize / minOf(art.width, art.height)
            m.setScale(s, s); m.postTranslate(ax, ay); artPaint.shader?.setLocalMatrix(m)
            c.drawCircle(ax + artSize / 2, ay + artSize / 2, artSize / 2, artPaint)
        } else { dotPaint.color = media.palette.primary; c.drawCircle(ax + artSize / 2, ay + artSize / 2, artSize / 2, dotPaint) }
        // satir secimi
        val tl = ls.timeline(media.durationMs)
        val ms = media.positionNow(SystemClock.elapsedRealtime()) + ls.songOffsetMs + st.globalOffsetMs
        val synced = ls.lyrics.synced
        var idx = -1
        if (synced) { var lo = 0; var hi = tl.size - 1; while (lo <= hi) { val mid = (lo + hi) ushr 1; if (tl[mid].t <= ms) { idx = mid; lo = mid + 1 } else hi = mid - 1 } }
        val key = ls.key + ls.loading + st.sweep
        if (idx != lineIdx || key != lineKey || line == null) {
            lineIdx = idx; lineKey = key
            line = when {
                !synced -> KaraokeTiming.still(if (ls.loading) "Sözler aranıyor…" else media.title)
                idx < 0 -> KaraokeTiming.still(media.title)
                else -> KaraokeTiming.build(tl, idx, st.sweep)
            }
            shown = ""
        }
        val ln = line ?: return
        val tx = ax + artSize + 12 * d
        val maxW = rect.right - r * 0.6f - tx
        // metni sigdir (gerekirse kucult, en kucukte kirp)
        if (shown.isEmpty()) {
            var size = 17 * d
            dim.textSize = size
            while (dim.measureText(ln.text) > maxW && size > 12 * d) { size -= d; dim.textSize = size }
            lit.textSize = size
            shown = if (dim.measureText(ln.text) > maxW) android.text.TextUtils.ellipsize(ln.text, dim, maxW, android.text.TextUtils.TruncateAt.END).toString() else ln.text
        }
        val ty = rect.centerY() - 2 * d
        if (st.strictReveal && ln.words.isNotEmpty() && ln.words[0].t > Long.MIN_VALUE / 8) {
            // Strict Real-Time Reveal: yalnizca zamani gelmis kelimeler (aktif kelimenin sonuna kadar) cizilir
            val ai = ln.activeWord(ms)
            if (ai >= 0) {
                val endX = tx + dim.measureText(shown, 0, ln.words[ai].end.coerceAtMost(shown.length))
                c.save(); c.clipRect(tx - 2 * d, rect.top, endX + d, rect.bottom); c.drawText(shown, tx, ty, dim); c.restore()
            }
        } else c.drawText(shown, tx, ty, dim)
        // sweep: aktif kelimenin ustunden parlak katman
        var litX = 0f
        if (st.sweep == SweepStyle.FADE) {
            val a = if (ln.activeWord(ms) >= 0) ln.progress(0, ms) else 0f
            lit.shader = null; lit.alpha = (a * 255).toInt(); c.drawText(shown, tx, ty, lit); lit.alpha = 255
        } else if (st.sweep == SweepStyle.FOCUS) {
            // Whole-Word Focus: gecmis kelimeler yari parlak, aktif kelime tek parca tam parlak
            val ci = ln.activeWord(ms)
            if (ci >= 0) {
                val w = ln.words[ci]
                val s0 = lit.measureText(shown, 0, w.start.coerceAtMost(shown.length))
                val s1 = lit.measureText(shown, 0, w.end.coerceAtMost(shown.length))
                lit.shader = null
                lit.alpha = 120; c.save(); c.clipRect(tx - 2 * d, rect.top, tx + s0, rect.bottom); c.drawText(shown, tx, ty, lit); c.restore()
                lit.alpha = (255 * ((ms - w.t) / 140f).coerceIn(0.3f, 1f)).toInt()
                c.save(); c.clipRect(tx + s0 - d, rect.top, tx + s1 + d, rect.bottom); c.drawText(shown, tx, ty, lit); c.restore()
                lit.alpha = 255
            }
        } else {
            val ci = ln.activeWord(ms)
            if (ci >= 0) {
                val w = ln.words[ci]
                val s0 = lit.measureText(shown, 0, w.start.coerceAtMost(shown.length))
                val s1 = lit.measureText(shown, 0, w.end.coerceAtMost(shown.length))
                litX = tx + s0 + (s1 - s0) * ln.progress(ci, ms)
                sweepM.setTranslate(litX, 0f); sweepShader.setLocalMatrix(sweepM)
                lit.shader = sweepShader
                c.save(); c.clipRect(tx - 2 * d, rect.top, litX + sweepSoft, rect.bottom); c.drawText(shown, tx, ty, lit); c.restore()
                lit.shader = null
            }
        }
        // alt bilgi + ilerleme
        c.drawText(media.artist, tx, rect.bottom - 10 * d, small)
        val f = if (media.durationMs > 0) (media.positionNow() / media.durationMs.toFloat()).coerceIn(0f, 1f) else 0f
        barPaint.color = media.palette.primary
        c.drawRect(tx, rect.bottom - 6 * d, tx + maxW * f, rect.bottom - 5 * d, barPaint)
    }
}
