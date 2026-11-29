package app.custos.agent.service

import android.app.ForegroundServiceStartNotAllowedException
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleService
import androidx.lifecycle.lifecycleScope
import app.custos.agent.container
import app.custos.agent.domain.ConsentScope
import app.custos.agent.platform.Notifier
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * The visible part of the agent: a foreground service whose persistent notification reads
 * "Custos monitorizează: …" with every active scope, and which runs a sync cycle every
 * heartbeat interval. Type `specialUse` (transparent monitoring indicator) is always declared;
 * `location` is added only when LOCATION is consented and the location permission is granted
 * (and, when started from the background, ACCESS_BACKGROUND_LOCATION is granted, as required
 * by Android 14+ for location FGS started from BOOT_COMPLETED).
 */
class MonitoringService : LifecycleService() {
    private var loop: Job? = null
    private var announced = false

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        val c = container
        if (!c.store.isEnrolled || c.store.disconnected) {
            stopSelf()
            return START_NOT_STICKY
        }
        val fromUi = intent?.getBooleanExtra(EXTRA_FROM_UI, false) ?: false
        val scopes = c.engine.effectiveScopes()
        val notification = c.notifier.monitoringNotification(scopes)
        try {
            ServiceCompat.startForeground(this, Notifier.ID_MONITORING, notification, serviceTypes(scopes, fromUi))
        } catch (e: Exception) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && e is ForegroundServiceStartNotAllowedException) {
                Log.w(TAG, "FGS start not allowed now; WorkManager keeps syncing", e)
                stopSelf()
                return START_NOT_STICKY
            }
            // Location type refused (permission revoked meanwhile): retry with the base type only.
            ServiceCompat.startForeground(this, Notifier.ID_MONITORING, notification, baseType())
        }
        if (!announced) {
            announced = true
            lifecycleScope.launch { c.engine.recordAgentEvent("STARTED") }
        }
        if (loop?.isActive != true) {
            loop = lifecycleScope.launch {
                while (isActive) {
                    c.engine.runCycle(reason = "service")
                    if (!c.store.isEnrolled || c.store.disconnected) { stopSelf(); break }
                    delay(c.store.heartbeatIntervalSec.coerceIn(60, 3600) * 1000L)
                }
            }
        }
        return START_STICKY
    }

    private fun baseType(): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0

    private fun serviceTypes(scopes: Set<ConsentScope>, fromUi: Boolean): Int {
        val p = container.permissions
        val location = ConsentScope.LOCATION in scopes && p.hasFineOrCoarseLocation() && (fromUi || p.hasBackgroundLocation())
        var t = baseType()
        if (location && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) t = t or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
        return t
    }

    companion object {
        private const val TAG = "CustosService"
        private const val EXTRA_FROM_UI = "from_ui"

        fun start(context: Context, fromUi: Boolean) {
            try {
                ContextCompat.startForegroundService(context, Intent(context, MonitoringService::class.java).putExtra(EXTRA_FROM_UI, fromUi))
            } catch (e: Exception) {
                Log.w(TAG, "could not start service", e) // background start restrictions; WorkManager still runs
            }
        }

        /** Re-posts the notification with the current scope list (consent/policy change). */
        fun refresh(context: Context) = start(context, fromUi = true)

        // Lint's ImplicitSamInstance check misfires on Context.stopService(Intent): Intent is not a SAM type.
        @android.annotation.SuppressLint("ImplicitSamInstance")
        fun stop(context: Context) {
            context.stopService(Intent(context, MonitoringService::class.java))
        }
    }
}
