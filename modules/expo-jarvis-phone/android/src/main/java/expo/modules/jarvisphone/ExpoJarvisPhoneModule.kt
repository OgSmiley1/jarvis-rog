package expo.modules.jarvisphone

import android.Manifest
import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.AlarmClock
import android.provider.CalendarContract
import android.provider.CallLog
import android.provider.ContactsContract
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/**
 * What JARVIS can read and do on the phone, each behind its own Android
 * permission. Every read checks its permission first and fails with
 * "PERMISSION_DENIED:<name>" so JARVIS can say exactly what to allow, instead
 * of returning an empty list that sounds like "you have no messages".
 *
 * Nothing here sends a message by itself: texting opens the SMS app with the
 * recipient and words filled in, and the owner presses Send.
 */
class ExpoJarvisPhoneModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ExpoJarvisPhone")

    // Android's exit record has no Java stack, so keep the last one ourselves,
    // then let the normal crash handling continue unchanged.
    OnCreate {
      val file = crashFile() ?: return@OnCreate
      if (!handlerInstalled) {
        handlerInstalled = true
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
          try {
            file.writeText(System.currentTimeMillis().toString() + "\n" + error.stackTraceToString().take(12_000))
          } catch (_: Throwable) {
          }
          previous?.uncaughtException(thread, error)
        }
      }
    }

    // How the previous run ended, from Android itself (API 30+).
    Function("lastExit") {
      val context = context() ?: return@Function null
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return@Function null
      val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      val exit = manager.getHistoricalProcessExitReasons(context.packageName, 0, 8)
        .firstOrNull { it.processName == context.packageName } ?: return@Function null
      mapOf(
        "at" to exit.timestamp.toDouble(),
        "reason" to exitReason(exit.reason),
        "status" to exit.status,
        "description" to (exit.description ?: ""),
        "pssKb" to exit.pss.toDouble(),
        "stack" to exitStack(exit),
      )
    }

    Function("hasPermission") { permission: String ->
      val context = context() ?: return@Function false
      context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
    }

    AsyncFunction("findContacts") { query: String, limit: Int ->
      val context = requireGranted(Manifest.permission.READ_CONTACTS)
      val results = mutableListOf<Map<String, Any?>>()
      val seen = HashSet<String>()
      context.contentResolver.query(
        ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
        arrayOf(
          ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
          ContactsContract.CommonDataKinds.Phone.NUMBER,
          ContactsContract.CommonDataKinds.Phone.TYPE,
        ),
        "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} LIKE ?",
        arrayOf("%$query%"),
        "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} ASC",
      )?.use { cursor ->
        while (cursor.moveToNext() && results.size < limit) {
          val name = cursor.getString(0) ?: continue
          val number = cursor.getString(1) ?: continue
          val key = name + "|" + number.filter { it.isDigit() }.takeLast(9)
          if (!seen.add(key)) continue
          val type = ContactsContract.CommonDataKinds.Phone.getTypeLabel(context.resources, cursor.getInt(2), "").toString()
          results.add(mapOf("name" to name, "number" to number, "type" to type))
        }
      }
      results
    }

    // Opens the dialler with the number filled in. The owner presses Call:
    // JARVIS never places a call by itself (owner's decision, 26 Sep 2026).
    Function("placeCall") { number: String ->
      val context = context() ?: throw IllegalStateException("NO_CONTEXT")
      val intent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(number)))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
      "dialer"
    }

    // Timers and alarms go to the owner's Clock app through Android's public
    // AlarmClock intents. The result says only that the Clock app accepted the
    // request ("dispatched") or that no Clock app can take it — never that the
    // timer is running, which JARVIS cannot see.
    Function("setTimer") { seconds: Int, message: String ->
      val context = context() ?: return@Function "unavailable"
      if (seconds < 1 || seconds > 86_400) return@Function "invalid"
      val intent = Intent(AlarmClock.ACTION_SET_TIMER)
        .putExtra(AlarmClock.EXTRA_LENGTH, seconds)
        .putExtra(AlarmClock.EXTRA_MESSAGE, message)
        .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        context.startActivity(intent)
        "dispatched"
      } catch (_: Exception) {
        "no-clock-app"
      }
    }

    Function("setAlarm") { hour: Int, minute: Int, message: String ->
      val context = context() ?: return@Function "unavailable"
      if (hour !in 0..23 || minute !in 0..59) return@Function "invalid"
      val intent = Intent(AlarmClock.ACTION_SET_ALARM)
        .putExtra(AlarmClock.EXTRA_HOUR, hour)
        .putExtra(AlarmClock.EXTRA_MINUTES, minute)
        .putExtra(AlarmClock.EXTRA_MESSAGE, message)
        .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        context.startActivity(intent)
        "dispatched"
      } catch (_: Exception) {
        "no-clock-app"
      }
    }

    Function("showTimers") {
      val context = context() ?: return@Function false
      try {
        context.startActivity(Intent(AlarmClock.ACTION_SHOW_TIMERS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
      } catch (_: Exception) {
        false
      }
    }

    AsyncFunction("recentMessages") { limit: Int ->
      val context = requireGranted(Manifest.permission.READ_SMS)
      val results = mutableListOf<Map<String, Any?>>()
      context.contentResolver.query(
        Uri.parse("content://sms/inbox"),
        arrayOf("address", "body", "date", "read"),
        null,
        null,
        "date DESC",
      )?.use { cursor ->
        while (cursor.moveToNext() && results.size < limit) {
          val address = cursor.getString(0) ?: ""
          results.add(
            mapOf(
              "from" to (contactName(context, address) ?: address),
              "body" to (cursor.getString(1) ?: ""),
              "date" to cursor.getLong(2).toDouble(),
              "read" to (cursor.getInt(3) == 1),
            ),
          )
        }
      }
      results
    }

    AsyncFunction("recentCalls") { limit: Int ->
      val context = requireGranted(Manifest.permission.READ_CALL_LOG)
      val results = mutableListOf<Map<String, Any?>>()
      context.contentResolver.query(
        CallLog.Calls.CONTENT_URI,
        arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.CACHED_NAME, CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION),
        null,
        null,
        "${CallLog.Calls.DATE} DESC",
      )?.use { cursor ->
        while (cursor.moveToNext() && results.size < limit) {
          val number = cursor.getString(0) ?: ""
          val kind = when (cursor.getInt(2)) {
            CallLog.Calls.INCOMING_TYPE -> "incoming"
            CallLog.Calls.OUTGOING_TYPE -> "outgoing"
            CallLog.Calls.MISSED_TYPE -> "missed"
            CallLog.Calls.REJECTED_TYPE -> "rejected"
            CallLog.Calls.BLOCKED_TYPE -> "blocked"
            else -> "other"
          }
          results.add(
            mapOf(
              "name" to (cursor.getString(1)?.takeIf { it.isNotBlank() } ?: number),
              "number" to number,
              "kind" to kind,
              "date" to cursor.getLong(3).toDouble(),
              "seconds" to cursor.getLong(4).toDouble(),
            ),
          )
        }
      }
      results
    }

    AsyncFunction("calendarEvents") { startMs: Double, endMs: Double, limit: Int ->
      val context = requireGranted(Manifest.permission.READ_CALENDAR)
      val uri = CalendarContract.Instances.CONTENT_URI.buildUpon().also {
        ContentUris.appendId(it, startMs.toLong())
        ContentUris.appendId(it, endMs.toLong())
      }.build()
      val results = mutableListOf<Map<String, Any?>>()
      context.contentResolver.query(
        uri,
        arrayOf(
          CalendarContract.Instances.TITLE,
          CalendarContract.Instances.BEGIN,
          CalendarContract.Instances.END,
          CalendarContract.Instances.ALL_DAY,
          CalendarContract.Instances.EVENT_LOCATION,
        ),
        null,
        null,
        "${CalendarContract.Instances.BEGIN} ASC",
      )?.use { cursor ->
        while (cursor.moveToNext() && results.size < limit) {
          results.add(
            mapOf(
              "title" to (cursor.getString(0) ?: "Untitled"),
              "begin" to cursor.getLong(1).toDouble(),
              "end" to cursor.getLong(2).toDouble(),
              "allDay" to (cursor.getInt(3) == 1),
              "location" to cursor.getString(4),
            ),
          )
        }
      }
      results
    }

    // Opens the calendar's own "new event" screen, filled in. No permission
    // needed, and the owner confirms it there.
    Function("addCalendarEvent") { title: String, startMs: Double, endMs: Double ->
      val context = context() ?: throw IllegalStateException("NO_CONTEXT")
      val intent = Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI)
        .putExtra(CalendarContract.Events.TITLE, title)
        .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, startMs.toLong())
        .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, endMs.toLong())
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
      true
    }

    AsyncFunction("installedApps") {
      val context = context() ?: throw IllegalStateException("NO_CONTEXT")
      val pm = context.packageManager
      val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
      pm.queryIntentActivities(launcher, 0)
        .map { mapOf("label" to it.loadLabel(pm).toString(), "package" to it.activityInfo.packageName) }
        .distinctBy { it["package"] }
    }

    // Copies the text first, so the owner can paste it if the app opens empty,
    // then offers it through Android's normal share door. The owner sends it.
    Function("askApp") { packageName: String, text: String ->
      val context = context() ?: return@Function "unavailable"
      val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      clipboard.setPrimaryClip(ClipData.newPlainText("JARVIS", text))
      val share = Intent(Intent.ACTION_SEND)
        .setType("text/plain")
        .setPackage(packageName)
        .putExtra(Intent.EXTRA_TEXT, text)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        context.startActivity(share)
        return@Function "shared"
      } catch (_: Exception) {
        // This app takes no shared text: open it normally instead.
      }
      val launch = context.packageManager.getLaunchIntentForPackage(packageName) ?: return@Function "unavailable"
      context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      "opened"
    }

    // Read only when the owner says "read Muse"; Android allows it only on screen.
    Function("clipboardText") {
      val context = context() ?: return@Function null
      val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString()
    }

    Function("openApp") { packageName: String ->
      val context = context() ?: throw IllegalStateException("NO_CONTEXT")
      val intent = context.packageManager.getLaunchIntentForPackage(packageName) ?: return@Function false
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    }
  }

  private fun crashFile(): File? = context()?.let { File(it.filesDir, "last-java-crash.txt") }

  private fun exitReason(reason: Int): String = when (reason) {
    ApplicationExitInfo.REASON_CRASH -> "CRASH"
    ApplicationExitInfo.REASON_CRASH_NATIVE -> "CRASH_NATIVE"
    ApplicationExitInfo.REASON_ANR -> "ANR"
    ApplicationExitInfo.REASON_LOW_MEMORY -> "LOW_MEMORY"
    ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "INITIALIZATION_FAILURE"
    ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "EXCESSIVE_RESOURCE_USAGE"
    ApplicationExitInfo.REASON_USER_REQUESTED -> "USER_REQUESTED"
    ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "PERMISSION_CHANGE"
    else -> "OTHER_$reason"
  }

  private fun exitStack(exit: ApplicationExitInfo): String {
    if (exit.reason == ApplicationExitInfo.REASON_CRASH) {
      val saved = try { crashFile()?.takeIf { it.isFile }?.readText() } catch (_: Exception) { null } ?: return ""
      val at = saved.substringBefore('\n').toLongOrNull() ?: return ""
      // Only the stack that belongs to this exit, not one from an older crash.
      return if (kotlin.math.abs(exit.timestamp - at) < 60_000) saved.substringAfter('\n') else ""
    }
    if (exit.reason != ApplicationExitInfo.REASON_CRASH_NATIVE && exit.reason != ApplicationExitInfo.REASON_ANR) return ""
    // A native tombstone is a protobuf: keep its readable parts (signal, abort
    // message, library and function names), which is what names the culprit.
    return try {
      exit.traceInputStream?.use { stream ->
        val buffer = ByteArray(262_144)
        var size = 0
        while (size < buffer.size) {
          val read = stream.read(buffer, size, buffer.size - size)
          if (read < 0) break
          size += read
        }
        Regex("[\\x20-\\x7E]{5,}").findAll(String(buffer, 0, size, Charsets.ISO_8859_1))
          .map { it.value }
          .filter { it.contains("SIG") || it.contains("abort", true) || it.contains(".so") || it.contains("llama") || it.contains("ggml") || it.contains("audioapi") || it.contains("executorch") || it.startsWith("at ") }
          .distinct()
          .take(120)
          .joinToString("\n")
          .take(12_000)
      } ?: ""
    } catch (_: Exception) {
      ""
    }
  }

  private fun context(): Context? = appContext.reactContext?.applicationContext

  private fun requireGranted(permission: String): Context {
    val context = context() ?: throw IllegalStateException("NO_CONTEXT")
    if (context.checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) {
      throw SecurityException("PERMISSION_DENIED:" + permission.substringAfterLast('.'))
    }
    return context
  }

  private fun contactName(context: Context, number: String): String? {
    if (number.isBlank()) return null
    if (context.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return null
    val uri = Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(number))
    return try {
      context.contentResolver.query(uri, arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) cursor.getString(0) else null
      }
    } catch (_: IllegalArgumentException) {
      null
    }
  }

  private companion object {
    // The process outlives a JS reload; one handler is enough.
    var handlerInstalled = false
  }
}
