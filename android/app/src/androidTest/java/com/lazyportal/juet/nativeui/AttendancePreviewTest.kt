package com.lazyportal.juet.nativeui

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import org.junit.Rule
import org.junit.Test

class AttendancePreviewTest {
    @get:Rule val ui = createAndroidComposeRule<AttendancePreviewActivity>()

    @Test fun targetAndDiscreetModeSurviveRecreation() {
        ui.onNodeWithText("Preview data", substring = true).assertIsDisplayed()
        ui.onNodeWithText("Target 70%").performClick()
        ui.onNodeWithText("80%").performClick()
        ui.onNodeWithContentDescription("Enable discreet mode").performClick()
        ui.activityRule.scenario.recreate()
        ui.onNodeWithText("Target 80%").assertIsDisplayed()
        ui.onNodeWithContentDescription("Show attendance colors").assertIsDisplayed()
    }

    @Test fun shortageFilterHidesAndRestoresSubjects() {
        ui.onNodeWithText("Computer Networks").assertIsDisplayed()
        ui.onNodeWithText("Short 2").performClick()
        ui.onNodeWithText("Operating Systems").assertIsDisplayed()
        ui.onNodeWithText("Computer Networks").assertDoesNotExist()
        ui.onNodeWithText("All 5").performClick()
        ui.onNodeWithText("Computer Networks").assertIsDisplayed()
    }

    @Test fun attendingNextClassCanBeUndone() {
        ui.onNodeWithText("Operating Systems").performClick()
        ui.onNodeWithText("What-if calculator").assertIsDisplayed()
        ui.onAllNodesWithText("+").onFirst().performClick()
        val forecast = ui.onNodeWithText("26/39 classes", substring = true)
        forecast.assertIsDisplayed()
        ui.onNodeWithText("Reset").performClick()
        forecast.assertDoesNotExist()
        ui.onNodeWithText("65.8%").assertIsDisplayed()
    }
}
