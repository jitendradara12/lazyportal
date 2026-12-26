package com.lazyportal.juet.widget

import java.util.Locale
import org.json.JSONObject

data class WidgetRow(val name: String, val meta: String, val pct: String)

data class WidgetSummary(val title: String, val badgeText: String, val rows: List<WidgetRow>) {
    companion object {
        private fun message(badge: String, hint: String) =
            WidgetSummary("Attendance", badge, listOf(WidgetRow("Open JUET Portal", hint, "")))

        val signedOut = message("Sign in", "Sign in to sync attendance")

        internal fun parse(payload: JSONObject): WidgetSummary? {
            if (payload.has("isSample") && payload.opt("isSample") != false) return null
            val target = payload.integer("target", 1..99) ?: return null
            val discreet = payload.opt("discreet") as? Boolean ?: return null
            val subjects = payload.optJSONArray("subjects") ?: return null
            if (subjects.length() > 40) return null
            val entries = (0 until subjects.length()).map { i ->
                val subject = subjects.optJSONObject(i) ?: return null
                val name = subject.opt("name") as? String ?: return null
                if (name.length !in 1..120 || name.isBlank() || name.any(Char::isISOControl)) return null
                val total = subject.integer("total", 0..1_000_000) ?: return null
                val present = subject.integer("present", 0..total) ?: return null
                val pct = (subject.opt("pct") as? Number)?.toDouble() ?: return null
                if (pct !in 0.0..100.0) return null
                Entry(name.trim(), present, total, pct)
            }
            if (discreet) return message("Discreet", "View attendance in the app")
            if (entries.isEmpty()) return message("No data", "Open the app to refresh")
            val short = entries.count { it.below(target) }
            val badge = if (short == 0) "All safe" else "$short short"
            val rows = entries.sortedBy { it.pct }.take(2).map { it.row(target) }
            return WidgetSummary("Attendance · $target%", badge, rows)
        }

        private fun JSONObject.integer(key: String, range: IntRange): Int? {
            val value = (opt(key) as? Number)?.toDouble() ?: return null
            return value.toInt().takeIf { it in range && it.toDouble() == value }
        }
    }
}

private data class Entry(val name: String, val present: Int, val total: Int, val pct: Double) {
    // Exact counts take precedence over rounded percentages at the target boundary.
    fun below(target: Int) = if (total == 0) pct < target else present * 100 < target * total

    fun row(target: Int): WidgetRow {
        val surplus = present * 100 - target * total
        val margin = when {
            total == 0 -> ""
            surplus < 0 -> {
                val needed = (-surplus + (100 - target) - 1) / (100 - target)
                "Need " + classes(needed)
            }
            surplus < target -> "Cannot bunk more"
            else -> "Can bunk " + classes(surplus / target)
        }
        return WidgetRow(name, margin, String.format(Locale.US, "%.1f%%", pct))
    }

    private fun classes(count: Int) = if (count == 1) "1 class" else "$count classes"
}
