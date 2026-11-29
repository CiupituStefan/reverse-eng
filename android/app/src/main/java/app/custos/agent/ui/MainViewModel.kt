package app.custos.agent.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.custos.agent.BuildConfig
import app.custos.agent.container
import app.custos.agent.data.api.ApiResult
import app.custos.agent.data.api.PolicyTextResponse
import app.custos.agent.domain.AndroidScopes
import app.custos.agent.domain.ConsentScope
import app.custos.agent.domain.EnrollLinkParser
import app.custos.agent.domain.PairingCode
import app.custos.agent.domain.PermissionState
import app.custos.agent.domain.ServerUrl
import app.custos.agent.domain.ServerUrlResult
import app.custos.agent.sync.AgentController
import app.custos.agent.sync.EnrollError
import app.custos.agent.sync.OpResult
import app.custos.agent.work.WorkScheduler
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.Locale

enum class Screen { SETUP, NOTICE, HOME, DIAGNOSTICS, DISCONNECTED }
enum class NoticeMode { ENROLL, CHANGE_CONSENT, VIEW }

sealed interface UiError {
    data object ServerInvalid : UiError
    data object ServerInsecure : UiError
    data object CodeInvalid : UiError
    data object NameRequired : UiError
    data class Op(val error: EnrollError, val detail: String? = null) : UiError
}

data class Diagnostics(
    val checking: Boolean = false,
    val reachable: Boolean? = null,
    val reachDetail: String? = null,
    val queueSize: Int = 0,
    val permissions: List<Pair<String, PermissionState>> = emptyList(),
)

data class UiState(
    val screen: Screen = Screen.SETUP,
    val server: String = "",
    val code: String = "",
    val pin: String = "",
    val deviceName: String = "",
    val acceptedBy: String = "",
    val noticeMode: NoticeMode = NoticeMode.ENROLL,
    val policyText: PolicyTextResponse? = null,
    val selected: Set<ConsentScope> = AndroidScopes.mandatory,
    val busy: Boolean = false,
    val error: UiError? = null,
    val showDisconnectConfirm: Boolean = false,
    val offerForceDisconnect: Boolean = false,
    val diagnostics: Diagnostics = Diagnostics(),
    val tick: Long = 0,
)

class MainViewModel(app: Application) : AndroidViewModel(app) {
    private val c = app.container
    private val _state = MutableStateFlow(initial())
    val state: StateFlow<UiState> = _state

    init {
        viewModelScope.launch { c.store.changes.collect { refreshFromStore() } }
    }

    private fun initial(): UiState {
        val s = c.store
        val screen = when {
            s.isEnrolled && !s.disconnected -> Screen.HOME
            s.disconnected -> Screen.DISCONNECTED
            else -> Screen.SETUP
        }
        return UiState(
            screen = screen,
            server = s.serverUrl.orEmpty(),
            deviceName = c.deviceInfo.model,
            acceptedBy = s.acceptedBy,
            selected = if (s.isEnrolled) s.localScopes else AndroidScopes.mandatory,
        )
    }

    private fun refreshFromStore() {
        val s = c.store
        _state.update { st ->
            val screen = when {
                st.screen == Screen.SETUP || st.screen == Screen.NOTICE && st.noticeMode == NoticeMode.ENROLL -> st.screen
                s.disconnected && !s.isEnrolled -> Screen.DISCONNECTED
                else -> st.screen
            }
            st.copy(screen = screen, tick = st.tick + 1)
        }
    }

    fun lang(): String = if (Locale.getDefault().language == "en") "en" else "ro"

    fun onServer(v: String) = _state.update { it.copy(server = v, error = null) }
    fun onCode(v: String) = _state.update { it.copy(code = v.uppercase().take(9), error = null) }
    fun onPin(v: String) = _state.update { it.copy(pin = v.trim(), error = null) }
    fun onDeviceName(v: String) = _state.update { it.copy(deviceName = v.take(100)) }
    fun onAcceptedBy(v: String) = _state.update { it.copy(acceptedBy = v.take(100), error = null) }
    fun dismissError() = _state.update { it.copy(error = null) }

    /** custos://enroll?server=..&code=.. (QR from the dashboard). */
    fun applyLink(link: String?) {
        val parsed = link?.let { EnrollLinkParser.parse(it) } ?: return
        if (c.store.isEnrolled && !c.store.disconnected) return
        _state.update { it.copy(screen = Screen.SETUP, server = parsed.server, code = parsed.code ?: it.code, pin = parsed.pin ?: it.pin) }
    }

    private fun normalisedServer(): String? = when (val r = ServerUrl.normalise(_state.value.server, BuildConfig.DEBUG)) {
        is ServerUrlResult.Ok -> r.apiBase
        ServerUrlResult.Invalid -> { _state.update { it.copy(error = UiError.ServerInvalid) }; null }
        ServerUrlResult.InsecureNotAllowed -> { _state.update { it.copy(error = UiError.ServerInsecure) }; null }
    }

