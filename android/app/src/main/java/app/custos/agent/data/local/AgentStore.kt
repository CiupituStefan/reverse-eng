package app.custos.agent.data.local

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import app.custos.agent.data.api.CustosApi
import app.custos.agent.data.api.DevicePolicyDto
import app.custos.agent.domain.BatterySample
import app.custos.agent.domain.ConsentScope
import app.custos.agent.sync.BackoffState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * Small key-value state of the agent. The device token is stored only encrypted
 * ([TokenCipher]); everything else here is non-secret configuration/bookkeeping.
 */
class AgentStore(context: Context, private val cipher: TokenCipher) : BackoffState {
    private val prefs: SharedPreferences = context.getSharedPreferences("custos_agent", Context.MODE_PRIVATE)
    private val _changes = MutableStateFlow(0L)
    val changes: StateFlow<Long> = _changes

    private val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> _changes.value = _changes.value + 1 }

    init {
        prefs.registerOnSharedPreferenceChangeListener(listener)
    }

    var serverUrl: String?
        get() = prefs.getString(K_SERVER, null)
        set(v) = prefs.edit { putString(K_SERVER, v) }

    var spkiPin: String?
        get() = prefs.getString(K_PIN, null)
        set(v) = prefs.edit { putString(K_PIN, v) }

    var deviceId: String?
        get() = prefs.getString(K_DEVICE_ID, null)
        set(v) = prefs.edit { putString(K_DEVICE_ID, v) }

    @Volatile
    private var tokenCache: String? = null

    var deviceToken: String?
        get() = tokenCache ?: prefs.getString(K_TOKEN, null)?.let { cipher.decrypt(it) }?.also { tokenCache = it }
        set(v) {
            tokenCache = v
            prefs.edit { if (v == null) remove(K_TOKEN) else putString(K_TOKEN, cipher.encrypt(v)) }
        }

    val isEnrolled: Boolean get() = deviceId != null && prefs.contains(K_TOKEN)

    var disconnected: Boolean
        get() = prefs.getBoolean(K_DISCONNECTED, false)
        set(v) = prefs.edit { putBoolean(K_DISCONNECTED, v) }

    var acceptedBy: String
        get() = prefs.getString(K_ACCEPTED_BY, "") ?: ""
        set(v) = prefs.edit { putString(K_ACCEPTED_BY, v) }

    var policyTextVersion: String?
        get() = prefs.getString(K_POLICY_TEXT_VERSION, null)
        set(v) = prefs.edit { putString(K_POLICY_TEXT_VERSION, v) }

    var localScopes: Set<ConsentScope>
        get() = prefs.getStringSet(K_SCOPES, emptySet()).orEmpty().mapNotNull { ConsentScope.parse(it) }.toSet()
        set(v) = prefs.edit { putStringSet(K_SCOPES, v.map { it.name }.toSet()) }

    var policy: DevicePolicyDto?
        get() = prefs.getString(K_POLICY, null)?.let {
            try { CustosApi.JSON.decodeFromString(DevicePolicyDto.serializer(), it) } catch (_: Exception) { null }
        }
        set(v) = prefs.edit {
            if (v == null) remove(K_POLICY) else putString(K_POLICY, CustosApi.JSON.encodeToString(DevicePolicyDto.serializer(), v))
        }

    /** Server-side consent (policy.consentedScopes); null until the first policy is known. */
    val serverScopes: Set<ConsentScope>?
        get() = policy?.consentedScopes?.mapNotNull { ConsentScope.parse(it) }?.toSet()

    var heartbeatIntervalSec: Int
        get() = prefs.getInt(K_HB_INTERVAL, 300)
        set(v) = prefs.edit { putInt(K_HB_INTERVAL, v) }

    var lastHeartbeatAt: Long by longPref(K_LAST_HB)
    var lastSyncAt: Long by longPref(K_LAST_SYNC)
    var lastLocationAt: Long by longPref(K_LAST_LOCATION)
    var usageCursor: Long by longPref(K_USAGE_CURSOR)
    var enrolledAt: Long by longPref(K_ENROLLED_AT)
    var inventoryAt: Long by longPref(K_INVENTORY_AT)
    override var nextAttemptAtMs: Long by longPref(K_NEXT_ATTEMPT)

    override var attempt: Int
        get() = prefs.getInt(K_ATTEMPT, 0)
        set(v) = prefs.edit { putInt(K_ATTEMPT, v) }

    var inventoryHash: String?
        get() = prefs.getString(K_INVENTORY_HASH, null)
        set(v) = prefs.edit { putString(K_INVENTORY_HASH, v) }

    var lastError: String?
        get() = prefs.getString(K_LAST_ERROR, null)
        set(v) = prefs.edit { putString(K_LAST_ERROR, v) }

    var lastFlush: String?
        get() = prefs.getString(K_LAST_FLUSH, null)
        set(v) = prefs.edit { putString(K_LAST_FLUSH, v) }

    var lastBattery: BatterySample?
        get() = if (!prefs.contains(K_BAT_LEVEL)) null else BatterySample(
            prefs.getFloat(K_BAT_LEVEL, 0f).toDouble(), prefs.getBoolean(K_BAT_CHARGING, false), prefs.getLong(K_BAT_AT, 0),
        )
        set(v) = prefs.edit {
            if (v == null) { remove(K_BAT_LEVEL); remove(K_BAT_CHARGING); remove(K_BAT_AT) } else {
                putFloat(K_BAT_LEVEL, v.level.toFloat()); putBoolean(K_BAT_CHARGING, v.charging); putLong(K_BAT_AT, v.atMs)
            }
        }

    var reportedViolations: Set<String>
        get() = prefs.getStringSet(K_VIOLATIONS, emptySet()).orEmpty().toSet()
        set(v) = prefs.edit { putStringSet(K_VIOLATIONS, v) }

    /** Runtime permissions we have asked for at least once (to distinguish DENIED from NOT_REQUESTED). */
    var askedPermissions: Set<String>
        get() = prefs.getStringSet(K_ASKED, emptySet()).orEmpty().toSet()
        set(v) = prefs.edit { putStringSet(K_ASKED, v) }

    fun markAsked(vararg permissions: String) {
        askedPermissions = askedPermissions + permissions
    }

    /** Wipes every trace of the enrolment (API 6.6). Keeps only the "disconnected" marker and server URL for convenience. */
    fun wipe(markDisconnected: Boolean) {
        val server = serverUrl
        tokenCache = null
        prefs.edit(commit = true) {
            clear()
            putBoolean(K_DISCONNECTED, markDisconnected)
            server?.let { putString(K_SERVER, it) }
        }
        cipher.deleteKey()
    }

    private fun longPref(key: String) = object : kotlin.properties.ReadWriteProperty<Any, Long> {
        override fun getValue(thisRef: Any, property: kotlin.reflect.KProperty<*>): Long = prefs.getLong(key, 0L)
        override fun setValue(thisRef: Any, property: kotlin.reflect.KProperty<*>, value: Long) = prefs.edit { putLong(key, value) }
    }

    private companion object {
        const val K_SERVER = "server_url"
        const val K_PIN = "spki_pin"
        const val K_DEVICE_ID = "device_id"
        const val K_TOKEN = "device_token_enc"
        const val K_DISCONNECTED = "disconnected"
        const val K_ACCEPTED_BY = "accepted_by"
        const val K_POLICY_TEXT_VERSION = "policy_text_version"
        const val K_SCOPES = "local_scopes"
        const val K_POLICY = "policy_json"
        const val K_HB_INTERVAL = "heartbeat_interval"
        const val K_LAST_HB = "last_heartbeat"
        const val K_LAST_SYNC = "last_sync"
        const val K_LAST_LOCATION = "last_location"
        const val K_USAGE_CURSOR = "usage_cursor"
        const val K_ENROLLED_AT = "enrolled_at"
        const val K_INVENTORY_AT = "inventory_at"
        const val K_INVENTORY_HASH = "inventory_hash"
        const val K_NEXT_ATTEMPT = "backoff_next"
        const val K_ATTEMPT = "backoff_attempt"
        const val K_LAST_ERROR = "last_error"
        const val K_LAST_FLUSH = "last_flush"
        const val K_BAT_LEVEL = "bat_level"
        const val K_BAT_CHARGING = "bat_charging"
        const val K_BAT_AT = "bat_at"
        const val K_VIOLATIONS = "reported_violations"
        const val K_ASKED = "asked_permissions"
    }
}
