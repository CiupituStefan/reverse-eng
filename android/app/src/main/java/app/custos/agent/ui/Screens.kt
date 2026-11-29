package app.custos.agent.ui

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.custos.agent.BuildConfig
import app.custos.agent.R
import app.custos.agent.container
import app.custos.agent.domain.AndroidScopes
import app.custos.agent.domain.ConsentScope
import app.custos.agent.domain.PermissionState
import app.custos.agent.platform.PermissionInspector
import app.custos.agent.sync.EnrollError
import java.text.DateFormat
import java.util.Date

@Composable
fun CustosRoot(vm: MainViewModel) {
    val st by vm.state.collectAsStateWithLifecycle()
    BackHandler(enabled = st.screen == Screen.NOTICE || st.screen == Screen.DIAGNOSTICS) { vm.back() }
    Column(Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(16.dp)) {
        when (st.screen) {
            Screen.SETUP -> SetupScreen(st, vm)
            Screen.NOTICE -> NoticeScreen(st, vm)
            Screen.HOME -> HomeScreen(st, vm)
            Screen.DIAGNOSTICS -> DiagnosticsScreen(st, vm)
            Screen.DISCONNECTED -> DisconnectedScreen(vm)
        }
    }
}

@Composable
private fun Title(text: String) {
    Text(text, style = MaterialTheme.typography.headlineSmall, modifier = Modifier.padding(bottom = 12.dp))
}

@Composable
private fun ErrorText(error: UiError?) {
    val msg = when (error) {
        null -> return
        UiError.ServerInvalid -> stringResource(R.string.err_server_invalid)
        UiError.ServerInsecure -> stringResource(R.string.err_server_insecure)
        UiError.CodeInvalid -> stringResource(R.string.err_code_invalid)
        UiError.NameRequired -> stringResource(R.string.err_name_required)
        is UiError.Op -> stringResource(
            when (error.error) {
                EnrollError.INVALID_CODE -> R.string.err_code_invalid
                EnrollError.UNKNOWN_CODE -> R.string.err_unknown_code
                EnrollError.CODE_USED_OR_EXPIRED -> R.string.err_code_used
                EnrollError.POLICY_MISMATCH -> R.string.err_policy_mismatch
                EnrollError.RATE_LIMITED -> R.string.err_rate_limited
                EnrollError.NETWORK -> R.string.err_network
                EnrollError.VALIDATION -> R.string.err_validation
                EnrollError.SERVER -> R.string.err_server
            },
        ) + (error.detail?.let { " ($it)" } ?: "")
    }
    Text(msg, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(vertical = 8.dp))
}

@Composable
private fun SetupScreen(st: UiState, vm: MainViewModel) {
    Title(stringResource(R.string.setup_title))
    Text(stringResource(R.string.setup_intro))
    Spacer(Modifier.height(12.dp))
    OutlinedTextField(
        st.server, vm::onServer, label = { Text(stringResource(R.string.server_label)) }, singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.fillMaxWidth(),
    )
    OutlinedTextField(
        st.code, vm::onCode, label = { Text(stringResource(R.string.code_label)) }, singleLine = true,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters), modifier = Modifier.fillMaxWidth(),
    )
    OutlinedTextField(
        st.pin, vm::onPin, label = { Text(stringResource(R.string.pin_label)) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
    )
    ErrorText(st.error)
    Spacer(Modifier.height(12.dp))
    Button(onClick = vm::continueToNotice, enabled = !st.busy, modifier = Modifier.fillMaxWidth()) {
        Text(stringResource(R.string.btn_continue))
    }
    if (st.busy) CircularProgressIndicator(Modifier.padding(16.dp))
    Spacer(Modifier.height(12.dp))
    Text(stringResource(R.string.setup_qr_hint), style = MaterialTheme.typography.bodySmall)
}

/** Minimal markdown: headings (#), bullets (-, *), paragraphs. */
@Composable
private fun MarkdownText(body: String) {
    body.lines().forEach { raw ->
        val line = raw.trimEnd()
        when {
            line.isBlank() -> Spacer(Modifier.height(6.dp))
            line.startsWith("#") -> Text(line.trimStart('#').trim(), fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 6.dp))
            line.trimStart().startsWith("- ") || line.trimStart().startsWith("* ") -> Text("• " + line.trimStart().substring(2).replace("**", ""))
            else -> Text(line.replace("**", ""))
        }
    }
}

