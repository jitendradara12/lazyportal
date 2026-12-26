package com.lazyportal.juet.nativeui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lazyportal.juet.nativecore.AttendanceMath
import com.lazyportal.juet.nativecore.AttendanceSnapshot
import com.lazyportal.juet.nativecore.AttendanceStore
import com.lazyportal.juet.nativecore.ClassRecord
import com.lazyportal.juet.nativecore.ColorTier
import com.lazyportal.juet.nativecore.MarginType
import com.lazyportal.juet.nativecore.SubjectAttendance
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val ExpressiveSpring = spring<Dp>(dampingRatio = 0.62f, stiffness = 520f)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AttendanceScreen(
    snapshot: AttendanceSnapshot,
    target: Int,
    discreet: Boolean,
    dynamicColor: Boolean,
    refreshing: Boolean,
    onTargetChange: (Int) -> Unit,
    onToggleDiscreet: () -> Unit,
    onToggleDynamicColor: () -> Unit,
    onRefresh: () -> Unit,
) {
    val haptics = LocalHapticFeedback.current
    var showShortOnly by remember { mutableStateOf(false) }
    var targetExpanded by remember { mutableStateOf(false) }
    var selectedSubject by remember { mutableStateOf<SubjectAttendance?>(null) }

    val shortSubjects = remember(snapshot.subjects, target) {
        snapshot.subjects.filter { subject -> subject.pctNum?.let { it < target } == true }
    }
    val visibleSubjects = if (showShortOnly) shortSubjects else snapshot.subjects

    val subtitle = remember(snapshot, refreshing) {
        when {
            refreshing -> "Refreshing…"
            snapshot.isSample -> "Preview data · ${snapshot.semester?.registrationCode ?: "Offline"}"
            snapshot.updatedAtMillis > 0L -> "Synced ${formatSyncDate(snapshot.updatedAtMillis)}"
            else -> snapshot.semester?.registrationCode.orEmpty()
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.surface,
        topBar = {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .windowInsetsPadding(WindowInsets.statusBars)
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Attendance",
                        fontSize = 28.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = (-0.7).sp,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    Text(
                        text = subtitle,
                        fontSize = 12.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    HeaderIconPill(
                        label = "Material You colors",
                        active = dynamicColor,
                        onClick = {
                            haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            onToggleDynamicColor()
                        },
                    ) { tint -> PaletteGlyph(tint) }
                    HeaderIconPill(
                        label = "Discreet mode",
                        active = discreet,
                        onClick = {
                            haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            onToggleDiscreet()
                        },
                    ) { tint -> EyeGlyph(tint, discreet) }
                }
            }
        },
    ) { innerPadding ->
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = {
                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                onRefresh()
            },
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
        ) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                item(key = "toolbar") {
                    FlowRow(
                        modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        TargetSelectorPill(
                            target = target,
                            expanded = targetExpanded,
                            onToggle = {
                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                targetExpanded = !targetExpanded
                            },
                            onSelect = { chosen ->
                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                onTargetChange(chosen)
                                targetExpanded = false
                            },
                        )
                        if (shortSubjects.isNotEmpty() || showShortOnly) {
                            FilterSegmentToggle(
                                allCount = snapshot.subjects.size,
                                shortCount = shortSubjects.size,
                                shortOnly = showShortOnly,
                                onChange = {
                                    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    showShortOnly = it
                                },
                            )
                        }
                    }
                }

                itemsIndexed(visibleSubjects, key = { _, item -> item.id.ifBlank { item.subjectCode } }) { index, subject ->
                    SubjectCardRow(
                        subject = subject,
                        target = target,
                        discreet = discreet,
                        isFirst = index == 0,
                        isLast = index == visibleSubjects.lastIndex,
                        onClick = {
                            haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            selectedSubject = subject
                        },
                    )
                }

                if (visibleSubjects.isEmpty()) {
                    item(key = "empty") {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 48.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = if (showShortOnly) "No short subjects." else "No attendance rows yet.",
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                fontSize = 14.sp,
                            )
                        }
                    }
                }
            }
        }
    }

    selectedSubject?.let { subject ->
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { selectedSubject = null },
            sheetState = sheetState,
            containerColor = MaterialTheme.colorScheme.surface,
            shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
        ) {
            SubjectDetailSheetContent(
                subject = subject,
                initialTarget = target,
                discreet = discreet,
                onTargetChange = onTargetChange,
                onClose = { selectedSubject = null },
            )
        }
    }
}

