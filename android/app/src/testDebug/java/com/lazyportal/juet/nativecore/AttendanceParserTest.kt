package com.lazyportal.juet.nativecore

import com.lazyportal.juet.widget.WidgetSummary
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AttendanceParserTest {
    @Test
    fun parsesRegistrationsAndOverviewWithPortalTypoSpelling() {
        val regs = JSONObject(
            """
            {
              "response": {
                "headerlist": [{ "stynumber": "5" }],
                "semlist": [
                  { "registrationid": "sem2", "registrationcode": "2027EVESEM" },
                  { "registrationid": "sem1", "registrationcode": "2026ODDSEM" }
                ]
              }
            }
            """.trimIndent(),
        )
        val (sty, sems) = AttendanceParser.parseRegistrations(regs)
        assertEquals("5", sty)
        assertEquals(listOf("sem2", "sem1"), sems.map { it.registrationId })

        val overview = JSONObject(
            """
            {
              "response": {
                "studentattendancelist": [
                  {
                    "subjectid": "sub1",
                    "subjectcode": "OPERATING SYSTEMS(CS301)",
                    "Lsubjectcomponentid": "l1",
                    "LTpercantage": 66.7,
                    "Lpercentage": 66.7
                  },
                  {
                    "subjectid": "sub2",
                    "subjectcode": "PROJECT(CS399)",
                    "Psubjectcomponentid": "p1",
                    "Ppercentage": 0
                  }
                ]
              }
            }
            """.trimIndent(),
        )
        val subjects = AttendanceParser.parseOverviewRows(overview)
        assertEquals(2, subjects.size)
        assertEquals("Operating Systems", subjects[0].name)
        assertEquals("CS301", subjects[0].badge)
        assertEquals("66.7%", subjects[0].pctText)
        assertTrue(subjects[0].isShort)
        assertEquals(ColorTier.RED, subjects[0].colorTier)

        // Zero percentage without held classes renders "—" and is not marked short.
        assertEquals("—", subjects[1].pctText)
        assertNull(subjects[1].pctNum)
        assertFalse(subjects[1].isShort)
    }

    @Test
    fun ignoresCurrentAndPreviousStatusMetadataWhenParsingLogs() {
        val bad = JSONObject().put(
            "student_attdsummarylist",
            JSONArray().put(JSONObject().put("attendancestatus", "Current").put("datetime", "24/12/2026")),
        )
        assertNull(AttendanceParser.parseComponentDetail(bad, "L"))

        val good = JSONObject().put(
            "student_attdsummarylist",
            JSONArray()
                .put(JSONObject().put("present", "Y").put("attendancestatus", "Current").put("datetime", "24/12/2026 (09:00:AM)"))
                .put(JSONObject().put("present", "N").put("attendancestatus", "Previous").put("datetime", "22/12/2026 (09:00:AM)")),
        )
        val detail = AttendanceParser.parseComponentDetail(good, "L")!!
        assertEquals(2, detail.total)
        assertEquals(1, detail.attended)
        assertEquals(1, detail.absent)
        assertEquals("50.0", detail.pct)
        assertEquals("24/12/2026 09:00 AM", detail.classes[0].datetime)
    }

    @Test
    fun roundTripsSnapshotJsonAndBuildsWidgetSummary() {
        val original = AttendanceStore.sampleSnapshot(nowMillis = 1_766_760_000_000L)
        val restored = AttendanceParser.snapshotFromJson(AttendanceParser.snapshotToJson(original))
        assertEquals(original, restored)

        val emptySummary = WidgetSummary.build(null, target = 70)
        assertEquals("Sign in", emptySummary.badgeText)
        assertEquals("Open JUET Portal", emptySummary.rows[0].name)
        assertEquals("", emptySummary.rows[0].pct)

        val sampleSummary = WidgetSummary.build(original, target = 70)
        assertEquals("Sign in", sampleSummary.badgeText)
        assertEquals(1, sampleSummary.rows.size)

        val live = original.copy(isSample = false)
        val summary = WidgetSummary.build(live, target = 70)
        assertEquals("2 short", summary.badgeText)
        assertEquals("Operating Systems", summary.rows[0].name)
        assertEquals("Need 6 classes", summary.rows[0].meta)
        assertEquals("65.8%", summary.rows[0].pct)
        assertEquals("Compiler Design", summary.rows[1].name)
    }
}
