package app.custos.agent.sync

/**
 * Push is optional (API 3.11): it only wakes the agent to fetch commands; commands are also
 * fetched on every heartbeat. The default build ships [NoopPushTokenProvider]. An FCM
 * implementation needs the Firebase SDK plus a project-specific google-services.json, which
 * a self-hosted deployment must supply itself — see README "Push (FCM)".
 */
interface PushTokenProvider {
    /** "FCM" or "APNS" per API 3.11. */
    val provider: String
    suspend fun currentToken(): String?
}

object NoopPushTokenProvider : PushTokenProvider {
    override val provider: String = "FCM"
    override suspend fun currentToken(): String? = null
}
