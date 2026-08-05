package com.hakkan.offshare

import android.content.Context
import android.graphics.Bitmap
import android.util.Base64
import com.google.zxing.BarcodeFormat
import com.journeyapps.barcodescanner.BarcodeEncoder
import fi.iki.elonen.NanoHTTPD
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.URLDecoder

/**
 * A tiny web server embedded in the Android app so a phone can HOST an OffShare
 * session. Serves the same web UI (bundled in assets/web) and mirrors the Node
 * server's REST API, storing received files on the phone.
 */
class HostServer(private val ctx: Context, private val portNum: Int) : NanoHTTPD(portNum) {

    val dir: File = File(ctx.getExternalFilesDir(null), "OffShare-Files").apply { mkdirs() }
    private val textsFile = File(dir, ".texts.json")

    init {
        // Android has no usable java.io.tmpdir, so NanoHTTPD's default temp file
        // manager fails to store multipart uploads. Route temp files to cacheDir.
        val tmp = File(ctx.cacheDir, "offshare-upload").apply { mkdirs() }
        setTempFileManagerFactory {
            object : TempFileManager {
                private val created = mutableListOf<File>()
                override fun createTempFile(hint: String?): TempFile {
                    val f = File.createTempFile("up-", ".tmp", tmp)
                    created.add(f)
                    return object : TempFile {
                        private val out = java.io.FileOutputStream(f)
                        override fun open() = out
                        override fun delete() {
                            try { out.close() } catch (_: Exception) {}
                            f.delete(); created.remove(f)
                        }
                        override fun getName() = f.absolutePath
                    }
                }
                override fun clear() { created.forEach { it.delete() }; created.clear() }
            }
        }
    }

    fun lanIp(): String {
        try {
            for (intf in NetworkInterface.getNetworkInterfaces()) {
                if (!intf.isUp || intf.isLoopback) continue
                for (addr in intf.inetAddresses) {
                    if (!addr.isLoopbackAddress && addr is Inet4Address) {
                        val ip = addr.hostAddress ?: continue
                        if (ip.startsWith("192.168.") || ip.startsWith("10.") ||
                            Regex("^172\\.(1[6-9]|2\\d|3[01])\\.").containsMatchIn(ip)) return ip
                    }
                }
            }
            for (intf in NetworkInterface.getNetworkInterfaces())
                for (addr in intf.inetAddresses)
                    if (!addr.isLoopbackAddress && addr is Inet4Address) return addr.hostAddress ?: "127.0.0.1"
        } catch (_: Exception) {}
        return "127.0.0.1"
    }

    val connectUrl: String get() = "http://${lanIp()}:$portNum"

    override fun serve(session: IHTTPSession): Response {
        return try {
            route(session)
        } catch (e: Exception) {
            newFixedLengthResponse(Response.Status.INTERNAL_ERROR, "text/plain", "error: ${e.message}")
        }
    }

    private fun route(s: IHTTPSession): Response {
        val uri = s.uri
        val m = s.method
        return when {
            uri == "/api/info" -> json(info())
            uri == "/api/items" -> json(JSONObject().put("items", items()))
            uri == "/api/upload" && m == Method.POST -> upload(s)
            uri == "/api/text" && m == Method.POST -> addText(s)
            uri.startsWith("/api/raw/") -> serveFile(dec(uri.removePrefix("/api/raw/")), false)
            uri.startsWith("/api/download/") -> serveFile(dec(uri.removePrefix("/api/download/")), true)
            uri.startsWith("/api/files/") && m == Method.DELETE -> deleteFile(dec(uri.removePrefix("/api/files/")))
            uri.startsWith("/api/text/") && m == Method.DELETE -> deleteText(uri.removePrefix("/api/text/"))
            else -> asset(if (uri == "/" || uri.isEmpty()) "index.html" else uri.trimStart('/'))
        }
    }

    /* ---------------------------------------------------------------- info */
    private fun info(): JSONObject {
        val url = connectUrl
        return JSONObject()
            .put("name", android.os.Build.MODEL ?: "Phone")
            .put("ip", lanIp()).put("port", portNum).put("url", url)
            .put("qr", qr(url)).put("storage", dir.absolutePath)
    }

