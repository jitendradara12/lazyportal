package com.lazyportal.juet.nativecore

import org.json.JSONArray
import org.json.JSONObject

enum class ColorTier { RED, YELLOW, NORMAL, GREEN, NONE }

enum class MarginType { BUNK, ATTEND, NONE }

data class BunkMargin(
    val type: MarginType,
    val count: Int,
    val text: String,
)

data class ClassRecord(
    val datetime: String,
    val isAttended: Boolean,
    val type: String? = null,
)

data class ComponentDetail(
    val total: Int,
    val attended: Int,
    val absent: Int,
    val pct: String?,
    val classes: List<ClassRecord>,
)

data class Semester(
    val registrationId: String,
    val registrationCode: String,
    val styNumber: String? = null,
)

data class SubjectAttendance(
    val id: String,
    val subjectCode: String,
    val name: String,
    val badge: String,
    val pctText: String,
    val pctNum: Double?,
    val isShort: Boolean,
    val colorTier: ColorTier,
    val totalClasses: Int,
    val totalPresent: Int,
    val hasHeldClasses: Boolean,
    val includesPractical: Boolean,
    val lecturePct: Double? = null,
    val tutorialPct: Double? = null,
    val practicalPct: Double? = null,
    val classes: List<ClassRecord> = emptyList(),
)

data class SimulatedAttendance(
    val attendCount: Int,
    val missCount: Int,
    val wronglyAbsentCount: Int,
    val minAttend: Int,
    val minMiss: Int,
    val totalPresent: Int,
    val totalClasses: Int,
    val pctText: String,
    val pctNum: Double?,
    val colorTier: ColorTier,
    val margin: BunkMargin,
)

data class AttendanceSnapshot(
    val semester: Semester?,
    val subjects: List<SubjectAttendance>,
    val updatedAtMillis: Long,
    val isSample: Boolean = false,
)

/** Parsers matching JUET portal response shapes and field spelling quirks. */
object AttendanceParser {
    fun parseRegistrations(json: JSONObject): Pair<String?, List<Semester>> {
        val response = json.optJSONObject("response")
        val semArray = response?.optJSONArray("semlist")
            ?: throw IllegalArgumentException("Portal returned incomplete attendance registrations.")
        val header = response.optJSONArray("headerlist")?.optJSONObject(0)
        val styNumber = header?.optString("stynumber", "")?.ifBlank { null }
        val semesters = buildList {
            for (i in 0 until semArray.length()) {
                val obj = semArray.optJSONObject(i) ?: continue
                val id = obj.optString("registrationid", "")
                val code = obj.optString("registrationcode", "")
                if (id.isNotEmpty() || code.isNotEmpty()) {
                    add(Semester(registrationId = id, registrationCode = code, styNumber = styNumber))
                }
            }
        }
        return styNumber to semesters
    }

    fun parseOverviewRows(json: JSONObject): List<SubjectAttendance> {
        val rows = json.optJSONObject("response")?.optJSONArray("studentattendancelist")
            ?: throw IllegalArgumentException("Portal returned incomplete attendance records.")
        return buildList {
            for (i in 0 until rows.length()) {
                val row = rows.optJSONObject(i)
                    ?: throw IllegalArgumentException("Portal returned incomplete attendance records.")
                add(parseSubjectRow(row))
            }
        }
    }

    fun parseSubjectRow(row: JSONObject, classesByComponent: Map<String, ComponentDetail> = emptyMap()): SubjectAttendance {
        val rawCode = row.optString("subjectcode", "")
        val (name, badge) = AttendanceMath.subjectName(rawCode)
        val combined = AttendanceMath.combinedAttendance(row, classesByComponent)
        val allClasses = classesByComponent.values.flatMap { it.classes }
        return SubjectAttendance(
            id = AttendanceMath.rowSubId(row),
            subjectCode = rawCode,
            name = name.ifBlank { rawCode },
            badge = badge,
            pctText = combined.pct,
            pctNum = combined.pctNum,
            isShort = combined.isShort,
            colorTier = combined.colorTier,
            totalClasses = combined.totalClasses,
            totalPresent = combined.totalPresent,
            hasHeldClasses = combined.hasHeldClasses,
            includesPractical = combined.includesPractical,
            lecturePct = AttendanceMath.parsePct(row.opt("Lpercentage")),
            tutorialPct = AttendanceMath.parsePct(row.opt("Tpercentage")),
            practicalPct = AttendanceMath.parsePct(row.opt("Ppercentage")),
            classes = allClasses,
        )
    }

