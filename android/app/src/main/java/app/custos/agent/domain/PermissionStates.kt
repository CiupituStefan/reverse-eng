package app.custos.agent.domain

/** Maps raw platform answers into the API's PermissionState vocabulary (pure, testable). */
object PermissionStates {
    /**
     * @param applicable false when the permission does not exist on this API level / device
     * @param granted current grant status
     * @param everRequested whether the app has asked before (to tell DENIED from NOT_REQUESTED)
     * @param policyRestricted e.g. blocked by an MDM / app-ops "ignore" mode
     */
    fun of(applicable: Boolean, granted: Boolean, everRequested: Boolean, policyRestricted: Boolean = false): PermissionState = when {
        !applicable -> PermissionState.UNAVAILABLE
        granted -> PermissionState.GRANTED
        policyRestricted -> PermissionState.RESTRICTED
        everRequested -> PermissionState.DENIED
        else -> PermissionState.NOT_REQUESTED
    }

    /** Heartbeat cap: max 64 entries, names <= 100 chars. */
    fun <T> capForHeartbeat(entries: List<Pair<String, T>>): List<Pair<String, T>> =
        entries.filter { it.first.isNotBlank() }.map { it.first.take(100) to it.second }.distinctBy { it.first }.take(64)
}