@Composable
private fun SubjectCardRow(
    subject: SubjectAttendance,
    target: Int,
    discreet: Boolean,
    isFirst: Boolean,
    isLast: Boolean,
    onClick: () -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val topRadius by animateDpAsState(
        targetValue = when {
            pressed -> 14.dp
            isFirst -> 20.dp
            else -> 6.dp
        },
        animationSpec = ExpressiveSpring,
        label = "rowTopRadius",
    )
    val bottomRadius by animateDpAsState(
        targetValue = when {
            pressed -> 14.dp
            isLast -> 20.dp
            else -> 6.dp
        },
        animationSpec = ExpressiveSpring,
        label = "rowBottomRadius",
    )
    val containerColor by animateColorAsState(
        targetValue = if (pressed) MaterialTheme.colorScheme.surfaceContainerHigh
        else MaterialTheme.colorScheme.surfaceContainerLow,
        label = "rowContainer",
    )
    val margin = remember(subject.totalPresent, subject.totalClasses, target) {
        AttendanceMath.computeBunkMargin(subject.totalPresent, subject.totalClasses, target / 100.0)
    }
    val pctColor = tierColor(subject.colorTier, discreet)
    val semantics = LocalSemanticColors.current

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(topStart = topRadius, topEnd = topRadius, bottomStart = bottomRadius, bottomEnd = bottomRadius))
            .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = "${subject.name}, ${subject.pctText} attendance"
            },
        color = containerColor,
        shape = RoundedCornerShape(topStart = topRadius, topEnd = topRadius, bottomStart = bottomRadius, bottomEnd = bottomRadius),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 18.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                    text = subject.name,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = (-0.16).sp,
                    lineHeight = 20.sp,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                if (subject.totalClasses > 0) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            text = "${subject.totalPresent}/${subject.totalClasses} classes",
                            fontSize = 13.sp,
                            style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        if (margin.type != MarginType.NONE) {
                            Text(text = "·", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f))
                            Text(
                                text = margin.text,
                                fontSize = 13.sp,
                                fontWeight = if (margin.type == MarginType.ATTEND) FontWeight.SemiBold else FontWeight.Normal,
                                color = if (margin.type == MarginType.ATTEND && !discreet) semantics.error
                                else MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                } else {
                    Text(
                        text = subject.badge.ifBlank { "Tap for history" },
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            Row(verticalAlignment = Alignment.Bottom) {
                if (subject.pctNum != null) {
                    val value = subject.pctText.removeSuffix("%")
                    Text(
                        text = value,
                        fontSize = 24.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = (-0.7).sp,
                        color = pctColor,
                        style = MaterialTheme.typography.headlineSmall.copy(fontFeatureSettings = "tnum"),
                    )
                    Text(
                        text = "%",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = pctColor.copy(alpha = 0.7f),
                        modifier = Modifier.padding(start = 1.dp, bottom = 2.dp),
                    )
                } else {
                    Text(
                        text = "--",
                        fontSize = 22.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f),
                    )
                }
            }
        }
    }
}

