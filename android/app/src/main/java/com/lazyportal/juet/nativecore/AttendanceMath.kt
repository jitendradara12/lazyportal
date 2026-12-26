package com.lazyportal.juet.nativecore

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round

/**
 * Pure Kotlin port of packages/web/src/lib/attendanceCalc.ts.
 * Zero Android dependencies so parity runs directly on the JVM.
 */
object AttendanceMath {
    private val SMALL_WORDS = Regex("\\b(And|Or|Of|The|In|For|To|A|An)\\b")
    private val WORD_START = Regex("\\b\\w")
    private val SUBJECT_CODE_RE = Regex("^(.+?)\\(([^)]+)\\)$")
    private val NEEDS_CLEAN_DATETIME_RE = Regex(":[AP]M|[()\\-]|\\s\\s", RegexOption.IGNORE_CASE)
    private val AMPM_COLON_RE = Regex(":([AP]M)", RegexOption.IGNORE_CASE)
    private val PARENS_RE = Regex("[()]")
    private val DASH_RE = Regex("\\s*-\\s*")
    private val MULTI_SPACE_RE = Regex("\\s+")

    data class CombinedResult(
        val pct: String,
        val pctNum: Double?,
        val isShort: Boolean,
        val colorTier: ColorTier,
        val totalClasses: Int,
        val totalPresent: Int,
        val hasHeldClasses: Boolean,
        val includesPractical: Boolean,
    )

    fun titleCase(value: Any?): String {
        val raw = value?.toString() ?: return ""
        if (raw.isEmpty()) return ""
        val titled = WORD_START.replace(raw.lowercase(Locale.ROOT)) { it.value.uppercase(Locale.ROOT) }
        val lowerPrepositions = SMALL_WORDS.replace(titled) { it.value.lowercase(Locale.ROOT) }
        return lowerPrepositions.replaceFirstChar { it.uppercase(Locale.ROOT) }
    }

    fun subjectName(code: String?): Pair<String, String> {
        if (code.isNullOrEmpty()) return "" to ""
        val match = SUBJECT_CODE_RE.matchEntire(code)
        return if (match != null) {
            titleCase(match.groupValues[1].trim()) to match.groupValues[2]
        } else {
            titleCase(code) to ""
        }
    }

    fun rowSubId(row: JSONObject?): String {
        if (row == null) return ""
        for (key in arrayOf("subjectid", "individualsubjectcode", "subjectcode")) {
            if (row.has(key) && !row.isNull(key)) {
                val value = row.opt(key)?.toString()
                if (!value.isNullOrEmpty()) return value
            }
        }
        return ""
    }

    fun cleanDateTime(dt: String?): String {
        if (dt.isNullOrEmpty()) return "—"
        val trimmed = dt.trim()
        if (trimmed.isEmpty()) return "—"
        if (!NEEDS_CLEAN_DATETIME_RE.containsMatchIn(trimmed)) return trimmed
        return trimmed
            .replace(AMPM_COLON_RE, " $1")
            .replace(PARENS_RE, " ")
            .replace(DASH_RE, " – ")
            .replace(MULTI_SPACE_RE, " ")
            .trim()
    }

    fun parsePct(value: Any?): Double? {
        if (value == null || value === JSONObject.NULL) return null
        val cleaned = value.toString().replace("%", "").trim()
        if (cleaned.isEmpty()) return null
        val parsed = cleaned.toDoubleOrNull() ?: return null
        return if (parsed.isFinite()) parsed else null
    }

    fun percentagePrecision(value: Any?): Int {
        val decimals = value?.toString()?.replace("%", "")?.trim()?.substringAfter('.', "")?.length ?: 0
        return decimals.coerceIn(1, 100)
    }

    fun getColorTier(value: Double?): ColorTier = when {
        value == null -> ColorTier.NONE
        value < 70.0 -> ColorTier.RED
        value < 80.0 -> ColorTier.YELLOW
        value < 90.0 -> ColorTier.NORMAL
        else -> ColorTier.GREEN
    }

