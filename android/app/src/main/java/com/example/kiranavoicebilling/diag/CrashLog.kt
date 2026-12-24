package com.example.kiranavoicebilling.diag

import android.content.Context
import java.io.File
import java.io.PrintWriter
import java.io.StringWriter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Local crash log stored in app-private filesDir (R6.1).
 * Never records audio bytes or the shop PIN; redacts any pin/token query parameter defensively.
 */
object CrashLog {
    private const val FILE_NAME = "last_crash.txt"
    private const val MAX_BYTES = 16 * 1024

    @Volatile
    private var installed = false

    fun install(context: Context) {
        if (installed) return
        installed = true
        val appContext = context.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            runCatching { record(appContext, thread.name, throwable) }
            previous?.uncaughtException(thread, throwable)
        }
    }

    internal fun record(context: Context, threadName: String, throwable: Throwable) {
        val sw = StringWriter()
        throwable.printStackTrace(PrintWriter(sw))
        val ts = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())
        val raw = "[$ts] Thread: $threadName\n${sw.toString()}"
        val safe = redact(raw).take(MAX_BYTES)
        crashFile(context).writeText(safe)
    }

    fun read(context: Context): String? {
        val file = crashFile(context)
        return if (file.exists() && file.length() > 0) file.readText() else null
    }

    fun clear(context: Context) {
        runCatching { crashFile(context).delete() }
    }

    internal fun redact(text: String): String =
        text
            .replace(Regex("(?i)(authorization)\\s*:\\s*bearer\\s+[^\\s\"']+"), "$1: Bearer <redacted>")
            .replace(Regex("(?i)(\"?(?:pin|x-shop-pin|token|key)\"?\\s*(?:[:=]|%3d)\\s*\"?)[^\\s&\"',}]+"), "$1<redacted>")

    private fun crashFile(context: Context): File = File(context.filesDir, FILE_NAME)
}
