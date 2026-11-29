package app.custos.agent.data.api

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

// DTOs mirror docs/API_DOCUMENTATION.md section 3 exactly. Unknown response fields are ignored.

@Serializable
data class ConsentDto(
    val policyVersion: String,
    val acceptedBy: String,
    val acceptedAt: String,
    val scopes: List<String>,
)

@Serializable
data class EnrollRequest(
    val pairingCode: String,
    val platform: String = "ANDROID",
    val deviceName: String,
    val model: String,
    val osVersion: String,
    val agentVersion: String,
    val hardwareId: String? = null,
    val consent: ConsentDto,
)

@Serializable
data class EnrollResponse(
    val deviceId: String,
    val deviceToken: String,
    val heartbeatIntervalSec: Int = 300,
    val policy: DevicePolicyDto? = null,
)

@Serializable
data class PolicyScopeText(val scope: String, val title: String = "", val description: String = "")

@Serializable
data class PolicyTextResponse(
    val policyVersion: String,
    val language: String = "ro",
    val title: String = "",
    val body: String = "",
    val scopes: List<PolicyScopeText> = emptyList(),
)

@Serializable
data class BatteryDto(val level: Double, val charging: Boolean)

@Serializable
data class PermissionDto(val name: String, val state: String)

@Serializable
data class HeartbeatRequest(
    val agentVersion: String,
    val osVersion: String,
    val battery: BatteryDto?,
    val network: String,
    val permissions: List<PermissionDto>,
)

@Serializable
data class HeartbeatResponse(
    val serverTime: String? = null,
    val pendingCommands: Int = 0,
    val policyVersion: Int? = null,
    val heartbeatIntervalSec: Int? = null,
)

@Serializable
data class EventDto(
    val clientEventId: String,
    val type: String,
    val occurredAt: String,
    val endedAt: String? = null,
    val data: JsonObject,
)

@Serializable
data class EventsRequest(val events: List<EventDto>)

@Serializable
data class EventsResponse(val accepted: Int = 0, val duplicates: Int = 0)

@Serializable
data class LocationDto(
    val clientEventId: String,
    val latitude: Double,
    val longitude: Double,
    val accuracyM: Double? = null,
    val altitudeM: Double? = null,
    val speedMps: Double? = null,
    val recordedAt: String,
    val source: String,
)

@Serializable
data class LocationsRequest(val locations: List<LocationDto>)

@Serializable
data class GeofenceTransitionDto(val geofenceId: String, val transition: String)

@Serializable
data class LocationsResponse(
    val accepted: Int = 0,
    val duplicates: Int = 0,
    val geofenceTransitions: List<GeofenceTransitionDto> = emptyList(),
)

@Serializable
data class GeofenceDto(val id: String, val name: String = "", val latitude: Double, val longitude: Double, val radiusM: Double)

@Serializable
data class AppLimitDto(val packageName: String, val dailyMinutes: Int)

@Serializable
data class DowntimeDto(val enabled: Boolean = false, val start: String? = null, val end: String? = null, val timezone: String? = null)

@Serializable
data class DevicePolicyDto(
    val version: Int = 0,
    val heartbeatIntervalSec: Int = 300,
    val locationIntervalSec: Int = 900,
    val consentedScopes: List<String> = emptyList(),
    val geofences: List<GeofenceDto> = emptyList(),
    val appLimits: List<AppLimitDto> = emptyList(),
    val blockedApps: List<String> = emptyList(),
    val downtime: DowntimeDto? = null,
    // Windows-only fields (watchedFolders, screenshotOnDemand) are ignored by this agent.
)

@Serializable
data class CommandDto(
    val id: String,
    val type: String,
    val payload: JsonObject = JsonObject(emptyMap()),
    val createdAt: String? = null,
    val expiresAt: String? = null,
)

@Serializable
data class CommandsResponse(val commands: List<CommandDto> = emptyList())

@Serializable
data class CommandResultRequest(val status: String, val message: String? = null, val data: JsonObject? = null)

@Serializable
data class ApplicationDto(val packageName: String, val appName: String? = null, val version: String? = null, val isSystem: Boolean = false)

@Serializable
data class ApplicationsRequest(val applications: List<ApplicationDto>)

@Serializable
data class ApplicationsResponse(val count: Int = 0, val added: Int = 0, val removed: Int = 0)

@Serializable
data class PushTokenRequest(val provider: String, val token: String)

@Serializable
data class ConsentUpdateRequest(val policyVersion: String, val acceptedBy: String, val scopes: List<String>)

@Serializable
data class HealthResponse(val status: String = "", val version: String? = null)

@Serializable
data class ErrorBody(
    val statusCode: Int? = null,
    val error: String? = null,
    val message: JsonElement? = null,
    val details: List<JsonElement>? = null,
)