@Composable
private fun NoticeScreen(st: UiState, vm: MainViewModel) {
    val text = st.policyText ?: return
    Title(text.title.ifBlank { stringResource(R.string.notice_default_title) })
    Text(stringResource(R.string.notice_version, text.policyVersion), style = MaterialTheme.typography.bodySmall)
    Spacer(Modifier.height(8.dp))
    MarkdownText(text.body)
    if (st.noticeMode == NoticeMode.VIEW) {
        Spacer(Modifier.height(16.dp))
        OutlinedButton(onClick = vm::back, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.btn_back)) }
        return
    }
    HorizontalDivider(Modifier.padding(vertical = 12.dp))
    Text(stringResource(R.string.notice_scopes_header), fontWeight = FontWeight.Bold)
    val serverScopes = text.scopes.associateBy { it.scope }
    AndroidScopes.supported.forEach { scope ->
        val info = serverScopes[scope.name]
        val mandatory = scope in AndroidScopes.mandatory
        Row(verticalAlignment = Alignment.Top, modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
            Checkbox(checked = scope in st.selected || mandatory, onCheckedChange = { vm.toggleScope(scope, it) }, enabled = !mandatory)
            Column(Modifier.padding(top = 12.dp)) {
                Text(
                    (info?.title?.ifBlank { null } ?: scopeLabel(scope)) + if (mandatory) " " + stringResource(R.string.notice_required) else "",
                    fontWeight = FontWeight.SemiBold,
                )
                info?.description?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                if (scope == ConsentScope.PARENTAL_CONTROLS) Text(stringResource(R.string.parental_note), style = MaterialTheme.typography.bodySmall)
            }
        }
    }
    Spacer(Modifier.height(8.dp))
    OutlinedTextField(st.acceptedBy, vm::onAcceptedBy, label = { Text(stringResource(R.string.accepted_by_label)) }, singleLine = true, modifier = Modifier.fillMaxWidth())
    if (st.noticeMode == NoticeMode.ENROLL) {
        OutlinedTextField(st.deviceName, vm::onDeviceName, label = { Text(stringResource(R.string.device_name_label)) }, singleLine = true, modifier = Modifier.fillMaxWidth())
    }
    ErrorText(st.error)
    Spacer(Modifier.height(12.dp))
    Button(onClick = vm::acceptNotice, enabled = !st.busy, modifier = Modifier.fillMaxWidth()) {
        Text(stringResource(if (st.noticeMode == NoticeMode.ENROLL) R.string.btn_accept_enroll else R.string.btn_save_consent))
    }
    OutlinedButton(onClick = vm::back, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.btn_back)) }
    if (st.busy) CircularProgressIndicator(Modifier.padding(16.dp))
}

@Composable
private fun scopeLabel(scope: ConsentScope): String {
    val ctx = LocalContext.current
    return remember(scope) { ctx.container.notifier.scopeLabel(scope) }
}

@Composable
private fun formatTime(ms: Long): String =
    if (ms <= 0) stringResource(R.string.never) else DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(ms))

@Composable
private fun HomeScreen(st: UiState, vm: MainViewModel) {
    val ctx = LocalContext.current
    val c = ctx.container
    @Suppress("UNUSED_VARIABLE") val tick = st.tick // recompose on store changes
    val scopes = c.engine.effectiveScopes()
    Title(stringResource(R.string.home_title))
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            Text(stringResource(R.string.home_connected, c.store.serverUrl.orEmpty()))
            Text(stringResource(R.string.home_last_sync, formatTime(c.store.lastSyncAt)))
            Spacer(Modifier.height(8.dp))
            Text(stringResource(R.string.home_scopes), fontWeight = FontWeight.Bold)
            Text(scopes.sortedBy { it.ordinal }.joinToString(", ") { c.notifier.scopeLabel(it) }.ifBlank { stringResource(R.string.home_none) })
        }
    }
    Spacer(Modifier.height(12.dp))
    PermissionsSection(scopes, vm)
    Spacer(Modifier.height(12.dp))
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Button(onClick = vm::syncNow, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.btn_sync_now)) }
        OutlinedButton(onClick = { vm.openNotice(NoticeMode.VIEW) }, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.btn_view_notice)) }
        OutlinedButton(onClick = { vm.openNotice(NoticeMode.CHANGE_CONSENT) }, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.btn_change_consent)) }
        OutlinedButton(onClick = vm::openDiagnostics, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.btn_diagnostics)) }
        OutlinedButton(onClick = { vm.askDisconnect(true) }, modifier = Modifier.fillMaxWidth()) {
            Text(stringResource(R.string.btn_disconnect), color = MaterialTheme.colorScheme.error)
        }
    }
    ErrorText(st.error)
    if (st.busy) CircularProgressIndicator(Modifier.padding(16.dp))
    Spacer(Modifier.height(12.dp))
    Text(stringResource(R.string.uninstall_note), style = MaterialTheme.typography.bodySmall)

    if (st.showDisconnectConfirm) {
        AlertDialog(
            onDismissRequest = { vm.askDisconnect(false) },
            title = { Text(stringResource(R.string.disconnect_confirm_title)) },
            text = { Text(stringResource(if (st.offerForceDisconnect) R.string.disconnect_failed else R.string.disconnect_confirm_body)) },
            confirmButton = {
                TextButton(onClick = { vm.disconnect(force = st.offerForceDisconnect) }, enabled = !st.busy) {
                    Text(stringResource(if (st.offerForceDisconnect) R.string.btn_force_disconnect else R.string.btn_confirm_disconnect))
                }
            },
            dismissButton = { TextButton(onClick = { vm.askDisconnect(false) }) { Text(stringResource(R.string.btn_cancel)) } },
        )
    }
}

