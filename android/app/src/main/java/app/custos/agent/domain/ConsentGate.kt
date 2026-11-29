package app.custos.agent.domain

/**
 * Consent gating per the ActivityType -> ConsentScope table in API section 2.
 * Collectors must ask [allows] BEFORE collecting; the uploader re-checks before sending.
 */
object ConsentGate {
    fun requiredScope(type: ActivityType): ConsentScope = when (type) {
        ActivityType.APP_USAGE -> ConsentScope.APP_USAGE
        ActivityType.APP_INSTALLED, ActivityType.APP_REMOVED -> ConsentScope.APP_INVENTORY
        ActivityType.SESSION -> ConsentScope.SESSIONS
        ActivityType.USB -> ConsentScope.USB
        ActivityType.PRINT -> ConsentScope.PRINT
        ActivityType.FILE -> ConsentScope.FILES
        ActivityType.NETWORK -> ConsentScope.NETWORK
        ActivityType.WEB_VISIT -> ConsentScope.WEB_HISTORY
        ActivityType.BATTERY, ActivityType.AGENT -> ConsentScope.DEVICE_INFO
        ActivityType.GEOFENCE -> ConsentScope.LOCATION
        ActivityType.POLICY_VIOLATION -> ConsentScope.PARENTAL_CONTROLS
    }

    fun allows(type: ActivityType, scopes: Set<ConsentScope>): Boolean = requiredScope(type) in scopes

    /** Types in [types] that are NOT covered by [scopes]. */
    fun missing(types: Collection<ActivityType>, scopes: Set<ConsentScope>): Set<ActivityType> =
        types.filterTo(LinkedHashSet()) { !allows(it, scopes) }

    /**
     * Effective scopes = what the device user accepted locally intersected with what the server
     * says is active (`consentedScopes` from the policy). If the server value is unknown (null),
     * the local consent is used. DEVICE_INFO is always required for the agent to run at all.
     */
    fun effective(local: Set<ConsentScope>, server: Set<ConsentScope>?): Set<ConsentScope> {
        val base = if (server == null) local else local.intersect(server)
        return base.intersect(AndroidScopes.supported.toSet())
    }

    /** Validates a consent selection before it is sent (enroll / PUT /device/consent). */
    fun normaliseSelection(selected: Set<ConsentScope>): Set<ConsentScope> =
        (selected.intersect(AndroidScopes.supported.toSet()) + AndroidScopes.mandatory)
}