    fun computeBunkMargin(present: Int, total: Int, target: Double = 0.70): BunkMargin {
        if (total <= 0) return BunkMargin(MarginType.NONE, 0, "")
        // Work in percentage units so targets such as 0.80 avoid 1 - 0.8 rounding drift.
        val targetPercent = round(target * 10000.0) / 100.0
        if (present * 100.0 < targetPercent * total) {
            val needed = max(1, ceil((targetPercent * total - present * 100.0) / (100.0 - targetPercent)).toInt())
            return BunkMargin(
                type = MarginType.ATTEND,
                count = needed,
                text = "Need $needed ${if (needed == 1) "class" else "classes"}",
            )
        }
        val canBunk = max(0, floor((present * 100.0 - targetPercent * total) / targetPercent).toInt())
        return if (canBunk > 0) {
            BunkMargin(
                type = MarginType.BUNK,
                count = canBunk,
                text = "Can bunk $canBunk ${if (canBunk == 1) "class" else "classes"}",
            )
        } else {
            BunkMargin(type = MarginType.BUNK, count = 0, text = "Cannot bunk more")
        }
    }

    fun formatSheetMargin(margin: BunkMargin): String = when (margin.type) {
        MarginType.NONE -> ""
        MarginType.ATTEND -> "Attend ${margin.count} more"
        MarginType.BUNK -> if (margin.count > 0) "Can bunk ${margin.count}" else "Cannot bunk more"
    }

    fun simulateAttendance(
        totalPresent: Int,
        totalClasses: Int,
        attendDelta: Int,
        missDelta: Int,
        target: Double = 0.70,
        maxDelta: Int = 99,
        wronglyAbsentDelta: Int = 0,
    ): SimulatedAttendance {
        val safePresent = max(0, totalPresent)
        val safeClasses = max(safePresent, totalClasses)
        val actualAbsents = safeClasses - safePresent
        val wronglyAbsentCount = min(actualAbsents, max(0, wronglyAbsentDelta))
        val minAttend = if (safePresent > 0) -safePresent else 0
        val minMiss = if (safeClasses > safePresent) -(safeClasses - safePresent) else 0
        val attendCount = min(maxDelta, max(minAttend, attendDelta))
        val missCount = min(maxDelta, max(minMiss, missDelta))
        val simPresent = safePresent + attendCount + wronglyAbsentCount
        val simClasses = safeClasses + attendCount + missCount
        val pctNum = if (simClasses > 0) (simPresent.toDouble() / simClasses) * 100.0 else null
        return SimulatedAttendance(
            attendCount = attendCount,
            missCount = missCount,
            wronglyAbsentCount = wronglyAbsentCount,
            minAttend = minAttend,
            minMiss = minMiss,
            totalPresent = simPresent,
            totalClasses = simClasses,
            pctText = pctNum?.let { formatOneDecimal(it) + "%" } ?: "—",
            pctNum = pctNum,
            colorTier = getColorTier(pctNum),
            margin = computeBunkMargin(simPresent, simClasses, target),
        )
    }

    fun componentIds(raw: Any?): List<String> {
        if (raw == null || raw === JSONObject.NULL) return emptyList()
        return raw.toString()
            .split(',')
            .map { it.trim() }
            .filter { it.isNotEmpty() && !it.equals("null", ignoreCase = true) }
    }

    fun isLabRow(row: JSONObject): Boolean {
        val hasP = componentIds(row.opt("Psubjectcomponentid")).isNotEmpty() || parsePct(row.opt("Ppercentage")) != null
        val hasL = componentIds(row.opt("Lsubjectcomponentid")).isNotEmpty()
        val hasT = componentIds(row.opt("Tsubjectcomponentid")).isNotEmpty()
        return hasP && !hasL && !hasT
    }