@Composable
private fun PermissionRow(title: String, desc: String, granted: Boolean, action: String, onClick: () -> Unit) {
    Card(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Column(Modifier.padding(12.dp)) {
            Text(title, fontWeight = FontWeight.SemiBold)
            Text(desc, style = MaterialTheme.typography.bodySmall)
            if (granted) Text(stringResource(R.string.perm_granted), color = MaterialTheme.colorScheme.primary)
            else OutlinedButton(onClick = onClick) { Text(action) }
        }
    }
}

@Composable
private fun PermissionsSection(scopes: Set<ConsentScope>, vm: MainViewModel) {
    val ctx = LocalContext.current
    val p = ctx.container.permissions
    val locLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { ctx.container.lifecycle.scopesChanged() }
    val single = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ctx.container.lifecycle.scopesChanged() }
    Text(stringResource(R.string.perm_section), fontWeight = FontWeight.Bold)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        PermissionRow(stringResource(R.string.perm_notifications_title), stringResource(R.string.perm_notifications_desc), p.notificationsAllowed(), stringResource(R.string.btn_grant)) {
            vm.permissionAsked(Manifest.permission.POST_NOTIFICATIONS)
            single.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
    if (ConsentScope.APP_USAGE in scopes || ConsentScope.PARENTAL_CONTROLS in scopes) {
        PermissionRow(stringResource(R.string.perm_usage_title), stringResource(R.string.perm_usage_desc), p.hasUsageAccess(), stringResource(R.string.btn_open_settings)) {
            vm.permissionAsked(PermissionInspector.USAGE_ACCESS_KEY)
            ctx.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
        }
    }
    if (ConsentScope.LOCATION in scopes) {
        PermissionRow(stringResource(R.string.perm_location_title), stringResource(R.string.perm_location_desc), p.hasFineOrCoarseLocation(), stringResource(R.string.btn_grant)) {
            vm.permissionAsked(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            locLauncher.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && p.hasFineOrCoarseLocation()) {
            PermissionRow(stringResource(R.string.perm_bg_location_title), stringResource(R.string.perm_bg_location_desc), p.hasBackgroundLocation(), stringResource(R.string.btn_grant)) {
                vm.permissionAsked(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
                // On Android 11+ this opens the app's location permission page ("Allow all the time").
                single.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            }
        }
    }
    PermissionRow(stringResource(R.string.perm_battery_title), stringResource(R.string.perm_battery_desc), p.ignoringBatteryOptimizations(), stringResource(R.string.btn_open_settings)) {
        ctx.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
    }
    OutlinedButton(onClick = {
        ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.packageName, null)))
    }) { Text(stringResource(R.string.btn_app_settings)) }
}

@Composable
private fun DiagnosticsScreen(st: UiState, vm: MainViewModel) {
    val c = LocalContext.current.container
    val d = st.diagnostics
    Title(stringResource(R.string.diag_title))
    Text(stringResource(R.string.diag_server, c.store.serverUrl.orEmpty()))
    when {
        d.checking -> Text(stringResource(R.string.diag_checking))
        d.reachable == true -> Text(stringResource(R.string.diag_reachable, d.reachDetail.orEmpty()), color = MaterialTheme.colorScheme.primary)
        d.reachable == false -> Text(stringResource(R.string.diag_unreachable, d.reachDetail.orEmpty()), color = MaterialTheme.colorScheme.error)
    }
    Text(stringResource(R.string.diag_device_id, c.store.deviceId.orEmpty()))
    Text(stringResource(R.string.diag_last_heartbeat, formatTime(c.store.lastHeartbeatAt)))
    Text(stringResource(R.string.diag_last_sync, formatTime(c.store.lastSyncAt)))
    Text(stringResource(R.string.diag_queue, d.queueSize))
    Text(stringResource(R.string.diag_last_flush, c.store.lastFlush ?: "-"))
    Text(stringResource(R.string.diag_last_error, c.store.lastError ?: "-"))
    Text(stringResource(R.string.diag_policy_version, c.store.policy?.version?.toString() ?: "-"))
    Text(stringResource(R.string.diag_version, BuildConfig.VERSION_NAME))
    Spacer(Modifier.height(8.dp))
    Text(stringResource(R.string.diag_permissions), fontWeight = FontWeight.Bold)
    d.permissions.forEach { (name, state) ->
        Text("$name: $state", color = if (state == PermissionState.GRANTED) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface)
    }
    Spacer(Modifier.height(12.dp))
    Button(onClick = vm::checkDiagnostics, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.btn_check)) }
    OutlinedButton(onClick = vm::back, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.btn_back)) }
}

@Composable
private fun DisconnectedScreen(vm: MainViewModel) {
    Title(stringResource(R.string.disconnected_title))
    Text(stringResource(R.string.disconnected_body))
    Spacer(Modifier.height(16.dp))
    Button(onClick = vm::enrollAgain, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.btn_enroll_again)) }
}
