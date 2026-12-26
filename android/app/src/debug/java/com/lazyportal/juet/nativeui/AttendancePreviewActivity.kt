package com.lazyportal.juet.nativeui

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import com.lazyportal.juet.nativecore.AttendanceStore
import kotlinx.coroutines.delay

/** Keep the exported debug entry independent of account data, intents and widget preferences. */
class AttendancePreviewActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val sample = remember { AttendanceStore.sampleSnapshot() }
            var target by rememberSaveable { mutableIntStateOf(70) }
            var discreet by rememberSaveable { mutableStateOf(false) }
            var dynamicColor by rememberSaveable { mutableStateOf(false) }
            var refreshing by remember { mutableStateOf(false) }

            LaunchedEffect(refreshing) {
                if (refreshing) {
                    // Exercise the refresh indicator without contacting the portal.
                    delay(500)
                    refreshing = false
                }
            }
            LazyportalTheme(dynamicColor = dynamicColor) {
                AttendanceScreen(
                    snapshot = sample,
                    target = target,
                    discreet = discreet,
                    dynamicColor = dynamicColor,
                    refreshing = refreshing,
                    onTargetChange = { target = it },
                    onToggleDiscreet = { discreet = !discreet },
                    onToggleDynamicColor = { dynamicColor = !dynamicColor },
                    onRefresh = { refreshing = true },
                )
            }
        }
    }
}