    fun parseComponentDetail(raw: Any?, type: String?, withClasses: Boolean = true): ComponentDetail? {
        return AttendanceMath.readComponent(raw, type, withClasses)
    }

    fun snapshotToJson(snapshot: AttendanceSnapshot): JSONObject {
        val root = JSONObject()
        root.put("updatedAtMillis", snapshot.updatedAtMillis)
        root.put("isSample", snapshot.isSample)
        snapshot.semester?.let { sem ->
            root.put(
                "semester",
                JSONObject()
                    .put("registrationId", sem.registrationId)
                    .put("registrationCode", sem.registrationCode)
                    .put("styNumber", sem.styNumber ?: JSONObject.NULL),
            )
        }
        val items = JSONArray()
        for (sub in snapshot.subjects) {
            val classes = JSONArray()
            for (c in sub.classes) {
                classes.put(
                    JSONObject()
                        .put("datetime", c.datetime)
                        .put("isAttended", c.isAttended)
                        .put("type", c.type ?: JSONObject.NULL),
                )
            }
            items.put(
                JSONObject()
                    .put("id", sub.id)
                    .put("subjectCode", sub.subjectCode)
                    .put("name", sub.name)
                    .put("badge", sub.badge)
                    .put("pctText", sub.pctText)
                    .put("pctNum", sub.pctNum ?: JSONObject.NULL)
                    .put("isShort", sub.isShort)
                    .put("colorTier", sub.colorTier.name)
                    .put("totalClasses", sub.totalClasses)
                    .put("totalPresent", sub.totalPresent)
                    .put("hasHeldClasses", sub.hasHeldClasses)
                    .put("includesPractical", sub.includesPractical)
                    .put("lecturePct", sub.lecturePct ?: JSONObject.NULL)
                    .put("tutorialPct", sub.tutorialPct ?: JSONObject.NULL)
                    .put("practicalPct", sub.practicalPct ?: JSONObject.NULL)
                    .put("classes", classes),
            )
        }
        root.put("subjects", items)
        return root
    }

    fun snapshotFromJson(json: JSONObject): AttendanceSnapshot {
        val semObj = json.optJSONObject("semester")
        val semester = semObj?.let {
            Semester(
                registrationId = it.optString("registrationId", ""),
                registrationCode = it.optString("registrationCode", ""),
                styNumber = it.optString("styNumber", "").ifBlank { null },
            )
        }
        val arr = json.optJSONArray("subjects") ?: JSONArray()
        val subjects = buildList {
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val clsArr = obj.optJSONArray("classes") ?: JSONArray()
                val classes = buildList {
                    for (j in 0 until clsArr.length()) {
                        val c = clsArr.optJSONObject(j) ?: continue
                        add(
                            ClassRecord(
                                datetime = c.optString("datetime", "—"),
                                isAttended = c.optBoolean("isAttended", false),
                                type = c.optString("type", "").ifBlank { null },
                            ),
                        )
                    }
                }
                add(
                    SubjectAttendance(
                        id = obj.optString("id", ""),
                        subjectCode = obj.optString("subjectCode", ""),
                        name = obj.optString("name", ""),
                        badge = obj.optString("badge", ""),
                        pctText = obj.optString("pctText", "—"),
                        pctNum = obj.optNullableDouble("pctNum"),
                        isShort = obj.optBoolean("isShort", false),
                        colorTier = runCatching { ColorTier.valueOf(obj.optString("colorTier", "NONE")) }
                            .getOrDefault(ColorTier.NONE),
                        totalClasses = obj.optInt("totalClasses", 0),
                        totalPresent = obj.optInt("totalPresent", 0),
                        hasHeldClasses = obj.optBoolean("hasHeldClasses", false),
                        includesPractical = obj.optBoolean("includesPractical", false),
                        lecturePct = obj.optNullableDouble("lecturePct"),
                        tutorialPct = obj.optNullableDouble("tutorialPct"),
                        practicalPct = obj.optNullableDouble("practicalPct"),
                        classes = classes,
                    ),
                )
            }
        }
        return AttendanceSnapshot(
            semester = semester,
            subjects = subjects,
            updatedAtMillis = json.optLong("updatedAtMillis", 0L),
            isSample = json.optBoolean("isSample", false),
        )
    }

    private fun JSONObject.optNullableDouble(key: String): Double? {
        if (!has(key) || isNull(key)) return null
        val v = optDouble(key, Double.NaN)
        return if (v.isFinite()) v else null
    }
}
