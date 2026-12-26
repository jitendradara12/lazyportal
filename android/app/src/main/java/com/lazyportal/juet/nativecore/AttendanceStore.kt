package com.lazyportal.juet.nativecore

import android.content.Context
import com.lazyportal.juet.widget.AttendanceWidgetProvider
import org.json.JSONObject

/**
 * Private on-device snapshot & preference store for the native Compose attendance screen
 * and home-screen widget. Covered by android:allowBackup="false" in AndroidManifest.xml.
 */
object AttendanceStore {
    private const val PREFS_NAME = "lazyportal_native_attendance"
    private const val KEY_SNAPSHOT = "snapshot_json"
    private const val KEY_TARGET = "default_target"
    private const val KEY_DISCREET = "discreet"
    val TARGETS: List<Int> = listOf(70, 75, 80, 85, 90)

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun loadSnapshot(context: Context): AttendanceSnapshot? {
        val raw = prefs(context).getString(KEY_SNAPSHOT, null) ?: return null
        return runCatching { AttendanceParser.snapshotFromJson(JSONObject(raw)) }.getOrNull()
    }

    fun saveSnapshot(context: Context, snapshot: AttendanceSnapshot) {
        prefs(context).edit()
            .putString(KEY_SNAPSHOT, AttendanceParser.snapshotToJson(snapshot).toString())
            .apply()
        AttendanceWidgetProvider.refreshAll(context)
    }

    fun loadTarget(context: Context): Int {
        val saved = prefs(context).getInt(KEY_TARGET, 70)
        return if (saved in TARGETS) saved else 70
    }

    fun saveTarget(context: Context, target: Int) {
        val safe = if (target in TARGETS) target else 70
        prefs(context).edit().putInt(KEY_TARGET, safe).apply()
        AttendanceWidgetProvider.refreshAll(context)
    }

    fun loadDiscreet(context: Context): Boolean = prefs(context).getBoolean(KEY_DISCREET, false)

    fun saveDiscreet(context: Context, discreet: Boolean) {
        prefs(context).edit().putBoolean(KEY_DISCREET, discreet).apply()
    }

    /** Offline sample dataset so the standalone Compose preview & unconfigured widget render immediately. */
    fun sampleSnapshot(nowMillis: Long = System.currentTimeMillis()): AttendanceSnapshot = AttendanceSnapshot(
        semester = Semester(registrationId = "sample", registrationCode = "2026ODDSEM", styNumber = "5"),
        updatedAtMillis = nowMillis,
        isSample = true,
        subjects = listOf(
            SubjectAttendance(
                id = "cs301",
                subjectCode = "OPERATING SYSTEMS(18B11CI311)",
                name = "Operating Systems",
                badge = "18B11CI311",
                pctText = "65.8%",
                pctNum = 65.8,
                isShort = true,
                colorTier = ColorTier.RED,
                totalClasses = 38,
                totalPresent = 25,
                hasHeldClasses = true,
                includesPractical = false,
                lecturePct = 65.8,
                tutorialPct = 66.7,
                classes = listOf(
                    ClassRecord("24/12/2026 09:00 AM", false, "L"),
                    ClassRecord("22/12/2026 11:00 AM", true, "L"),
                    ClassRecord("19/12/2026 10:00 AM", true, "T"),
                    ClassRecord("17/12/2026 09:00 AM", false, "L"),
                    ClassRecord("15/12/2026 11:00 AM", true, "L"),
                    ClassRecord("12/12/2026 10:00 AM", false, "T"),
                ),
            ),
            SubjectAttendance(
                id = "cs302",
                subjectCode = "COMPUTER NETWORKS(18B11CI312)",
                name = "Computer Networks",
                badge = "18B11CI312",
                pctText = "76.2%",
                pctNum = 76.2,
                isShort = false,
                colorTier = ColorTier.YELLOW,
                totalClasses = 42,
                totalPresent = 32,
                hasHeldClasses = true,
                includesPractical = false,
                lecturePct = 76.2,
                classes = listOf(
                    ClassRecord("24/12/2026 02:00 PM", true, "L"),
                    ClassRecord("21/12/2026 02:00 PM", true, "L"),
                    ClassRecord("18/12/2026 02:00 PM", false, "L"),
                    ClassRecord("16/12/2026 02:00 PM", true, "L"),
                ),
            ),
            SubjectAttendance(
                id = "cs303",
                subjectCode = "DATABASE SYSTEMS(18B11CI313)",
                name = "Database Systems",
                badge = "18B11CI313",
                pctText = "91.4%",
                pctNum = 91.4,
                isShort = false,
                colorTier = ColorTier.GREEN,
                totalClasses = 35,
                totalPresent = 32,
                hasHeldClasses = true,
                includesPractical = false,
                lecturePct = 90.0,
                tutorialPct = 100.0,
                classes = listOf(
                    ClassRecord("23/12/2026 10:00 AM", true, "L"),
                    ClassRecord("20/12/2026 03:00 PM", true, "T"),
                    ClassRecord("16/12/2026 10:00 AM", true, "L"),
                ),
            ),
            SubjectAttendance(
                id = "cs304",
                subjectCode = "MACHINE LEARNING LAB(18B17CI371)",
                name = "Machine Learning Lab",
                badge = "18B17CI371",
                pctText = "83.3%",
                pctNum = 83.3,
                isShort = false,
                colorTier = ColorTier.NORMAL,
                totalClasses = 12,
                totalPresent = 10,
                hasHeldClasses = true,
                includesPractical = true,
                practicalPct = 83.3,
                classes = listOf(
                    ClassRecord("23/12/2026 02:00 PM", true, "P"),
                    ClassRecord("16/12/2026 02:00 PM", false, "P"),
                    ClassRecord("09/12/2026 02:00 PM", true, "P"),
                ),
            ),
            SubjectAttendance(
                id = "cs305",
                subjectCode = "COMPILER DESIGN(18B11CI314)",
                name = "Compiler Design",
                badge = "18B11CI314",
                pctText = "68.4%",
                pctNum = 68.4,
                isShort = true,
                colorTier = ColorTier.RED,
                totalClasses = 19,
                totalPresent = 13,
                hasHeldClasses = true,
                includesPractical = false,
                lecturePct = 68.4,
                classes = listOf(
                    ClassRecord("24/12/2026 11:00 AM", false, "L"),
                    ClassRecord("22/12/2026 09:00 AM", true, "L"),
                    ClassRecord("18/12/2026 11:00 AM", true, "L"),
                ),
            ),
        ),
    )
}
