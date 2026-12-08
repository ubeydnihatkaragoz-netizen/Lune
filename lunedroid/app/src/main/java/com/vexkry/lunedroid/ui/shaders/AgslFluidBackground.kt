package com.vexkry.lunedroid.ui.shaders

import android.graphics.RuntimeShader
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.toArgb
import com.vexkry.lunedroid.ui.LuneEnv
import kotlin.math.cos
import kotlin.math.sin

/**
 * Android 13+ (API 33) AGSL akiskan arka plan: album paletinden domain-warped value-noise + dithering.
 * RuntimeShader bir kez olusturulur (remember); her karede yalnizca uniform'lar guncellenir.
 * Kare dongusu (env.frame) yalnizca uygulama gorunurken (STARTED) ilerler -> ekran kapaliyken cizim yok.
 * API < 33: yavas dolasan radyal gradyan yedegi.
 */
private const val AGSL = """
uniform float2 uRes;
uniform float uTime;
uniform float uKick;
uniform float uDim;
layout(color) uniform half4 uC0;
layout(color) uniform half4 uC1;
layout(color) uniform half4 uC2;

float hash(float2 p) { p = fract(p * float2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(float2 p) {
    float2 i = floor(p); float2 f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + float2(1, 0)), u.x), mix(hash(i + float2(0, 1)), hash(i + float2(1, 1)), u.x), u.y);
}
float fbm(float2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.02; a *= 0.5; } return v; }

half4 main(float2 fc) {
    float2 uv = fc / uRes;
    float2 p = (uv - 0.5) * float2(uRes.x / uRes.y, 1.0) * 2.2;
    float t = uTime * 0.06;
    float2 q = float2(fbm(p + float2(0.0, t)), fbm(p + float2(5.2, 1.3 - t)));
    float2 r = float2(fbm(p + 3.5 * q + float2(1.7, 9.2) + t * 1.3), fbm(p + 3.5 * q + float2(8.3, 2.8) - t));
    float n = fbm(p + 3.0 * r);
    half3 col = mix(uC2.rgb, uC0.rgb, half(clamp(n * 1.6 - 0.25, 0.0, 1.0)));
    col = mix(col, uC1.rgb, half(clamp(length(q) * 0.9 - 0.35, 0.0, 1.0) * 0.55));
    float2 v = uv - 0.5;
    float vig = 1.0 - dot(v, v) * 1.1;
    col *= half(uDim * vig * (1.0 + 0.12 * uKick));
    col += half((hash(fc) - 0.5) / 255.0);
    return half4(col, 1.0);
}
"""

@Composable
fun FluidBackground(env: LuneEnv, modifier: Modifier, dim: Float = 0.55f) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) AgslFluid(env, modifier, dim) else GradientFallback(env, modifier, dim)
}

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
@Composable
private fun AgslFluid(env: LuneEnv, modifier: Modifier, dim: Float) {
    val shader = remember { RuntimeShader(AGSL) }
    val brush = remember(shader) { ShaderBrush(shader) }
    val c0 = env.primary.toArgb(); val c1 = env.secondary.toArgb(); val c2 = env.deep.toArgb()
    Canvas(modifier) {
        val t = env.frame.value / 1e9f
        shader.setFloatUniform("uRes", size.width, size.height)
        shader.setFloatUniform("uTime", t)
        shader.setFloatUniform("uKick", env.audio.sub)
        shader.setFloatUniform("uDim", dim)
        shader.setColorUniform("uC0", c0)
        shader.setColorUniform("uC1", c1)
        shader.setColorUniform("uC2", c2)
        drawRect(brush)
    }
}

@Composable
private fun GradientFallback(env: LuneEnv, modifier: Modifier, dim: Float) {
    Canvas(modifier) {
        val t = env.frame.value / 1e9f * 0.08f
        drawRect(env.deep.copy(alpha = 1f).let { Color(it.red * dim, it.green * dim, it.blue * dim) })
        val c = Offset(size.width * (0.5f + 0.3f * sin(t)), size.height * (0.45f + 0.25f * cos(t * 0.7f)))
        drawRect(Brush.radialGradient(listOf(env.primary.copy(alpha = 0.45f * dim + 0.1f), Color.Transparent), c, size.maxDimension * 0.7f))
    }
}