    /** Setup -> fetch transparency notice (API 3.2) -> notice screen. */
    fun continueToNotice() {
        val server = normalisedServer() ?: return
        if (PairingCode.normalise(_state.value.code) == null) { _state.update { it.copy(error = UiError.CodeInvalid) }; return }
        loadNotice(server, _state.value.pin.ifBlank { null }, NoticeMode.ENROLL)
    }

    fun openNotice(mode: NoticeMode) {
        val server = c.store.serverUrl ?: return
        _state.update { it.copy(selected = c.store.localScopes, acceptedBy = c.store.acceptedBy) }
        loadNotice(server, c.store.spkiPin, mode)
    }

    private fun loadNotice(server: String, pin: String?, mode: NoticeMode) {
        _state.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            when (val r = c.controller.policyText(server, pin, lang())) {
                is ApiResult.Success -> _state.update {
                    it.copy(busy = false, policyText = r.value, noticeMode = mode, screen = Screen.NOTICE, server = if (mode == NoticeMode.ENROLL) server else it.server)
                }
                else -> _state.update { it.copy(busy = false, error = UiError.Op(AgentController.mapError(r))) }
            }
        }
    }

    fun toggleScope(scope: ConsentScope, on: Boolean) {
        if (scope in AndroidScopes.mandatory) return
        _state.update { it.copy(selected = if (on) it.selected + scope else it.selected - scope) }
    }

    fun acceptNotice() {
        val st = _state.value
        val text = st.policyText ?: return
        if (st.acceptedBy.isBlank()) { _state.update { it.copy(error = UiError.NameRequired) }; return }
        _state.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            val r = when (st.noticeMode) {
                NoticeMode.ENROLL -> c.controller.enroll(
                    server = st.server, pin = st.pin.ifBlank { null }, code = st.code,
                    deviceName = st.deviceName.ifBlank { c.deviceInfo.model }, model = c.deviceInfo.model,
                    osVersion = c.deviceInfo.osVersion, hardwareId = c.hardwareId(), acceptedBy = st.acceptedBy,
                    policyVersion = text.policyVersion, scopes = st.selected,
                )
                NoticeMode.CHANGE_CONSENT -> c.controller.changeConsent(st.selected, st.acceptedBy, text.policyVersion)
                NoticeMode.VIEW -> OpResult.Ok
            }
            when (r) {
                OpResult.Ok -> _state.update { it.copy(busy = false, screen = Screen.HOME, code = "") }
                OpResult.Gone -> _state.update { it.copy(busy = false, screen = Screen.DISCONNECTED) }
                is OpResult.Failed -> _state.update { it.copy(busy = false, error = UiError.Op(r.error, r.detail)) }
            }
        }
    }

    fun back() = _state.update {
        when (it.screen) {
            Screen.NOTICE -> it.copy(screen = if (it.noticeMode == NoticeMode.ENROLL) Screen.SETUP else Screen.HOME, error = null)
            Screen.DIAGNOSTICS -> it.copy(screen = Screen.HOME)
            else -> it
        }
    }

    fun syncNow() = WorkScheduler.syncNow(getApplication())

    fun askDisconnect(show: Boolean) = _state.update { it.copy(showDisconnectConfirm = show, offerForceDisconnect = false) }

    fun disconnect(force: Boolean) {
        _state.update { it.copy(busy = true) }
        viewModelScope.launch {
            when (c.controller.disconnect(force)) {
                OpResult.Gone, OpResult.Ok -> _state.update { it.copy(busy = false, showDisconnectConfirm = false, screen = Screen.DISCONNECTED) }
                is OpResult.Failed -> _state.update { it.copy(busy = false, offerForceDisconnect = true) }
            }
        }
    }

    fun enrollAgain() = _state.update {
        c.store.disconnected = false
        it.copy(screen = Screen.SETUP, selected = AndroidScopes.mandatory, policyText = null)
    }

    fun openDiagnostics() {
        _state.update { it.copy(screen = Screen.DIAGNOSTICS) }
        checkDiagnostics()
    }

    fun checkDiagnostics() {
        _state.update { it.copy(diagnostics = it.diagnostics.copy(checking = true)) }
        viewModelScope.launch {
            val api = c.controller.currentApi()
            val health = api?.health()
            val queue = c.queue.count()
            _state.update {
                it.copy(
                    diagnostics = Diagnostics(
                        checking = false,
                        reachable = health is ApiResult.Success,
                        reachDetail = when (health) {
                            is ApiResult.Success -> health.value.version ?: health.value.status
                            is ApiResult.NetworkError -> health.cause.message
                            is ApiResult.HttpError -> "HTTP ${health.code}"
                            null -> "not enrolled"
                            else -> health.toString()
                        },
                        queueSize = queue,
                        permissions = c.permissions.snapshot(),
                    ),
                )
            }
        }
    }

    fun permissionAsked(vararg names: String) = c.store.markAsked(*names)
}
