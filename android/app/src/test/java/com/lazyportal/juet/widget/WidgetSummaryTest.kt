package com.lazyportal.juet.widget

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class WidgetSummaryTest {
    private fun subject() = JSONObject().put("name", "Networks").put("pct", 76.2)
        .put("present", 32).put("total", 42)

    private fun payload(target: Int = 80, row: JSONObject = subject()) = JSONObject()
        .put("target", target).put("discreet", false).put("subjects", JSONArray().put(row))

    @Test fun targetControlsBadgeAndExactMargin() {
        val low = WidgetSummary.parse(payload(71))!!
        assertEquals("All safe", low.badgeText)
        assertEquals("Can bunk 3 classes", low.rows.single().meta)
        val high = WidgetSummary.parse(payload())!!
        assertEquals("1 short", high.badgeText)
        assertEquals("Need 8 classes", high.rows.single().meta)
        assertEquals("76.2%", high.rows.single().pct)
        for (target in 1..99) assertNotNull(WidgetSummary.parse(payload(target)))
    }

    @Test fun unknownTotalsDoNotInventMargins() {
        val row = subject().put("present", 0).put("total", 0)
        val summary = WidgetSummary.parse(payload(80, row))!!
        assertEquals("1 short", summary.badgeText)
        assertEquals("", summary.rows.single().meta)
    }

    @Test fun rejectsMalformedAndSampleRecords() {
        for (target in listOf(0, 100, 75.5, "70")) assertNull(WidgetSummary.parse(payload().put("target", target)))
        assertNull(WidgetSummary.parse(payload().put("discreet", "false")))
        assertNull(WidgetSummary.parse(payload().put("isSample", true)))
        assertNull(WidgetSummary.parse(payload().put("subjects", JSONArray(List(41) { subject() }))))
        for ((key, value) in listOf("name" to "a".repeat(121), "name" to " ", "total" to -1,
            "present" to 43, "pct" to "NaN", "pct" to 101, "present" to 2.5)) {
            assertNull(WidgetSummary.parse(payload(row = subject().put(key, value))))
        }
    }

    @Test fun discreetSummaryOmitsAllStudentData() {
        val hidden = WidgetSummary.parse(payload().put("discreet", true))!!
        assertEquals("Discreet", hidden.badgeText)
        assertFalse(hidden.toString().contains("Networks"))
        assertFalse(hidden.toString().contains("%"))
    }
}
