package com.lazyportal.juet.nativecore

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AttendanceMathTest {
    @Test
    fun formatsSubjectNamesAndPrepositions() {
        assertEquals("Computer Networks" to "CS101", AttendanceMath.subjectName("COMPUTER NETWORKS(CS101)"))
        assertEquals(
            "Introduction to Operating Systems" to "18B11CI311",
            AttendanceMath.subjectName("INTRODUCTION TO OPERATING SYSTEMS(18B11CI311)"),
        )
        assertEquals("Data Structures and Algorithms", AttendanceMath.titleCase("DATA STRUCTURES AND ALGORITHMS"))
        assertEquals("—", AttendanceMath.cleanDateTime("  "))
        assertEquals("24/12/2026 09:00 AM", AttendanceMath.cleanDateTime("24/12/2026 (09:00:AM)"))
    }

    @Test
    fun computesExactBunkAndAttendMarginsWithoutFloatingPointDrift() {
        assertEquals(BunkMargin(MarginType.NONE, 0, ""), AttendanceMath.computeBunkMargin(0, 0, 0.70))
        // Exactly 70%
        assertEquals(BunkMargin(MarginType.BUNK, 0, "Cannot bunk more"), AttendanceMath.computeBunkMargin(7, 10, 0.70))
        // 69.9% is strictly debarred under 70%
        assertEquals(BunkMargin(MarginType.ATTEND, 4, "Need 4 classes"), AttendanceMath.computeBunkMargin(699, 1000, 0.70))
        // Exact 80% boundary avoids IEEE 754 1 - 0.8 drift
        assertEquals(BunkMargin(MarginType.BUNK, 0, "Cannot bunk more"), AttendanceMath.computeBunkMargin(8, 10, 0.80))
        assertEquals(BunkMargin(MarginType.BUNK, 1, "Can bunk 1 class"), AttendanceMath.computeBunkMargin(16, 19, 0.80))
        assertEquals(BunkMargin(MarginType.ATTEND, 1, "Need 1 class"), AttendanceMath.computeBunkMargin(15, 19, 0.80))
        assertEquals("Attend 1 more", AttendanceMath.formatSheetMargin(BunkMargin(MarginType.ATTEND, 1, "Need 1 class")))
        assertEquals("Can bunk 2", AttendanceMath.formatSheetMargin(BunkMargin(MarginType.BUNK, 2, "Can bunk 2 classes")))
    }

    @Test
    fun simulatesWhatIfCorrectionsAndClamping() {
        val sim = AttendanceMath.simulateAttendance(
            totalPresent = 25,
            totalClasses = 38,
            attendDelta = 4,
            missDelta = 0,
            target = 0.70,
            wronglyAbsentDelta = 2,
        )
        assertEquals(31, sim.totalPresent)
        assertEquals(42, sim.totalClasses)
        assertEquals("73.8%", sim.pctText)
        assertEquals(ColorTier.YELLOW, sim.colorTier)
        assertEquals(2, sim.margin.count)
        assertEquals(MarginType.BUNK, sim.margin.type)

        val clamped = AttendanceMath.simulateAttendance(
            totalPresent = 2,
            totalClasses = 5,
            attendDelta = -99,
            missDelta = -99,
            wronglyAbsentDelta = 99,
        )
        assertEquals(-2, clamped.attendCount)
        assertEquals(-3, clamped.missCount)
        assertEquals(3, clamped.wronglyAbsentCount)
        assertEquals(3, clamped.totalPresent)
        assertEquals(0, clamped.totalClasses)
        assertEquals("—", clamped.pctText)
        assertFalse(clamped.pctNum != null)
        assertTrue(clamped.colorTier == ColorTier.NONE)
    }
}
