package app.custos.agent.sync

import app.custos.agent.data.api.CommandDto
import app.custos.agent.domain.CommandType
import app.custos.agent.domain.ConsentScope
import app.custos.agent.domain.IsoTime
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/** Pure decision of what to do with a server command (API 3.7). */
sealed interface CommandAction {
    data object SyncNow : CommandAction
    data object LocateNow : CommandAction
    data object RefreshPolicy : CommandAction
    data class ShowMessage(val title: String, val body: String) : CommandAction
    /** Report FAILED with [reason] without doing anything. */
    data class Reject(val reason: String) : CommandAction
}

object CommandRouter {
    fun route(cmd: CommandDto, scopes: Set<ConsentScope>, locationPermission: Boolean, nowMs: Long): CommandAction {
        val expires = IsoTime.parseOrNull(cmd.expiresAt)
        if (expires != null && expires < nowMs) return CommandAction.Reject("expired")
        return when (CommandType.entries.firstOrNull { it.name == cmd.type }) {
            CommandType.SYNC_NOW -> CommandAction.SyncNow
            CommandType.REFRESH_POLICY -> CommandAction.RefreshPolicy
            CommandType.LOCATE_NOW -> when {
                ConsentScope.LOCATION !in scopes -> CommandAction.Reject("LOCATION scope not consented on this device")
                !locationPermission -> CommandAction.Reject("Location permission not granted by the device user")
                else -> CommandAction.LocateNow
            }
            CommandType.SHOW_MESSAGE -> {
                val title = (cmd.payload["title"] as? JsonPrimitive)?.contentOrNull.orEmpty().take(200)
                val body = (cmd.payload["body"] as? JsonPrimitive)?.contentOrNull.orEmpty().take(2000)
                if (title.isBlank() && body.isBlank()) CommandAction.Reject("empty message") else CommandAction.ShowMessage(title, body)
            }
            CommandType.CAPTURE_SCREENSHOT -> CommandAction.Reject("Screenshots are not supported by the Android agent")
            null -> CommandAction.Reject("Unknown command type ${cmd.type}")
        }
    }
}
