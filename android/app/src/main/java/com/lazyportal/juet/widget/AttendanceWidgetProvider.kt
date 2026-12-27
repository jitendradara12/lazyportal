package com.lazyportal.juet.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import com.lazyportal.juet.MainActivity
import com.lazyportal.juet.R

class AttendanceWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        val model = WidgetStore.read(context)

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
            views.setTextViewText(R.id.widget_title, model.title)
            views.setTextViewText(R.id.widget_badge, model.badgeText)
            views.setViewVisibility(R.id.widget_row1, if (model.rows.isEmpty()) View.GONE else View.VISIBLE)
            views.setViewVisibility(R.id.widget_row2, if (model.rows.size < 2) View.GONE else View.VISIBLE)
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
