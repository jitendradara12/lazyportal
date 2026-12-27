package com.lazyportal.juet.widget

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class WidgetSummaryTest {
    private fun row() = JSONObject().put("name", "Networks").put("pct", "~75.0%").put("meta", "Estimated attendance")
    private fun payload(entry: JSONObject = row()) = JSONObject().put("version", 1)
        .put("title", "Attendance").put("badge", "Check details").put("rows", JSONArray().put(entry))

    @Test fun preservesDisplayTextAndOrder() {
        val data = payload()
        data.getJSONArray("rows").put(row().put("name", "Other").put("pct", ""))
        val summary = WidgetSummary.parse(data)!!
        assertEquals("Check details", summary.badgeText)
        assertEquals(listOf("Networks", "Other"), summary.rows.map { it.name })
        assertEquals("~75.0%", summary.rows.first().pct)
        assertEquals("", summary.rows.last().pct)
        assertEquals("Sign in", WidgetSummary.signedOut.badgeText)
    }

    @Test fun rejectsUnsupportedPayloads() {
        for (version in listOf(0, 2, 1.1, "1")) assertNull(WidgetSummary.parse(payload().put("version", version)))
        for (sample in listOf(true, false)) assertNull(WidgetSummary.parse(payload().put("isSample", sample)))
        assertNull(WidgetSummary.parse(payload().put("rows", JSONArray(List(3) { row() }))))
        assertNull(WidgetSummary.parse(payload().put("rows", JSONArray().put(1))))
        assertNull(WidgetSummary.parse(payload().put("title", "a".repeat(65))))
        assertNull(WidgetSummary.parse(payload().put("badge", "bad\n")))
        for ((key, value) in listOf("name" to "a".repeat(121), "name" to " ", "pct" to 99,
            "pct" to "a".repeat(17), "meta" to "bad\u0085", "meta" to "a".repeat(81))) {
            assertNull(WidgetSummary.parse(payload(row().put(key, value))))
        }
    }
}
