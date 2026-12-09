package com.hongguo.downloader.ui

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Explore
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.hongguo.downloader.model.DramaDetail
import com.hongguo.downloader.model.DownloadTask
import com.hongguo.downloader.model.RecommendationSection
import com.hongguo.downloader.model.TaskStatus
import com.hongguo.downloader.network.HongguoApiClient
import com.hongguo.downloader.service.DownloadQueueManager
import kotlinx.coroutines.launch

private val BgDark = Color(0xFF0B0D12)
private val CardDark = Color(0xFF131926)
private val BorderDark = Color(0xFF232C40)
private val AccentAmber = Color(0xFFF59E0B)
private val AccentEmerald = Color(0xFF10B981)
private val AccentRose = Color(0xFFF43F5E)
private val TextPrimary = Color(0xFFF4F5F7)
private val TextMuted = Color(0xFF94A3B8)

private fun formatMb(bytes: Long): String =
    String.format("%.1f MB", bytes / (1024.0 * 1024.0))

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainScreen() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val apiClient = remember { HongguoApiClient() }

    val tasks by DownloadQueueManager.tasks.collectAsState()
    val settings by DownloadQueueManager.settings.collectAsState()

    var selectedTab by remember { mutableIntStateOf(0) }
    var sections by remember { mutableStateOf<List<RecommendationSection>>(emptyList()) }
    var loadingRecs by remember { mutableStateOf(true) }
    var linkInput by remember { mutableStateOf("") }
    var resolving by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var activeDrama by remember { mutableStateOf<DramaDetail?>(null) }

    val activeCount = tasks.count {
        it.status == TaskStatus.PENDING ||
            it.status == TaskStatus.DOWNLOADING ||
            it.status == TaskStatus.WAITING_CONVERT ||
            it.status == TaskStatus.CONVERTING ||
            it.status == TaskStatus.SAVING
    }

    fun loadRecommendations(force: Boolean = false) {
        scope.launch {
            loadingRecs = true
            runCatching { apiClient.getRecommendations(settings.backendUrl, force) }
                .onSuccess { sections = it }
                .onFailure { errorMsg = it.message }
            loadingRecs = false
        }
    }

    fun resolveInput(raw: String) {
        val clean = raw.trim()
        if (clean.isBlank()) return
        scope.launch {
            resolving = true
            errorMsg = null
            runCatching { apiClient.resolveDrama(settings.backendUrl, clean) }
                .onSuccess { activeDrama = it }
                .onFailure { errorMsg = it.message ?: "មិនអាចឆែក Link បានទេ" }
            resolving = false
        }
    }

    LaunchedEffect(settings.backendUrl) {
        loadRecommendations(false)
    }

    Scaffold(
        containerColor = BgDark,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = Color(0xFF0E121B),
                    titleContentColor = TextPrimary
                ),
                title = {
                    Column {
                        Text("Hongguo Pro", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                        Text(
                            if (settings.transcodeToH264) "Hardware GPU H.264 (Media3)" else "Original HEVC",
                            color = AccentAmber,
                            fontSize = 11.sp
                        )
                    }
                },
                actions = {
                    if (selectedTab == 0) {
                        IconButton(onClick = { loadRecommendations(true) }) {
                            Icon(Icons.Default.Refresh, contentDescription = "Refresh", tint = TextPrimary)
                        }
                    }
                }
            )
        },
        bottomBar = {
            NavigationBar(containerColor = Color(0xFF0E121B)) {
                NavigationBarItem(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    icon = { Icon(Icons.Default.Explore, contentDescription = "Discover") },
                    label = { Text("ស្វែងរក") }
                )
                NavigationBarItem(
                    selected = selectedTab == 1,
                    onClick = { selectedTab = 1 },
                    icon = {
                        BadgedBox(badge = {
                            if (activeCount > 0) Badge(containerColor = AccentAmber) { Text("$activeCount") }
                        }) {
                            Icon(Icons.Default.Download, contentDescription = "Downloads")
                        }
                    },
                    label = { Text("ទាញយក") }
                )
                NavigationBarItem(
                    selected = selectedTab == 2,
                    onClick = { selectedTab = 2 },
                    icon = { Icon(Icons.Default.Settings, contentDescription = "Settings") },
                    label = { Text("ការកំណត់") }
                )
            }
        }
    ) { padding ->
        Box(modifier = Modifier.fillMaxSize().padding(padding)) {
            when (selectedTab) {
                0 -> DiscoverTab(
                    linkInput = linkInput,
                    onLinkChange = { linkInput = it },
                    resolving = resolving,
                    errorMsg = errorMsg,
                    loadingRecs = loadingRecs,
                    sections = sections,
                    onResolve = { resolveInput(linkInput) },
                    onSelectDrama = { resolveInput(it) }
                )
                1 -> DownloadsTab(
                    tasks = tasks,
                    onCancel = { DownloadQueueManager.cancelTask(it) },
                    onRetry = { DownloadQueueManager.retryTask(context, it) },
                    onClearFinished = { DownloadQueueManager.clearFinished() }
                )
                2 -> SettingsTab(
                    onClearCache = {
                        val freed = DownloadQueueManager.clearCache(context)
                        Toast.makeText(context, "បានសម្អាត ${formatMb(freed)}", Toast.LENGTH_SHORT).show()
                    }
                )
            }
        }
    }

    val drama = activeDrama
    if (drama != null) {
        DramaDetailSheet(
            drama = drama,
            transcodeToH264 = settings.transcodeToH264,
            onToggleH264 = { DownloadQueueManager.updateSettings(settings.copy(transcodeToH264 = it)) },
            onDismiss = { activeDrama = null },
            onEnqueue = { selectedEps ->
                DownloadQueueManager.enqueueEpisodes(context, drama, selectedEps)
                activeDrama = null
                selectedTab = 1
                Toast.makeText(context, "បានបញ្ចូល ${selectedEps.size} ភាគទៅក្នុងតារាងទាញយក", Toast.LENGTH_SHORT).show()
            }
        )
    }
}

