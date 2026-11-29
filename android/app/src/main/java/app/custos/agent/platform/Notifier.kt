package app.custos.agent.platform

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.custos.agent.R
import app.custos.agent.domain.ConsentScope
import app.custos.agent.ui.MainActivity

/** All user-visible notifications. Nothing here is ever hidden or silent-by-trickery. */
class Notifier(private val context: Context) {

    fun createChannels() {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(
            NotificationChannel(CH_MONITORING, context.getString(R.string.channel_monitoring), NotificationManager.IMPORTANCE_LOW).apply {
                description = context.getString(R.string.channel_monitoring_desc)
                setShowBadge(false)
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_MESSAGES, context.getString(R.string.channel_messages), NotificationManager.IMPORTANCE_HIGH),
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_ALERTS, context.getString(R.string.channel_alerts), NotificationManager.IMPORTANCE_DEFAULT),
        )
    }

    private fun openApp(): PendingIntent = PendingIntent.getActivity(
        context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    fun scopeLabel(scope: ConsentScope): String = context.getString(
        when (scope) {
            ConsentScope.DEVICE_INFO -> R.string.scope_device_info
            ConsentScope.APP_USAGE -> R.string.scope_app_usage
            ConsentScope.APP_INVENTORY -> R.string.scope_app_inventory
            ConsentScope.LOCATION -> R.string.scope_location
            ConsentScope.PARENTAL_CONTROLS -> R.string.scope_parental_controls
            else -> R.string.scope_other
        },
    )

    /** The persistent foreground-service notification: "Custos monitorizează: …" with every active scope. */
    fun monitoringNotification(scopes: Set<ConsentScope>): Notification {
        val list = scopes.sortedBy { it.ordinal }.joinToString(", ") { scopeLabel(it) }
        val text = context.getString(R.string.monitoring_notification, list)
        return NotificationCompat.Builder(context, CH_MONITORING)
            .setSmallIcon(R.drawable.ic_stat_custos)
            .setContentTitle(context.getString(R.string.app_name))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setOngoing(true)
            .setContentIntent(openApp())
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    fun showMessage(id: Int, title: String, body: String) = post(id, CH_MESSAGES, title, body)

    fun showAlert(id: Int, title: String, body: String) = post(id, CH_ALERTS, title, body)

    private fun post(id: Int, channel: String, title: String, body: String) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
            android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU
        ) return
        val n = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_stat_custos)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(openApp())
            .build()
        NotificationManagerCompat.from(context).notify(id, n)
    }

    companion object {
        const val CH_MONITORING = "monitoring"
        const val CH_MESSAGES = "messages"
        const val CH_ALERTS = "alerts"
        const val ID_MONITORING = 1
    }
}
