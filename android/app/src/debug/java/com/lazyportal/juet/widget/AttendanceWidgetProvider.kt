package com.lazyportal.juet.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import com.lazyportal.juet.MainActivity
import com.lazyportal.juet.R
import com.lazyportal.juet.nativecore.AttendanceMath
import com.lazyportal.juet.nativecore.AttendanceStore
import com.lazyportal.juet.nativecore.SubjectAttendance

/**
 * Zero-dependency Android home-screen widget displaying short-attendance count and
 * the lowest subjects with bunk/attend margins straight from AttendanceStore.
 */
class AttendanceWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        val snapshot = AttendanceStore.loadSnapshot(context)
        val target = AttendanceStore.loadTarget(context)
        val model = WidgetSummary.build(snapshot, target)

        val launchIntent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val pendingIntent = PendingIntent.getActivity(
            context,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        for (id in appWidgetIds) {
            val views = RemoteViews(context.packageName, R.layout.widget_attendance)
            views.setOnClickPendingIntent(R.id.widget_root, pendingIntent)
            views.setTextViewText(R.id.widget_title, "Attendance · $target%")
            views.setTextViewText(R.id.widget_badge, model.badgeText)
            views.setTextViewText(R.id.widget_row1_name, model.rows.getOrNull(0)?.name.orEmpty())
            views.setTextViewText(R.id.widget_row1_meta, model.rows.getOrNull(0)?.meta.orEmpty())
            views.setTextViewText(R.id.widget_row1_pct, model.rows.getOrNull(0)?.pct.orEmpty())
            views.setTextViewText(R.id.widget_row2_name, model.rows.getOrNull(1)?.name.orEmpty())
            views.setTextViewText(R.id.widget_row2_meta, model.rows.getOrNull(1)?.meta.orEmpty())
            views.setTextViewText(R.id.widget_row2_pct, model.rows.getOrNull(1)?.pct.orEmpty())
            appWidgetManager.updateAppWidget(id, views)
        }
    }

    companion object {
        fun refreshAll(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, AttendanceWidgetProvider::class.java))
            if (ids.isEmpty()) return
            AttendanceWidgetProvider().onUpdate(context, manager, ids)
        }
    }
}

internal data class WidgetRow(val name: String, val meta: String, val pct: String)
internal data class WidgetSummary(val badgeText: String, val rows: List<WidgetRow>) {
    companion object {
        fun build(snapshot: com.lazyportal.juet.nativecore.AttendanceSnapshot?, target: Int): WidgetSummary {
            // Never surface fixture/sample data as real student records in a home-screen widget.
            if (snapshot == null || snapshot.isSample) {
                return WidgetSummary(
                    badgeText = "Sign in",
                    rows = listOf(
                        WidgetRow(
                            name = "Open JUET Portal",
                            meta = "Sign in to sync attendance",
                            pct = "",
                        ),
                    ),
                )
            }
            return build(snapshot.subjects, target)
        }

        fun build(subjects: List<SubjectAttendance>, target: Int): WidgetSummary {
            if (subjects.isEmpty()) {
                return WidgetSummary(
                    badgeText = "No data",
                    rows = listOf(
                        WidgetRow(
                            name = "No attendance rows",
                            meta = "Open the app to refresh",
                            pct = "",
                        ),
                    ),
                )
            }
            val shortCount = subjects.count { it.isShort }
            val badge = if (shortCount > 0) "$shortCount short" else "All safe"
            val top = subjects
                .sortedBy { it.pctNum ?: 101.0 }
                .take(2)
                .map { subject ->
                    val margin = AttendanceMath.computeBunkMargin(
                        subject.totalPresent,
                        subject.totalClasses,
                        target / 100.0,
                    )
                    WidgetRow(
                        name = subject.name,
                        meta = margin.text.ifBlank { "${subject.totalPresent}/${subject.totalClasses} classes" },
                        pct = subject.pctText,
                    )
                }
            return WidgetSummary(badgeText = badge, rows = top)
        }
    }
}