@Composable
private fun TargetSelectorPill(
    target: Int,
    expanded: Boolean,
    onToggle: () -> Unit,
    onSelect: (Int) -> Unit,
) {
    if (!expanded) {
        Surface(
            color = MaterialTheme.colorScheme.surfaceContainer,
            shape = CircleShape,
            modifier = Modifier
                .height(40.dp)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = onToggle),
        ) {
            Box(modifier = Modifier.padding(horizontal = 16.dp), contentAlignment = Alignment.Center) {
                Text(
                    text = "Target $target%",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum"),
                )
            }
        }
        return
    }
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
        shape = RoundedCornerShape(24.dp),
        tonalElevation = 2.dp,
    ) {
        Row(
            modifier = Modifier.padding(4.dp).horizontalScroll(rememberScrollState()).selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            AttendanceStore.TARGETS.forEach { option ->
                val active = option == target
                Surface(
                    color = if (active) MaterialTheme.colorScheme.primary else Color.Transparent,
                    shape = CircleShape,
                    modifier = Modifier
                        .height(36.dp)
                        .clip(CircleShape)
                        .selectable(selected = active, role = Role.RadioButton) { onSelect(option) },
                ) {
                    Box(modifier = Modifier.padding(horizontal = 11.dp), contentAlignment = Alignment.Center) {
                        Text(
                            text = "$option%",
                            fontSize = 12.sp,
                            fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                            color = if (active) MaterialTheme.colorScheme.onPrimary
                            else MaterialTheme.colorScheme.onSurfaceVariant,
                            style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun FilterSegmentToggle(
    allCount: Int,
    shortCount: Int,
    shortOnly: Boolean,
    onChange: (Boolean) -> Unit,
) {
    Row(modifier = Modifier.selectableGroup(), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        SegmentPill(
            text = "All $allCount",
            active = !shortOnly,
            isFirst = true,
            onClick = { onChange(false) },
        )
        SegmentPill(
            text = "Short $shortCount",
            active = shortOnly,
            isFirst = false,
            onClick = { onChange(true) },
        )
    }
}

@Composable
private fun SegmentPill(text: String, active: Boolean, isFirst: Boolean, onClick: () -> Unit) {
    val shape = if (active) {
        RoundedCornerShape(24.dp)
    } else if (isFirst) {
        RoundedCornerShape(topStart = 24.dp, bottomStart = 24.dp, topEnd = 6.dp, bottomEnd = 6.dp)
    } else {
        RoundedCornerShape(topStart = 6.dp, bottomStart = 6.dp, topEnd = 24.dp, bottomEnd = 24.dp)
    }
    Surface(
        color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainer,
        shape = shape,
        modifier = Modifier
            .height(40.dp)
            .clip(shape)
            .selectable(selected = active, role = Role.Tab, onClick = onClick),
    ) {
        Box(modifier = Modifier.padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
            Text(
                text = text,
                fontSize = 13.sp,
                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                color = if (active) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum"),
            )
        }
    }
}

@Composable
private fun SubjectDetailSheetContent(
    subject: SubjectAttendance,
    initialTarget: Int,
    discreet: Boolean,
    onTargetChange: (Int) -> Unit,
    onClose: () -> Unit,
) {
    val haptics = LocalHapticFeedback.current
    var attendDelta by remember(subject.id) { mutableIntStateOf(0) }
    var missDelta by remember(subject.id) { mutableIntStateOf(0) }
    var wronglyAbsentDelta by remember(subject.id) { mutableIntStateOf(0) }
    var activeFilter by remember(subject.id) { mutableStateOf("ALL") }

    val simulated = remember(subject.totalPresent, subject.totalClasses, attendDelta, missDelta, wronglyAbsentDelta, initialTarget) {
        AttendanceMath.simulateAttendance(
            totalPresent = subject.totalPresent,
            totalClasses = subject.totalClasses,
            attendDelta = attendDelta,
            missDelta = missDelta,
            target = initialTarget / 100.0,
            wronglyAbsentDelta = wronglyAbsentDelta,
        )
    }
    val hasSimulation = attendDelta != 0 || missDelta != 0 || wronglyAbsentDelta != 0
    val filteredClasses = remember(subject.classes, activeFilter) {
        when (activeFilter) {
            "PRESENT" -> subject.classes.filter { it.isAttended }
            "ABSENT" -> subject.classes.filter { !it.isAttended }
            else -> subject.classes
        }
    }
    val semantics = LocalSemanticColors.current

    LazyColumn(
        modifier = Modifier
            .fillMaxWidth()
            .navigationBarsPadding(),
        contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "header") {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = subject.name,
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    if (subject.badge.isNotBlank()) {
                        Text(
                            text = subject.badge,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                Surface(
                    color = MaterialTheme.colorScheme.surfaceContainer,
                    shape = CircleShape,
                    modifier = Modifier
                        .size(40.dp)
                        .clip(CircleShape)
                        .clickable(role = Role.Button, onClick = onClose),
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        CloseGlyph(MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }

        item(key = "kpi") {
            Surface(
                color = MaterialTheme.colorScheme.surfaceContainerLow,
                shape = RoundedCornerShape(24.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.Bottom,
                    ) {
                        Column {
                            Text(
                                text = simulated.pctText,
                                fontSize = 46.sp,
                                fontWeight = FontWeight.Bold,
                                letterSpacing = (-1.5).sp,
                                color = tierColor(simulated.colorTier, discreet),
                                style = MaterialTheme.typography.displayMedium.copy(fontFeatureSettings = "tnum"),
                            )
                            Text(
                                text = if (subject.totalClasses > 0) {
                                    "${simulated.totalPresent}/${simulated.totalClasses} classes" +
                                        if (hasSimulation) " (was ${subject.pctText})" else ""
                                } else "Exact counts unavailable",
                                fontSize = 13.sp,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
                            )
                        }
                        if (simulated.margin.type != MarginType.NONE) {
                            val isAttend = simulated.margin.type == MarginType.ATTEND
                            Surface(
                                color = when {
                                    discreet -> MaterialTheme.colorScheme.surfaceContainerHigh
                                    isAttend -> semantics.errorContainer
                                    else -> semantics.successContainer
                                },
                                shape = CircleShape,
                            ) {
                                Text(
                                    text = AttendanceMath.formatSheetMargin(simulated.margin),
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = when {
                                        discreet -> MaterialTheme.colorScheme.onSurface
                                        isAttend -> semantics.onErrorContainer
                                        else -> semantics.onSuccessContainer
                                    },
                                    modifier = Modifier.padding(horizontal = 13.dp, vertical = 7.dp),
                                )
                            }
                        }
                    }

                    Row(modifier = Modifier.selectableGroup(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        AttendanceStore.TARGETS.forEach { opt ->
                            val active = opt == initialTarget
                            Surface(
                                color = if (active) MaterialTheme.colorScheme.primary
                                else MaterialTheme.colorScheme.surfaceContainerHigh,
                                shape = CircleShape,
                                modifier = Modifier
                                    .weight(1f)
                                    .height(34.dp)
                                    .clip(CircleShape)
                                    .selectable(selected = active, role = Role.RadioButton) {
                                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                        onTargetChange(opt)
                                    },
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Text(
                                        text = "$opt%",
                                        fontSize = 12.sp,
                                        fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                                        color = if (active) MaterialTheme.colorScheme.onPrimary
                                        else MaterialTheme.colorScheme.onSurfaceVariant,
                                        style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        if (subject.totalClasses > 0) {
            item(key = "whatif") {
                Surface(
                    color = MaterialTheme.colorScheme.surfaceContainerLow,
                    shape = RoundedCornerShape(24.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = "What-if calculator",
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.onSurface,
                            )
                            if (hasSimulation) {
                                Text(
                                    text = "Reset",
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier
                                        .clip(CircleShape)
                                        .clickable {
                                            attendDelta = 0
                                            missDelta = 0
                                            wronglyAbsentDelta = 0
                                        }
                                        .padding(horizontal = 10.dp, vertical = 4.dp),
                                )
                            }
                        }
                        WhatIfStepperRow(
                            label = "Attend next",
                            value = simulated.attendCount,
                            canDecrease = simulated.attendCount > simulated.minAttend,
                            canIncrease = simulated.attendCount < 99,
                            onChange = { delta ->
                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                attendDelta = simulated.attendCount + delta
                            },
                        )
                        WhatIfStepperRow(
                            label = "Miss next",
                            value = simulated.missCount,
                            canDecrease = simulated.missCount > simulated.minMiss,
                            canIncrease = simulated.missCount < 99,
                            onChange = { delta ->
                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                missDelta = simulated.missCount + delta
                            },
                        )
                        WhatIfStepperRow(
                            label = "Marked absent by mistake",
                            value = simulated.wronglyAbsentCount,
                            canDecrease = simulated.wronglyAbsentCount > 0,
                            canIncrease = simulated.wronglyAbsentCount < (subject.totalClasses - subject.totalPresent),
                            onChange = { delta ->
                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                wronglyAbsentDelta = simulated.wronglyAbsentCount + delta
                            },
                        )
                    }
                }
            }
        }

        if (subject.classes.isNotEmpty()) {
            item(key = "history-head") {
                Row(modifier = Modifier.selectableGroup(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("ALL" to "All (${subject.classes.size})", "PRESENT" to "Present", "ABSENT" to "Absent")
                        .forEach { (id, label) ->
                            val active = activeFilter == id
                            Surface(
                                color = when {
                                    active && id == "ABSENT" && !discreet -> semantics.error
                                    active -> MaterialTheme.colorScheme.primary
                                    else -> MaterialTheme.colorScheme.surfaceContainer
                                },
                                shape = CircleShape,
                                modifier = Modifier
                                    .height(34.dp)
                                    .clip(CircleShape)
                                    .selectable(selected = active, role = Role.Tab) { activeFilter = id },
                            ) {
                                Box(modifier = Modifier.padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                                    Text(
                                        text = label,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = if (active) MaterialTheme.colorScheme.onPrimary
                                        else MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                        }
                }
            }

            items(filteredClasses) { entry ->
                ClassLogRow(entry = entry, discreet = discreet)
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.25f))
            }
        }
    }
}

@Composable
private fun WhatIfStepperRow(
    label: String,
    value: Int,
    canDecrease: Boolean,
    canIncrease: Boolean,
    onChange: (Int) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(
            text = label,
            fontSize = 14.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f),
        )
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            StepperCircleButton("−", "Decrease $label", enabled = canDecrease) { onChange(-1) }
            Text(
                text = if (value > 0) "+$value" else value.toString(),
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum"),
                modifier = Modifier.width(34.dp),
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
            StepperCircleButton("+", "Increase $label", enabled = canIncrease) { onChange(1) }
        }
    }
}

@Composable
private fun StepperCircleButton(label: String, description: String, enabled: Boolean, onClick: () -> Unit) {
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerHigh.copy(alpha = if (enabled) 1f else 0.45f),
        shape = CircleShape,
        modifier = Modifier
            .size(36.dp)
            .clip(CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description },
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(
                text = label,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface.copy(alpha = if (enabled) 1f else 0.4f),
            )
        }
    }
}

@Composable
private fun ClassLogRow(entry: ClassRecord, discreet: Boolean) {
    val semantics = LocalSemanticColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 10.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            entry.type?.let { type ->
                Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh, shape = RoundedCornerShape(6.dp)) {
                    Text(
                        text = type,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
            }
            Text(
                text = entry.datetime,
                fontSize = 13.sp,
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
            )
        }
        Surface(
            color = when {
                discreet -> MaterialTheme.colorScheme.surfaceContainerHigh
                entry.isAttended -> semantics.successContainer
                else -> semantics.errorContainer
            },
            shape = CircleShape,
        ) {
            Text(
                text = if (entry.isAttended) "Present" else "Absent",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = when {
                    discreet -> MaterialTheme.colorScheme.onSurface
                    entry.isAttended -> semantics.success
                    else -> semantics.onErrorContainer
                },
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
            )
        }
    }
}

@Composable
private fun HeaderIconPill(
    label: String,
    active: Boolean,
    onClick: () -> Unit,
    icon: @Composable (Color) -> Unit,
) {
    Surface(
        color = if (active) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainer,
        shape = CircleShape,
        modifier = Modifier
            .size(40.dp)
            .clip(CircleShape)
            .toggleable(value = active, role = Role.Switch) { onClick() }
            .semantics { contentDescription = label },
    ) {
        Box(contentAlignment = Alignment.Center) {
            icon(if (active) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun CloseGlyph(tint: Color) {
    Canvas(modifier = Modifier.size(16.dp)) {
        val stroke = 2.dp.toPx()
        drawLine(tint, Offset(2f, 2f), Offset(size.width - 2f, size.height - 2f), stroke, StrokeCap.Round)
        drawLine(tint, Offset(size.width - 2f, 2f), Offset(2f, size.height - 2f), stroke, StrokeCap.Round)
    }
}

@Composable
private fun EyeGlyph(tint: Color, slashed: Boolean) {
    Canvas(modifier = Modifier.size(18.dp)) {
        val stroke = 1.8.dp.toPx()
        drawOval(
            color = tint,
            topLeft = Offset(1f, size.height * 0.24f),
            size = androidx.compose.ui.geometry.Size(size.width - 2f, size.height * 0.52f),
            style = androidx.compose.ui.graphics.drawscope.Stroke(width = stroke),
        )
        drawCircle(tint, radius = size.minDimension * 0.14f)
        if (slashed) {
            drawLine(tint, Offset(2f, 2f), Offset(size.width - 2f, size.height - 2f), stroke, StrokeCap.Round)
        }
    }
}

@Composable
private fun PaletteGlyph(tint: Color) {
    Canvas(modifier = Modifier.size(18.dp)) {
        val r = size.minDimension * 0.13f
        drawCircle(tint, r, Offset(size.width * 0.3f, size.height * 0.35f))
        drawCircle(tint.copy(alpha = 0.7f), r, Offset(size.width * 0.7f, size.height * 0.35f))
        drawCircle(tint.copy(alpha = 0.5f), r, Offset(size.width * 0.5f, size.height * 0.7f))
    }
}

@Composable
private fun tierColor(tier: ColorTier, discreet: Boolean): Color {
    if (discreet) return MaterialTheme.colorScheme.onSurface
    val semantic = LocalSemanticColors.current
    return when (tier) {
        ColorTier.RED -> semantic.error
        ColorTier.YELLOW -> semantic.warning
        ColorTier.GREEN -> semantic.success
        ColorTier.NORMAL, ColorTier.NONE -> MaterialTheme.colorScheme.onSurface
    }
}

private fun formatSyncDate(millis: Long): String {
    val fmt = SimpleDateFormat("MMM d", Locale.US)
    return fmt.format(Date(millis))
}