    private fun qr(text: String): String = try {
        val bmp: Bitmap = BarcodeEncoder().encodeBitmap(text, BarcodeFormat.QR_CODE, 480, 480)
        val bos = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.PNG, 100, bos)
        "data:image/png;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP)
    } catch (_: Exception) { "" }

    /* --------------------------------------------------------------- items */
    private fun items(): JSONArray {
        val arr = ArrayList<JSONObject>()
        dir.listFiles()?.forEach { f ->
            if (f.isFile && !f.name.startsWith(".")) {
                arr.add(JSONObject().put("kind", "file").put("name", f.name)
                    .put("size", f.length()).put("mtime", f.lastModified()).put("type", fileType(f.name)))
            }
        }
        loadTexts().let { texts ->
            for (i in 0 until texts.length()) {
                val t = texts.getJSONObject(i)
                arr.add(JSONObject().put("kind", "text").put("type", "text")
                    .put("id", t.optString("id")).put("content", t.optString("content"))
                    .put("from", t.optString("from")).put("mtime", t.optLong("mtime")))
            }
        }
        arr.sortByDescending { it.optLong("mtime") }
        return JSONArray(arr)
    }

    /* -------------------------------------------------------------- upload */
    private fun upload(s: IHTTPSession): Response {
        val map = HashMap<String, String>()
        s.parseBody(map)
        val tmp = map["files"]
        val original = s.parameters["files"]?.firstOrNull() ?: "file"
        if (tmp != null) {
            val name = uniqueName(safeName(original))
            File(tmp).inputStream().use { input ->
                File(dir, name).outputStream().use { input.copyTo(it) }
            }
        }
        return json(JSONObject().put("ok", true))
    }

    private fun addText(s: IHTTPSession): Response {
        val map = HashMap<String, String>()
        s.parseBody(map)
        val body = map["postData"] ?: "{}"
        val j = JSONObject(body)
        val content = j.optString("content", "")
        if (content.isBlank()) return newFixedLengthResponse(Response.Status.BAD_REQUEST, "application/json", "{\"ok\":false}")
        val texts = loadTexts()
        texts.put(JSONObject().put("id", java.util.UUID.randomUUID().toString())
            .put("content", content.take(500000)).put("from", j.optString("from", "A device"))
            .put("mtime", System.currentTimeMillis()))
        saveTexts(texts)
        return json(JSONObject().put("ok", true))
    }

    /* ---------------------------------------------------------- files/text */
    private fun serveFile(name: String, download: Boolean): Response {
        val f = File(dir, safeName(name))
        if (!f.exists() || !f.isFile) return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "Not found")
        val res = newFixedLengthResponse(Response.Status.OK, mimeFor(name), FileInputStream(f), f.length())
        res.addHeader("Content-Disposition", (if (download) "attachment" else "inline") + "; filename=\"" + name + "\"")
        return res
    }

    private fun deleteFile(name: String): Response {
        val f = File(dir, safeName(name))
        if (f.exists()) f.delete()
        return json(JSONObject().put("ok", true))
    }

    private fun deleteText(id: String): Response {
        val texts = loadTexts()
        val kept = JSONArray()
        for (i in 0 until texts.length()) {
            val t = texts.getJSONObject(i)
            if (t.optString("id") != id) kept.put(t)
        }
        saveTexts(kept)
        return json(JSONObject().put("ok", true))
    }

    /* -------------------------------------------------------------- assets */
    private fun asset(path: String): Response {
        return try {
            val bytes = ctx.assets.open("web/$path").readBytes()
            newFixedLengthResponse(Response.Status.OK, mimeFor(path), ByteArrayInputStream(bytes), bytes.size.toLong())
        } catch (e: Exception) {
            newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "Not found")
        }
    }

    /* -------------------------------------------------------------- helpers */
    private fun json(o: JSONObject) = newFixedLengthResponse(Response.Status.OK, "application/json", o.toString())
    private fun dec(s: String) = try { URLDecoder.decode(s, "UTF-8") } catch (e: Exception) { s }
    private fun safeName(n: String) = File(n).name.replace(Regex("[\\\\/:*?\"<>|]"), "_").ifBlank { "file" }
    private fun uniqueName(name: String): String {
        val dot = name.lastIndexOf('.')
        val stem = if (dot > 0) name.substring(0, dot) else name
        val ext = if (dot > 0) name.substring(dot) else ""
        var candidate = name; var n = 1
        while (File(dir, candidate).exists()) { candidate = "$stem ($n)$ext"; n++ }
        return candidate
    }

    private fun loadTexts(): JSONArray = try {
        if (textsFile.exists()) JSONArray(textsFile.readText()) else JSONArray()
    } catch (e: Exception) { JSONArray() }

    private fun saveTexts(a: JSONArray) { try { textsFile.writeText(a.toString()) } catch (_: Exception) {} }

    private fun fileType(name: String): String {
        val e = name.substringAfterLast('.', "").lowercase()
        return when (e) {
            "jpg", "jpeg", "png", "gif", "webp", "bmp", "svg", "heic", "avif" -> "image"
            "mp4", "mov", "mkv", "webm", "avi", "m4v", "3gp" -> "video"
            "mp3", "wav", "ogg", "m4a", "flac", "aac" -> "audio"
            "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "md", "csv" -> "document"
            "zip", "rar", "7z", "tar", "gz" -> "archive"
            else -> "other"
        }
    }

    private fun mimeFor(name: String): String = when (name.substringAfterLast('.', "").lowercase()) {
        "html" -> "text/html"; "css" -> "text/css"; "js" -> "application/javascript"
        "json" -> "application/json"; "svg" -> "image/svg+xml"; "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"; "gif" -> "image/gif"; "webp" -> "image/webp"
        "mp4" -> "video/mp4"; "webm" -> "video/webm"; "mp3" -> "audio/mpeg"
        "pdf" -> "application/pdf"; "txt", "md" -> "text/plain"
        else -> "application/octet-stream"
    }
}
