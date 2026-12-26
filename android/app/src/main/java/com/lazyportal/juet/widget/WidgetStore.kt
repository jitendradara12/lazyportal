package com.lazyportal.juet.widget

import android.content.Context
import org.json.JSONObject

/** Store only what the launcher displays. Never persist the raw bridge payload. */
object WidgetStore {
    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences("lazyportal_widget", Context.MODE_PRIVATE)

    @JvmStatic
    fun sync(context: Context, payload: JSONObject): Boolean {
        val summary = WidgetSummary.parse(payload) ?: return false
        val editor = prefs(context).edit().clear()
            .putString("title", summary.title)
            .putString("badge", summary.badgeText)
        summary.rows.forEachIndexed { i, row ->
            editor.putString("name$i", row.name)
                .putString("meta$i", row.meta)
                .putString("pct$i", row.pct)
        }
        editor.apply()
        AttendanceWidgetProvider.refreshAll(context)
        return true
    }

    @JvmStatic
    fun clear(context: Context) {
        prefs(context).edit().clear().apply()
        AttendanceWidgetProvider.refreshAll(context)
    }

    @JvmStatic
    fun read(context: Context): WidgetSummary {
        val values = prefs(context).all
        val title = values["title"] as? String ?: return WidgetSummary.signedOut
        val badge = values["badge"] as? String ?: return WidgetSummary.signedOut
        val rows = (0..1).mapNotNull { i ->
            val name = values["name$i"] as? String ?: return@mapNotNull null
            WidgetRow(name, values["meta$i"] as? String ?: "", values["pct$i"] as? String ?: "")
        }
        return WidgetSummary(title, badge, rows)
    }
}
