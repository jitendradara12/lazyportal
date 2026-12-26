package com.lazyportal.juet.nativeui

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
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
        ui.onNodeWithContentDescription("Discreet mode").assertIsOff().performClick()
        ui.activityRule.scenario.recreate()
        ui.onNodeWithText("Target 80%").assertIsDisplayed()
        ui.onNodeWithContentDescription("Discreet mode").assertIsOn()
    }

    @Test fun shortageFilterHidesAndRestoresSubjects() {
        ui.onNodeWithText("Computer Networks").assertIsDisplayed()
        ui.onNodeWithText("Short 2").performClick()
        ui.onNodeWithText("Operating Systems").assertIsDisplayed()
        ui.onNodeWithText("Computer Networks").assertDoesNotExist()
        ui.onNodeWithText("All 5").performClick()
        ui.onNodeWithText("Computer Networks").assertIsDisplayed()
    }

    @Test fun changingTargetRecomputesTheActiveShortageFilter() {
        ui.onNodeWithText("Short 2").performClick()
        ui.onNodeWithText("Computer Networks").assertDoesNotExist()
        ui.onNodeWithText("Target 70%").performClick()
        ui.onNodeWithText("70%").assertIsSelected()
        ui.onNodeWithText("90%").assertIsDisplayed()
        ui.onNodeWithText("Short 2").assertIsDisplayed().assertIsSelected()
        ui.onNodeWithText("80%").performClick()
        ui.onNodeWithText("Short 3").assertIsSelected()
        ui.onNodeWithText("Computer Networks").assertIsDisplayed()
    }

    @Test fun attendingNextClassCanBeUndone() {
        ui.onNodeWithText("Operating Systems").performClick()
        ui.onNodeWithText("What-if calculator").assertIsDisplayed()
        ui.onNodeWithContentDescription("Decrease Marked absent by mistake").assertIsNotEnabled()
        ui.onNodeWithContentDescription("Increase Attend next").performClick()
        val forecast = ui.onNodeWithText("26/39 classes", substring = true)
        forecast.assertIsDisplayed()
        ui.onNodeWithText("Reset").performClick()
        forecast.assertDoesNotExist()
        ui.onNodeWithText("65.8%").assertIsDisplayed()
    }
}