    private fun countValue(raw: Any?): Int? {
        if (raw == null || raw === JSONObject.NULL) return null
        val text = raw.toString().trim()
        if (text.isEmpty()) return null
        val num = text.toDoubleOrNull() ?: return null
        if (!num.isFinite() || num < 0 || num != floor(num) || num > Int.MAX_VALUE) return null
        return num.toInt()
    }

    fun overviewCounts(row: JSONObject, type: String? = null): Pair<Int?, Int?> {
        fun firstCount(vararg keys: String): Int? {
            for (key in keys) {
                if (row.has(key)) {
                    val v = countValue(row.opt(key))
                    if (v != null) return v
                }
            }
            return null
        }
        return if (type != null) {
            firstCount("${type}totalclass", "${type}Totalclass", "${type.lowercase(Locale.ROOT)}totalclass") to
                firstCount("${type}totalpresent", "${type}Totalpresent", "${type.lowercase(Locale.ROOT)}totalpresent")
        } else {
            firstCount("totalclass", "totalclasses", "Totalclass") to
                firstCount("totalpresent", "totalpresents", "Totalpresent")
        }
    }

    private fun presence(item: JSONObject): Boolean? {
        // JUET also sends "Current"/"Previous" in attendancestatus — metadata, never attendance.
        val raw = when {
            item.has("present") && !item.isNull("present") -> item.opt("present")
            item.has("attendance") && !item.isNull("attendance") -> item.opt("attendance")
            item.has("status") && !item.isNull("status") -> item.opt("status")
            item.has("attendancestatus") && !item.isNull("attendancestatus") -> item.opt("attendancestatus")
            else -> return null
        }
        return when (raw.toString().trim().uppercase(Locale.ROOT)) {
            "Y", "YES", "PRESENT", "P", "1", "TRUE" -> true
            "N", "NO", "ABSENT", "A", "AB", "0", "FALSE" -> false
            else -> null
        }
    }

    fun readComponent(raw: Any?, type: String?, withClasses: Boolean = true): ComponentDetail? {
        if (raw == null || raw === JSONObject.NULL) return null
        val obj = raw as? JSONObject
        val list: JSONArray? = when {
            raw is JSONArray -> raw
            obj != null -> obj.optJSONArray("student_attdsummarylist")
                ?: obj.optJSONArray("attdsummarylist")
                ?: obj.optJSONArray("studentAttdsummarylist")
                ?: obj.optJSONArray("summary")
                ?: obj.optJSONArray("rows")
            else -> return null
        }
        val classes = mutableListOf<ClassRecord>()
        var total = 0
        var attended = 0
        if (list != null && list.length() > 0) {
            total = list.length()
            for (i in 0 until list.length()) {
                val item = list.optJSONObject(i) ?: return null
                val present = presence(item) ?: return null
                if (present) attended++
                if (withClasses) {
                    val dt = item.optString("datetime", item.optString("date", ""))
                    classes.add(ClassRecord(cleanDateTime(dt), present, type))
                }
            }
        } else if (obj != null) {
            val hasUnexpectedList = listOf("student_attdsummarylist", "attdsummarylist", "studentAttdsummarylist", "summary", "rows")
                .any { obj.has(it) && !obj.isNull(it) && obj.optJSONArray(it) == null }
            if (hasUnexpectedList) return null
            val heldRaw = obj.opt("totalclass") ?: obj.opt("totalclasses") ?: obj.opt("Totalclass")
            val presentRaw = obj.opt("totalpresent") ?: obj.opt("present") ?: obj.opt("Totalpresent")
            if (list == null || heldRaw != null || presentRaw != null) {
                val held = countValue(heldRaw)
                val present = countValue(presentRaw)
                if (held == null || present == null || present > held) return null
                total = held
                attended = present
            }
        }
        val pctStr = if (total > 0) formatOneDecimal((attended.toDouble() / total) * 100.0) else null
        return ComponentDetail(total = total, attended = attended, absent = total - attended, pct = pctStr, classes = classes)
    }

