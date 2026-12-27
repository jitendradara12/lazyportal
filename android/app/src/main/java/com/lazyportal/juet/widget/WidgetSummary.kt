package com.lazyportal.juet.widget

import org.json.JSONObject

data class WidgetRow(val name: String, val meta: String, val pct: String)

data class WidgetSummary(val title: String, val badgeText: String, val rows: List<WidgetRow>) {
    companion object {
        val signedOut = WidgetSummary("Attendance", "Sign in",
            listOf(WidgetRow("Open JUET Portal", "Sign in to sync attendance", "")))

        internal fun parse(payload: JSONObject): WidgetSummary? {
            if (payload.has("isSample") || (payload.opt("version") as? Number)?.toDouble() != 1.0) return null
            val title = payload.text("title", 64) ?: return null
            val badge = payload.text("badge", 32) ?: return null
            val rows = payload.optJSONArray("rows") ?: return null
            if (rows.length() > 2) return null
            return WidgetSummary(title, badge, (0 until rows.length()).map { index ->
                val row = rows.optJSONObject(index) ?: return null
                WidgetRow(
                    row.text("name", 120) ?: return null,
                    row.text("meta", 80) ?: return null,
                    row.text("pct", 16, allowEmpty = true) ?: return null,
                )
            })
        }

        private fun JSONObject.text(key: String, limit: Int, allowEmpty: Boolean = false): String? =
            (opt(key) as? String)?.takeIf {
                it.length <= limit && (it.isNotBlank() || (allowEmpty && it.isEmpty())) && it.none(Char::isISOControl)
            }
    }
}
