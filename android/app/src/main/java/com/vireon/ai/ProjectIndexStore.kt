package com.vireon.ai

import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Native mirror of the shared `ProjectMeta` list.
 *
 * The web editor remains the single source of truth (IndexedDB). This store
 * only keeps lightweight metadata so the native launcher can show real,
 * saved projects without opening the WebView. It never stores project content
 * and never invents a project that does not exist in the web database.
 *
 * The file is written atomically (temp file + rename), so a launcher read
 * during an editor autosave sees either the old or the new complete index.
 */
class ProjectIndexStore(private val file: File) {

    companion object {
        /** Keep the native index bounded; the web list remains unlimited. */
        const val MAX_PROJECTS = 500
        private const val MAX_NAME_CHARS = 200
        private const val MAX_THUMB_CHARS = 256 * 1024
        private val ID_PATTERN = Regex("^[A-Za-z0-9._:-]{1,128}$")
        private val PRESETS = setOf("reels-15", "reels-30", "reels-60", "story-60", "full")

        // Shared by every instance in the process so two bridge/activity
        // instances cannot interleave a read-modify-write cycle.
        private val globalLock = Any()

        fun isValidId(value: String?): Boolean =
            value != null && ID_PATTERN.matches(value.trim())
    }

    /** Reads and normalises the current index. Corrupt files degrade to empty. */
    fun read(): JSONArray = synchronized(globalLock) {
        val raw = try {
            if (file.exists()) file.readText(Charsets.UTF_8) else ""
        } catch (_: Exception) {
            ""
        }
        if (raw.isBlank()) return@synchronized JSONArray()
        try {
            normalise(JSONArray(raw))
        } catch (_: Exception) {
            JSONArray()
        }
    }

    /** Replaces the whole index with the authoritative web list. */
    fun replace(projects: JSONArray): JSONArray = synchronized(globalLock) {
        val normalised = normalise(projects)
        write(normalised)
        normalised
    }

    /** Inserts or updates one project. Returns the stored (normalised) record. */
    fun upsert(project: JSONObject): JSONObject = synchronized(globalLock) {
        val normalised = normaliseProject(project)
            ?: throw BridgeException("BAD_ARGS", "Invalid project metadata")
        val current = read()
        val next = JSONArray()
        var replaced = false
        for (i in 0 until current.length()) {
            val item = current.optJSONObject(i) ?: continue
            if (item.optString("id") == normalised.optString("id")) {
                next.put(normalised)
                replaced = true
            } else {
                next.put(item)
            }
        }
        if (!replaced) next.put(normalised)
        val trimmed = trimToLimit(next)
        write(trimmed)
        normalised
    }

    /** Removes one project from the index. Returns true only if it existed. */
    fun remove(id: String): Boolean = synchronized(globalLock) {
        if (!isValidId(id)) return@synchronized false
        val current = read()
        val next = JSONArray()
        var removed = false
        for (i in 0 until current.length()) {
            val item = current.optJSONObject(i) ?: continue
            if (item.optString("id") == id.trim()) {
                removed = true
            } else {
                next.put(item)
            }
        }
        if (removed) write(next)
        removed
    }

    private fun normalise(projects: JSONArray): JSONArray {
        val byId = LinkedHashMap<String, JSONObject>()
        for (i in 0 until projects.length()) {
            val item = projects.optJSONObject(i) ?: continue
            val normalised = normaliseProject(item) ?: continue
            // Last write wins, matching the web list order.
            byId[normalised.optString("id")] = normalised
        }
        val sorted = byId.values.sortedByDescending { it.optLong("updatedAt", 0L) }
        val out = JSONArray()
        for (project in sorted.take(MAX_PROJECTS)) out.put(project)
        return out
    }

    private fun normaliseProject(raw: JSONObject): JSONObject? {
        val id = raw.optString("id").trim()
        if (!isValidId(id)) return null

        val name = raw.optString("name").trim()
            .take(MAX_NAME_CHARS)
            .ifBlank { "Untitled project" }

        val updatedAt = raw.optLong("updatedAt", 0L).coerceAtLeast(0L)

        val duration = raw.optDouble("duration", 0.0)
            .takeIf { it.isFinite() && it > 0.0 }
            ?.coerceAtMost(7.0 * 24.0 * 60.0 * 60.0)
            ?: 0.0

        val preset = raw.optString("preset", "full")
            .takeIf { PRESETS.contains(it) } ?: "full"

        val record = JSONObject()
            .put("id", id)
            .put("name", name)
            .put("updatedAt", updatedAt)
            .put("duration", duration)
            .put("preset", preset)

        // Thumbnails are optional and only kept when they are small image data
        // URLs; the launcher can render them without touching project content.
        val thumb = raw.optString("thumb", "")
        if (thumb.startsWith("data:image/") && thumb.length <= MAX_THUMB_CHARS) {
            record.put("thumb", thumb)
        }

        return record
    }

    private fun trimToLimit(projects: JSONArray): JSONArray {
        val sorted = JSONArray()
        val items = mutableListOf<JSONObject>()
        for (i in 0 until projects.length()) {
            projects.optJSONObject(i)?.let { items.add(it) }
        }
        items.sortedByDescending { it.optLong("updatedAt", 0L) }
            .take(MAX_PROJECTS)
            .forEach { sorted.put(it) }
        return sorted
    }

    private fun write(projects: JSONArray) {
        val parent = file.absoluteFile.parentFile ?: return
        parent.mkdirs()
        val tmp = File(parent, "${file.name}.tmp")
        val payload = projects.toString()
        try {
            tmp.writeText(payload, Charsets.UTF_8)
            // On Android/Linux rename(2) atomically replaces the destination,
            // so readers never observe a missing or half-written index.
            if (tmp.renameTo(file)) return
            // Some filesystems refuse to replace an existing target.
            if (file.exists() && !file.delete()) {
                file.writeText(payload, Charsets.UTF_8)
                tmp.delete()
                return
            }
            if (!tmp.renameTo(file)) {
                file.writeText(payload, Charsets.UTF_8)
                tmp.delete()
            }
        } catch (e: Exception) {
            tmp.delete()
            throw BridgeException("INDEX_WRITE_FAILED", e.message ?: "Could not write project index")
        }
    }
}