@Composable
private fun DiscoverTab(
    linkInput: String,
    onLinkChange: (String) -> Unit,
    resolving: Boolean,
    errorMsg: String?,
    loadingRecs: Boolean,
    sections: List<RecommendationSection>,
    onResolve: () -> Unit,
    onSelectDrama: (String) -> Unit
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(CardDark)
                    .border(1.dp, BorderDark, RoundedCornerShape(16.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text("បិទភ្ជាប់ Link / Series ID ឬឈ្មោះរឿង Hongguo", color = TextPrimary, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                OutlinedTextField(
                    value = linkInput,
                    onValueChange = onLinkChange,
                    placeholder = { Text("https://hongguoduanju.com/... ឬ 752...", color = TextMuted, fontSize = 13.sp) },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = TextPrimary,
                        unfocusedTextColor = TextPrimary,
                        focusedBorderColor = AccentAmber,
                        unfocusedBorderColor = BorderDark
                    ),
                    modifier = Modifier.fillMaxWidth()
                )
                Button(
                    onClick = onResolve,
                    enabled = !resolving && linkInput.isNotBlank(),
                    colors = ButtonDefaults.buttonColors(containerColor = AccentAmber, contentColor = Color.Black),
                    modifier = Modifier.fillMaxWidth().height(48.dp)
                ) {
                    if (resolving) {
                        CircularProgressIndicator(modifier = Modifier.size(18.dp), color = Color.Black, strokeWidth = 2.dp)
                        Spacer(Modifier.width(8.dp))
                        Text("កំពុងឆែករឿង...", fontWeight = FontWeight.Bold)
                    } else {
                        Icon(Icons.Default.Search, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("ឆែករឿង និងភាគទាំងអស់", fontWeight = FontWeight.Bold)
                    }
                }
                if (!errorMsg.isNullOrBlank()) {
                    Text(errorMsg, color = AccentRose, fontSize = 12.sp)
                }
            }
        }

        if (loadingRecs && sections.isEmpty()) {
            item {
                Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = AccentAmber)
                }
            }
        }

        items(sections, key = { it.id }) { section ->
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(section.title, color = TextPrimary, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(section.items, key = { it.id }) { item ->
                        Column(
                            modifier = Modifier
                                .width(120.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(CardDark)
                                .border(1.dp, BorderDark, RoundedCornerShape(12.dp))
                                .clickable { onSelectDrama(item.id) }
                        ) {
                            AsyncImage(
                                model = item.coverUrl,
                                contentDescription = item.title,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxWidth().aspectRatio(0.72f).background(Color(0xFF1E293B))
                            )
                            Column(modifier = Modifier.padding(8.dp)) {
                                Text(
                                    item.title,
                                    color = TextPrimary,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                                if (item.rightText.isNotBlank()) {
                                    Text(item.rightText, color = AccentAmber, fontSize = 10.sp)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DownloadsTab(
    tasks: List<DownloadTask>,
    onCancel: (String) -> Unit,
    onRetry: (String) -> Unit,
    onClearFinished: () -> Unit
) {
    val totalSpeed = tasks.filter { it.status == TaskStatus.DOWNLOADING }.sumOf { it.speedMBps }
    val completed = tasks.count { it.status == TaskStatus.COMPLETED }

    Column(modifier = Modifier.fillMaxSize().padding(16.dp)) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(CardDark)
                .border(1.dp, BorderDark, RoundedCornerShape(14.dp))
                .padding(14.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column {
                Text(String.format("%.2f MB/s", totalSpeed), color = AccentAmber, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                Text("រួចរាល់ $completed / ${tasks.size} ភាគ · /Movies/HongguoDownloader/", color = TextMuted, fontSize = 11.sp)
            }
            if (tasks.any { it.status == TaskStatus.COMPLETED || it.status == TaskStatus.FAILED || it.status == TaskStatus.CANCELLED }) {
                IconButton(onClick = onClearFinished) {
                    Icon(Icons.Default.Delete, contentDescription = "Clear", tint = TextMuted)
                }
            }
        }

        Spacer(Modifier.height(12.dp))

        if (tasks.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("មិនទាន់មានវីដេអូក្នុងតារាងទាញយកទេ", color = TextMuted)
            }
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(tasks, key = { it.taskId }) { task ->
                    DownloadTaskCard(task = task, onCancel = { onCancel(task.taskId) }, onRetry = { onRetry(task.taskId) })
                }
            }
        }
    }
}

@Composable
private fun DownloadTaskCard(task: DownloadTask, onCancel: () -> Unit, onRetry: () -> Unit) {
    val stageText = when (task.status) {
        TaskStatus.PENDING -> "កំពុងរង់ចាំ..."
        TaskStatus.DOWNLOADING -> "${formatMb(task.loadedBytes)} / ${formatMb(task.totalBytes)} · ${String.format("%.2f", task.speedMBps)} MB/s"
        TaskStatus.WAITING_CONVERT -> "${formatMb(task.totalBytes)} (100%) · រង់ចាំបំប្លែង H.264..."
        TaskStatus.CONVERTING -> "កំពុងបំប្លែង GPU H.264 (${task.progress}%)"
        TaskStatus.SAVING -> "កំពុងរក្សាទុកចូល Movies..."
        TaskStatus.COMPLETED -> "បានសម្រេច (${formatMb(task.totalBytes)})"
        TaskStatus.FAILED -> task.error ?: "បរាជ័យ"
        TaskStatus.CANCELLED -> "បានបោះបង់"
    }

    val statusColor = when (task.status) {
        TaskStatus.COMPLETED -> AccentEmerald
        TaskStatus.FAILED -> AccentRose
        TaskStatus.CONVERTING, TaskStatus.WAITING_CONVERT -> AccentAmber
        else -> TextMuted
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(CardDark)
            .border(1.dp, BorderDark, RoundedCornerShape(14.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.weight(1f)) {
                Text(task.seriesTitle, color = TextMuted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    "ភាគទី ${task.episodeNumber.toString().padStart(3, '0')} · ${if (task.transcodeToH264) "H.264" else "HEVC"}${if (task.resolution.isNotBlank()) " (${task.resolution})" else ""}",
                    color = TextPrimary,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 14.sp
                )
            }
            when (task.status) {
                TaskStatus.COMPLETED -> Icon(Icons.Default.CheckCircle, contentDescription = null, tint = AccentEmerald)
                TaskStatus.FAILED -> IconButton(onClick = onRetry) { Icon(Icons.Default.Refresh, contentDescription = "Retry", tint = AccentAmber) }
                TaskStatus.CANCELLED -> Unit
                else -> IconButton(onClick = onCancel) { Icon(Icons.Default.Close, contentDescription = "Cancel", tint = TextMuted) }
            }
        }
        LinearProgressIndicator(
            progress = { (task.progress / 100f).coerceIn(0f, 1f) },
            color = if (task.status == TaskStatus.COMPLETED) AccentEmerald else AccentAmber,
            trackColor = Color(0xFF1F2937),
            modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(3.dp))
        )
        Text(stageText, color = statusColor, fontSize = 12.sp)
    }
}

@Composable
private fun SettingsTab(onClearCache: () -> Unit) {
    val settings by DownloadQueueManager.settings.collectAsState()
    var urlText by remember(settings.backendUrl) { mutableStateOf(settings.backendUrl) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(CardDark)
                    .border(1.dp, BorderDark, RoundedCornerShape(14.dp))
                    .padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
                    Text("Export as H.264 (Hardware GPU)", color = TextPrimary, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    Text("បំប្លែង HEVC → H.264 លឿនតាម GPU ទូរស័ព្ទ (ស្គាល់ CapCut & Premiere)", color = TextMuted, fontSize = 12.sp)
                }
                Switch(
                    checked = settings.transcodeToH264,
                    onCheckedChange = { DownloadQueueManager.updateSettings(settings.copy(transcodeToH264 = it)) },
                    colors = SwitchDefaults.colors(checkedThumbColor = Color.Black, checkedTrackColor = AccentAmber)
                )
            }
        }

        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(CardDark)
                    .border(1.dp, BorderDark, RoundedCornerShape(14.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("កម្រិតគុណភាពវីដេអូ", color = TextPrimary, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("max" to "Auto Max", "1080p" to "1080p", "720p" to "720p").forEach { (q, label) ->
                        FilterChip(
                            selected = settings.quality == q,
                            onClick = { DownloadQueueManager.updateSettings(settings.copy(quality = q)) },
                            label = { Text(label) }
                        )
                    }
                }
            }
        }

        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(CardDark)
                    .border(1.dp, BorderDark, RoundedCornerShape(14.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("ទាញយកស្របគ្នា (Parallel Downloads)", color = TextPrimary, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf(1, 2, 3, 4).forEach { n ->
                        FilterChip(
                            selected = settings.parallelDownloads == n,
                            onClick = { DownloadQueueManager.updateSettings(settings.copy(parallelDownloads = n)) },
                            label = { Text("$n ភាគ") }
                        )
                    }
                }
            }
        }

        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(CardDark)
                    .border(1.dp, BorderDark, RoundedCornerShape(14.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("Hongguo API Server URL", color = TextPrimary, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                OutlinedTextField(
                    value = urlText,
                    onValueChange = { urlText = it },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = TextPrimary,
                        unfocusedTextColor = TextPrimary,
                        focusedBorderColor = AccentAmber,
                        unfocusedBorderColor = BorderDark
                    ),
                    modifier = Modifier.fillMaxWidth()
                )
                Button(
                    onClick = { DownloadQueueManager.updateSettings(settings.copy(backendUrl = urlText)) },
                    colors = ButtonDefaults.buttonColors(containerColor = AccentAmber, contentColor = Color.Black)
                ) {
                    Text("រក្សាទុក Server URL", fontWeight = FontWeight.Bold)
                }
            }
        }

        item {
            OutlinedButton(
                onClick = onClearCache,
                modifier = Modifier.fillMaxWidth().height(48.dp)
            ) {
                Text("សម្អាតឯកសារបណ្ដោះអាសន្ន (Clear Cache)", color = TextPrimary)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DramaDetailSheet(
    drama: DramaDetail,
    transcodeToH264: Boolean,
    onToggleH264: (Boolean) -> Unit,
    onDismiss: () -> Unit,
    onEnqueue: (List<com.hongguo.downloader.model.DramaEpisode>) -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var selectedIds by remember(drama.id) { mutableStateOf(drama.episodes.map { it.id }.toSet()) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = Color(0xFF0F172A)
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                AsyncImage(
                    model = drama.coverUrl,
                    contentDescription = drama.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.size(64.dp, 88.dp).clip(RoundedCornerShape(10.dp)).background(Color(0xFF1E293B))
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(drama.title, color = TextPrimary, fontWeight = FontWeight.Bold, fontSize = 15.sp, maxLines = 2)
                    Text("${drama.episodeCount} ភាគ · ${drama.maxDefinition}", color = AccentAmber, fontSize = 12.sp)
                }
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(CardDark)
                    .border(1.dp, BorderDark, RoundedCornerShape(12.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Transcode to H.264 (CapCut Friendly)", color = TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    Text("GPU Hardware Acceleration", color = TextMuted, fontSize = 11.sp)
                }
                Switch(
                    checked = transcodeToH264,
                    onCheckedChange = onToggleH264,
                    colors = SwitchDefaults.colors(checkedThumbColor = Color.Black, checkedTrackColor = AccentAmber)
                )
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { selectedIds = drama.episodes.map { it.id }.toSet() }, modifier = Modifier.weight(1f)) {
                    Text("ទាំងអស់ (${drama.episodeCount})", color = TextPrimary, fontSize = 12.sp)
                }
                OutlinedButton(onClick = { selectedIds = emptySet() }, modifier = Modifier.weight(1f)) {
                    Text("ដកជ្រើស", color = TextMuted, fontSize = 12.sp)
                }
            }

            LazyVerticalGrid(
                columns = GridCells.Fixed(5),
                modifier = Modifier.fillMaxWidth().height(230.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                items(drama.episodes, key = { it.id }) { ep ->
                    val isSelected = selectedIds.contains(ep.id)
                    Box(
                        modifier = Modifier
                            .height(44.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (isSelected) AccentAmber.copy(alpha = 0.2f) else CardDark)
                            .border(1.dp, if (isSelected) AccentAmber else BorderDark, RoundedCornerShape(10.dp))
                            .clickable {
                                selectedIds = if (isSelected) selectedIds - ep.id else selectedIds + ep.id
                            },
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            ep.number.toString().padStart(3, '0'),
                            color = if (isSelected) Color.White else TextMuted,
                            fontSize = 12.sp,
                            fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Normal
                        )
                    }
                }
            }

            Button(
                onClick = { onEnqueue(drama.episodes.filter { selectedIds.contains(it.id) }) },
                enabled = selectedIds.isNotEmpty(),
                colors = ButtonDefaults.buttonColors(containerColor = AccentAmber, contentColor = Color.Black),
                modifier = Modifier.fillMaxWidth().height(50.dp)
            ) {
                Text("បញ្ចូលតារាងទាញយក (${selectedIds.size} ភាគ)", fontWeight = FontWeight.Bold)
            }
            Spacer(Modifier.height(12.dp))
        }
    }
}
