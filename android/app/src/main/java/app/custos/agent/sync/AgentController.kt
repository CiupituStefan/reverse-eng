package app.custos.agent.sync

import app.custos.agent.BuildConfig
import app.custos.agent.data.api.ApiResult
import app.custos.agent.data.api.ConsentDto
import app.custos.agent.data.api.ConsentUpdateRequest
import app.custos.agent.data.api.CustosApi
import app.custos.agent.data.api.EnrollRequest
import app.custos.agent.data.api.PolicyTextResponse
import app.custos.agent.data.local.AgentStore
import app.custos.agent.domain.ConsentGate
import app.custos.agent.domain.ConsentScope
import app.custos.agent.domain.IsoTime
import app.custos.agent.domain.PairingCode

enum class EnrollError { INVALID_CODE, UNKNOWN_CODE, CODE_USED_OR_EXPIRED, POLICY_MISMATCH, RATE_LIMITED, NETWORK, VALIDATION, SERVER }

sealed interface OpResult {
    data object Ok : OpResult
    data class Failed(val error: EnrollError, val detail: String? = null) : OpResult
    data object Gone : OpResult
}

/** Lifecycle hooks implemented by the Android layer (service + WorkManager). */
interface AgentLifecycle {
    fun startCollection()
    fun stopCollection()
    fun scopesChanged()
}

/** Enrolment, consent change, disconnect and the 410 wipe (API 3.1, 3.12, 3.13, 6.6). */
class AgentController(
    private val store: AgentStore,
    private val queue: QueueStore,
    private val apiFor: (server: String, pin: String?) -> CustosApi,
    private val lifecycle: AgentLifecycle,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    suspend fun policyText(server: String, pin: String?, lang: String): ApiResult<PolicyTextResponse> = apiFor(server, pin).policyText(lang)

    suspend fun enroll(
        server: String, pin: String?, code: String, deviceName: String, model: String, osVersion: String,
        hardwareId: String?, acceptedBy: String, policyVersion: String, scopes: Set<ConsentScope>,
    ): OpResult {
        val formatted = PairingCode.format(code) ?: return OpResult.Failed(EnrollError.INVALID_CODE)
        val chosen = ConsentGate.normaliseSelection(scopes)
        val req = EnrollRequest(
            pairingCode = formatted, deviceName = deviceName.take(100), model = model, osVersion = osVersion,
            agentVersion = BuildConfig.VERSION_NAME, hardwareId = hardwareId,
            consent = ConsentDto(policyVersion, acceptedBy.trim(), IsoTime.format(clock()), chosen.map { it.name }),
        )
        return when (val r = apiFor(server, pin).enroll(req)) {
            is ApiResult.Success -> {
                queue.clear()
                store.serverUrl = server
                store.spkiPin = pin
                store.deviceToken = r.value.deviceToken
                store.deviceId = r.value.deviceId
                store.disconnected = false
                store.acceptedBy = acceptedBy.trim()
                store.policyTextVersion = policyVersion
                store.localScopes = chosen
                store.heartbeatIntervalSec = r.value.heartbeatIntervalSec.coerceIn(60, 3600)
                r.value.policy?.let { store.policy = it }
                store.enrolledAt = clock()
                store.usageCursor = clock()
                lifecycle.startCollection()
                OpResult.Ok
            }
            else -> OpResult.Failed(mapError(r), (r as? ApiResult.HttpError)?.message)
        }
    }

    suspend fun changeConsent(scopes: Set<ConsentScope>, acceptedBy: String, policyVersion: String): OpResult {
        val api = currentApi() ?: return OpResult.Failed(EnrollError.SERVER, "not enrolled")
        val chosen = ConsentGate.normaliseSelection(scopes)
        return when (val r = api.putConsent(ConsentUpdateRequest(policyVersion, acceptedBy.trim(), chosen.map { it.name }))) {
            is ApiResult.Success -> {
                store.localScopes = chosen
                store.acceptedBy = acceptedBy.trim()
                store.policyTextVersion = policyVersion
                // Purge queued data of withdrawn scopes immediately.
                val forbidden = app.custos.agent.domain.ActivityType.entries.filter { !ConsentGate.allows(it, chosen) }.map { it.name }.toMutableList()
                if (ConsentScope.LOCATION !in chosen) forbidden += "LOCATION"
                queue.deleteTypes(forbidden)
                api.policy().let { p -> if (p is ApiResult.Success) store.policy = p.value }
                lifecycle.scopesChanged()
                OpResult.Ok
            }
            ApiResult.Gone -> { wipe(); OpResult.Gone }
            else -> OpResult.Failed(mapError(r), (r as? ApiResult.HttpError)?.message)
        }
    }

    /** DELETE /device. With [force] the local wipe happens even if the server is unreachable. */
    suspend fun disconnect(force: Boolean): OpResult {
        val api = currentApi()
        val r = api?.deleteDevice()
        return when {
            r == null || r is ApiResult.Success || r == ApiResult.Gone || r == ApiResult.Unauthorized || force -> { wipe(); OpResult.Gone }
            else -> OpResult.Failed(mapError(r))
        }
    }

    /** API 6.6: stop collection, wipe token and queue, show "disconnected". */
    suspend fun wipe() {
        lifecycle.stopCollection()
        queue.clear()
        store.wipe(markDisconnected = true)
    }

    fun currentApi(): CustosApi? = store.serverUrl?.takeIf { store.isEnrolled }?.let { apiFor(it, store.spkiPin) }

    companion object {
        fun mapError(r: ApiResult<*>): EnrollError = when (r) {
            is ApiResult.HttpError -> when {
                r.code == 404 -> EnrollError.UNKNOWN_CODE
                r.code == 409 && r.error == "PolicyVersionMismatch" -> EnrollError.POLICY_MISMATCH
                r.code == 409 -> EnrollError.CODE_USED_OR_EXPIRED
                r.code == 400 -> EnrollError.VALIDATION
                else -> EnrollError.SERVER
            }
            is ApiResult.RateLimited -> EnrollError.RATE_LIMITED
            is ApiResult.NetworkError -> EnrollError.NETWORK
            else -> EnrollError.SERVER
        }
    }
}
