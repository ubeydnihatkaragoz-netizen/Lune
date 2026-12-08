package com.vexkry.lunedroid.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

enum class SceneId(val label: String) {
    EDITORIAL("Editorial Ripple"),
    CONSTELLATION("Constellation Starlight"),
    SPECTRUM("Circular Halo Spectrum"),
    AMOLED("Pure AMOLED"),
    HIGHLIGHTER("Kinetic Highlighter (Inverted)"),
}

enum class SweepStyle(val label: String) { FOCUS("Whole-Word Focus"), SWEEP("Smooth Sweep"), FADE("Line Fade") }

data class LuneSettings(
    val scene: SceneId = SceneId.SPECTRUM,
    val sweep: SweepStyle = SweepStyle.SWEEP,
    val glow: Float = 0.6f,
    val textScale: Float = 1f,
    val globalOffsetMs: Int = 0,
    val keepScreenOn: Boolean = true,
    val dotClock: Boolean = true,
    val highlighterAlbum: Boolean = false,
    val spectrumSensitivity: Float = 1f,
    /** Editorial Ripple ve Constellation her zaman Whole-Word Focus kullanir (global stilden bagimsiz). */
    val focusScenes: Boolean = true,
    /** Strict Real-Time Reveal: soylenmemis kelime cizilmez, gelecek satir gosterilmez. */
    val strictReveal: Boolean = true,
) {
    fun styleFor(scene: SceneId): SweepStyle =
        if (focusScenes && (scene == SceneId.EDITORIAL || scene == SceneId.CONSTELLATION)) SweepStyle.FOCUS else sweep
}

/** SharedPreferences tabanli, StateFlow ile canli ayarlar. Her degisiklik aninda kaydedilir. */
class Settings(context: Context) {
    private val prefs = context.getSharedPreferences("lune", Context.MODE_PRIVATE)
    init {
        // v4 tek seferlik gecis: global ofset varsayilana (0), Strict Reveal acik
        if (!prefs.getBoolean("v4RevealMigrated", false))
            prefs.edit().putInt("globalOffset", 0).putBoolean("strictReveal", true).putBoolean("v4RevealMigrated", true).apply()
    }
    private val _state = MutableStateFlow(load())
    val state: StateFlow<LuneSettings> = _state
    val value: LuneSettings get() = _state.value

    private fun load(): LuneSettings = LuneSettings(
        scene = enumOr(prefs.getString("scene", null), SceneId.SPECTRUM),
        sweep = enumOr(prefs.getString("sweep", null), SweepStyle.SWEEP),
        glow = prefs.getFloat("glow", 0.6f).coerceIn(0f, 1f),
        textScale = prefs.getFloat("textScale", 1f).coerceIn(0.7f, 1.5f),
        globalOffsetMs = prefs.getInt("globalOffset", 0).coerceIn(-2000, 2000),
        keepScreenOn = prefs.getBoolean("keepScreenOn", true),
        dotClock = prefs.getBoolean("dotClock", true),
        highlighterAlbum = prefs.getBoolean("hlAlbum", false),
        spectrumSensitivity = prefs.getFloat("specSens", 1f).coerceIn(0.4f, 2.5f),
        focusScenes = prefs.getBoolean("focusScenes", true),
        strictReveal = prefs.getBoolean("strictReveal", true),
    )

    fun update(block: (LuneSettings) -> LuneSettings) {
        val s = block(_state.value)
        _state.value = s
        prefs.edit()
            .putString("scene", s.scene.name)
            .putString("sweep", s.sweep.name)
            .putFloat("glow", s.glow)
            .putFloat("textScale", s.textScale)
            .putInt("globalOffset", s.globalOffsetMs)
            .putBoolean("keepScreenOn", s.keepScreenOn)
            .putBoolean("dotClock", s.dotClock)
            .putBoolean("hlAlbum", s.highlighterAlbum)
            .putFloat("specSens", s.spectrumSensitivity)
            .putBoolean("focusScenes", s.focusScenes)
            .putBoolean("strictReveal", s.strictReveal)
            .apply()
    }

    private inline fun <reified T : Enum<T>> enumOr(name: String?, def: T): T =
        runCatching { if (name == null) def else enumValueOf<T>(name) }.getOrDefault(def)
}
