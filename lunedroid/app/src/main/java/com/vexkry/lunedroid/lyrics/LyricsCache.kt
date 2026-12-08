package com.vexkry.lunedroid.lyrics

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject

/** SQLite: sarki sozleri (negatif sonuclar 24 saat) + sarki bazli kalici ofset (-2000..+2000 ms). */
class LyricsCache(context: Context) : SQLiteOpenHelper(context, "lune_cache.db", null, 2) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE lyrics(key TEXT PRIMARY KEY, payload TEXT NOT NULL, found INTEGER NOT NULL, ts INTEGER NOT NULL)")
        db.execSQL("CREATE TABLE offsets(key TEXT PRIMARY KEY, offset_ms INTEGER NOT NULL)")
        db.execSQL("CREATE TABLE IF NOT EXISTS rejects(key TEXT NOT NULL, rid TEXT NOT NULL, PRIMARY KEY(key, rid))")
    }
    override fun onUpgrade(db: SQLiteDatabase, o: Int, n: Int) {
        if (o < 2) db.execSQL("CREATE TABLE IF NOT EXISTS rejects(key TEXT NOT NULL, rid TEXT NOT NULL, PRIMARY KEY(key, rid))")
    }

    fun rejects(key: String): Set<String> = runCatching {
        readableDatabase.rawQuery("SELECT rid FROM rejects WHERE key=?", arrayOf(key)).use { c -> buildSet { while (c.moveToNext()) add(c.getString(0)) } }
    }.getOrDefault(emptySet())

    /** Kullanici "yanlis soz" dedi: surumu reddet + onbellegi sil. */
    fun reject(key: String, rid: String) {
        runCatching {
            writableDatabase.insertWithOnConflict("rejects", null, ContentValues().apply { put("key", key); put("rid", rid) }, SQLiteDatabase.CONFLICT_IGNORE)
            writableDatabase.delete("lyrics", "key=?", arrayOf(key))
        }
    }

    fun get(key: String): Lyrics? = runCatching {
        readableDatabase.rawQuery("SELECT payload, found, ts FROM lyrics WHERE key=?", arrayOf(key)).use { c ->
            if (!c.moveToFirst()) return null
            if (c.getInt(1) == 0 && System.currentTimeMillis() - c.getLong(2) > 24 * 3600_000L) return null
            decode(c.getString(0))
        }
    }.getOrNull()

    fun put(key: String, lyrics: Lyrics, found: Boolean) {
        runCatching {
            writableDatabase.insertWithOnConflict("lyrics", null, ContentValues().apply {
                put("key", key); put("payload", encode(lyrics)); put("found", if (found) 1 else 0); put("ts", System.currentTimeMillis())
            }, SQLiteDatabase.CONFLICT_REPLACE)
        }
    }

    fun offset(key: String): Int = runCatching {
        readableDatabase.rawQuery("SELECT offset_ms FROM offsets WHERE key=?", arrayOf(key)).use { if (it.moveToFirst()) it.getInt(0) else 0 }
    }.getOrDefault(0)

    fun setOffset(key: String, ms: Int) {
        runCatching {
            if (ms == 0) writableDatabase.delete("offsets", "key=?", arrayOf(key))
            else writableDatabase.insertWithOnConflict("offsets", null, ContentValues().apply { put("key", key); put("offset_ms", ms) }, SQLiteDatabase.CONFLICT_REPLACE)
        }
    }

    private fun encode(l: Lyrics): String = JSONObject().apply {
        put("kind", l.kind.name); put("src", l.source); put("sync", l.sync.name); put("rid", l.rid)
        put("lines", JSONArray().apply {
            l.lines.forEach { ln ->
                put(JSONObject().apply {
                    put("t", ln.t); put("x", ln.text)
                    ln.words?.let { ws -> put("w", JSONArray().apply { ws.forEach { put(JSONArray().put(it.t).put(it.text).put(it.e)) } }) }
                })
            }
        })
    }.toString()

    private fun decode(s: String): Lyrics {
        val o = JSONObject(s)
        val arr = o.getJSONArray("lines")
        val lines = (0 until arr.length()).map { i ->
            val l = arr.getJSONObject(i)
            val w = l.optJSONArray("w")?.let { wa -> (0 until wa.length()).map { j -> wa.getJSONArray(j).let { LyricWord(it.getLong(0), it.getString(1), it.optLong(2, -1L)) } } }
            LyricLine(l.getLong("t"), l.getString("x"), w)
        }
        return Lyrics(LyricsKind.valueOf(o.getString("kind")), lines, "cache:" + o.optString("src", "?"),
            runCatching { SyncType.valueOf(o.getString("sync")) }.getOrNull(), o.optString("rid", ""))
    }
}
