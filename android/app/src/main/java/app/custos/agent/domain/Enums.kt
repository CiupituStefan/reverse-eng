package app.custos.agent.domain

/** Consent scopes from API section 2. Only a subset is collectable on Android (see [AndroidScopes]). */
enum class ConsentScope {
    DEVICE_INFO, APP_USAGE, APP_INVENTORY, LOCATION, WEB_HISTORY, SESSIONS, USB, PRINT, FILES,
    NETWORK, SCREENSHOTS, PARENTAL_CONTROLS;

    companion object {
        fun parse(raw: String): ConsentScope? = entries.firstOrNull { it.name == raw }
    }
}

enum class ActivityType {
    APP_USAGE, APP_INSTALLED, APP_REMOVED, SESSION, USB, PRINT, FILE, NETWORK, WEB_VISIT,
    BATTERY, GEOFENCE, POLICY_VIOLATION, AGENT;

    companion object {
        fun parse(raw: String): ActivityType? = entries.firstOrNull { it.name == raw }
    }
}

enum class PermissionState { GRANTED, DENIED, NOT_REQUESTED, RESTRICTED, UNAVAILABLE }

enum class NetworkType { WIFI, CELLULAR, ETHERNET, OFFLINE, UNKNOWN }

enum class CommandType { SYNC_NOW, LOCATE_NOW, CAPTURE_SCREENSHOT, REFRESH_POLICY, SHOW_MESSAGE }

enum class LocationSource { GPS, NETWORK, FUSED, MANUAL }

enum class GeofenceTransition { ENTER, EXIT }

enum class ViolationRule { APP_BLOCKED, LIMIT_REACHED, DOWNTIME }

/** Scopes the Android agent can actually collect (and therefore offers in the consent UI). */
object AndroidScopes {
    /**
     * WEB_HISTORY is intentionally absent: since Android 6 there is no official API that lets a
     * third-party app read browser history. SESSIONS/USB/PRINT/FILES/NETWORK/SCREENSHOTS are
     * Windows-only per the API contract.
     */
    val supported: List<ConsentScope> = listOf(
        ConsentScope.DEVICE_INFO,
        ConsentScope.APP_USAGE,
        ConsentScope.APP_INVENTORY,
        ConsentScope.LOCATION,
        ConsentScope.PARENTAL_CONTROLS,
    )

    val mandatory: Set<ConsentScope> = setOf(ConsentScope.DEVICE_INFO)
}