    fun combinedAttendance(
        row: JSONObject,
        detailsByComponent: Map<String, ComponentDetail> = emptyMap(),
    ): CombinedResult {
        val lab = isLabRow(row)
        val (overallTotal, overallPresent) = overviewCounts(row)
        var sumTotal = 0
        var sumPresent = 0
        var pTotal = 0
        var pPresent = 0
        var complete = detailsByComponent.isNotEmpty()
        for (type in arrayOf("L", "T", "P")) {
            val detail = detailsByComponent[type]
            if (componentIds(row.opt("${type}subjectcomponentid")).isNotEmpty() && detail == null) {
                complete = false
            }
            if (detail != null) {
                if (type == "P") {
                    pTotal += detail.total
                    pPresent += detail.attended
                } else {
                    sumTotal += detail.total
                    sumPresent += detail.attended
                }
            }
        }

        val officialRaw = if (lab) row.opt("Ppercentage") else row.opt("LTpercantage") ?: row.opt("LTpercentage")
        val officialPct = parsePct(officialRaw)

        if (complete && (sumTotal > 0 || pTotal > 0)) {
            val includeP = pTotal > 0 && (sumTotal == 0 || matchesPct(sumTotal + pTotal, sumPresent + pPresent, officialRaw) &&
                !matchesPct(sumTotal, sumPresent, officialRaw))
            val total = if (includeP) sumTotal + pTotal else sumTotal
            val present = if (includeP) sumPresent + pPresent else sumPresent
            if (total > 0) {
                val pctVal = (present.toDouble() / total) * 100.0
                return CombinedResult(
                    pct = "${formatOneDecimal(pctVal)}%",
                    pctNum = pctVal,
                    isShort = pctVal < 70.0,
                    colorTier = getColorTier(pctVal),
                    totalClasses = total,
                    totalPresent = present,
                    hasHeldClasses = true,
                    includesPractical = includeP,
                )
            }
        }

        if (overallTotal != null && overallPresent != null && overallTotal > 0 && overallPresent <= overallTotal) {
            val pctVal = (overallPresent.toDouble() / overallTotal) * 100.0
            return CombinedResult(
                pct = "${formatOneDecimal(pctVal)}%",
                pctNum = pctVal,
                isShort = pctVal < 70.0,
                colorTier = getColorTier(pctVal),
                totalClasses = overallTotal,
                totalPresent = overallPresent,
                hasHeldClasses = true,
                includesPractical = false,
            )
        }

        val componentPcts = listOf("Lpercentage", "Tpercentage", "Ppercentage")
            .mapNotNull { parsePct(row.opt(it)) }
        if (officialPct != null || componentPcts.isNotEmpty()) {
            val value = officialPct ?: componentPcts.average()
            val exact = officialPct != null || componentPcts.all { it == componentPcts.first() }
            val zeroEmpty = value == 0.0
            return CombinedResult(
                pct = if (zeroEmpty) "—" else "${if (exact) "" else "~"}${formatOneDecimal(value)}%",
                pctNum = if (zeroEmpty) null else value,
                isShort = !zeroEmpty && value < 70.0,
                colorTier = if (!zeroEmpty && value > 0.0) getColorTier(value) else ColorTier.NONE,
                totalClasses = 0,
                totalPresent = 0,
                hasHeldClasses = false,
                includesPractical = false,
            )
        }

        return CombinedResult("—", null, false, ColorTier.NONE, 0, 0, false, false)
    }

    private fun matchesPct(total: Int, present: Int, rawValue: Any?): Boolean {
        val expected = parsePct(rawValue) ?: return false
        if (total <= 0) return false
        val precision = percentagePrecision(rawValue)
        val formatted = String.format(Locale.US, "%.${precision}f", (present.toDouble() / total) * 100.0)
        return formatted.toDouble() == expected
    }

    fun formatOneDecimal(value: Double): String = String.format(Locale.US, "%.1f", value)
}
