package com.lazyportal.juet.nativeui

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.lazyportal.juet.nativecore.AttendanceStore

/**
 * Standalone Jetpack Compose attendance prototype (non-exported).
 * Runs directly on cached/sample AttendanceStore data with zero WebView overhead
 * while leaving MainActivity and Capacitor untouched.
 */
class NativeAttendanceActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val context = LocalContext.current
            var snapshot by remember {
                mutableStateOf(AttendanceStore.loadSnapshot(context) ?: AttendanceStore.sampleSnapshot())
            }
            var target by remember { mutableIntStateOf(AttendanceStore.loadTarget(context)) }
            var discreet by remember { mutableStateOf(AttendanceStore.loadDiscreet(context)) }
            var dynamicColor by remember { mutableStateOf(true) }
            var refreshing by remember { mutableStateOf(false) }

            LazyportalTheme(dynamicColor = dynamicColor) {
                AttendanceScreen(
                    snapshot = snapshot,
                    target = target,
                    discreet = discreet,
                    dynamicColor = dynamicColor,
                    refreshing = refreshing,
                    onTargetChange = { next ->
                        target = next
                        AttendanceStore.saveTarget(context, next)
                    },
                    onToggleDiscreet = {
                        discreet = !discreet
                        AttendanceStore.saveDiscreet(context, discreet)
                    },
                    onToggleDynamicColor = { dynamicColor = !dynamicColor },
                    onRefresh = {
                        refreshing = true
                        snapshot = AttendanceStore.loadSnapshot(context) ?: AttendanceStore.sampleSnapshot()
                        refreshing = false
                    },
                )
            }
        }
    }
}
