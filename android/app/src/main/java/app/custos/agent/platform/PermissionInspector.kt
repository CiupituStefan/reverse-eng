package app.custos.agent.platform

import android.Manifest
import android.app.AppOpsManager
import android.content.Context
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Build
import android.os.PowerManager
import android.os.Process
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import app.custos.agent.domain.PermissionState
import app.custos.agent.domain.PermissionStates

/** Reads (never requests) the state of every permission/setting the agent depends on. */
class PermissionInspector(private val context: Context, private val asked: () -> Set<String>) {

    fun granted(permission: String): Boolean =
        ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

    fun hasUsageAccess(): Boolean {
        val ops = context.getSystemService(AppOpsManager::class.java) ?: return false
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
        } else {
            @Suppress("DEPRECATION")
            ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
        }
        return if (mode == AppOpsManager.MODE_DEFAULT) granted(Manifest.permission.PACKAGE_USAGE_STATS) else mode == AppOpsManager.MODE_ALLOWED
    }

    fun hasFineOrCoarseLocation(): Boolean =
        granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION)

    fun hasBackgroundLocation(): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION) else hasFineOrCoarseLocation()

    fun notificationsAllowed(): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled() &&
        (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || granted(Manifest.permission.POST_NOTIFICATIONS))

    fun locationServicesOn(): Boolean =
        context.getSystemService(LocationManager::class.java)?.let { LocationManagerCompat.isLocationEnabled(it) } ?: false

    fun ignoringBatteryOptimizations(): Boolean =
        context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) ?: false

    private fun runtime(permission: String, minSdk: Int = 1): PermissionState = PermissionStates.of(
        applicable = Build.VERSION.SDK_INT >= minSdk,
        granted = Build.VERSION.SDK_INT >= minSdk && granted(permission),
        everRequested = permission in asked(),
    )

    private fun toggle(on: Boolean): PermissionState = if (on) PermissionState.GRANTED else PermissionState.DENIED

    /** Snapshot for the heartbeat (API 3.3). Names are Android permission/setting names. */
    fun snapshot(): List<Pair<String, PermissionState>> = PermissionStates.capForHeartbeat(
        listOf(
            "PACKAGE_USAGE_STATS" to PermissionStates.of(true, hasUsageAccess(), USAGE_ACCESS_KEY in asked()),
            "ACCESS_FINE_LOCATION" to runtime(Manifest.permission.ACCESS_FINE_LOCATION),
            "ACCESS_COARSE_LOCATION" to runtime(Manifest.permission.ACCESS_COARSE_LOCATION),
            "ACCESS_BACKGROUND_LOCATION" to if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                runtime(Manifest.permission.ACCESS_BACKGROUND_LOCATION, Build.VERSION_CODES.Q)
            } else toggle(hasFineOrCoarseLocation()),
            "POST_NOTIFICATIONS" to if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                runtime(Manifest.permission.POST_NOTIFICATIONS, Build.VERSION_CODES.TIRAMISU)
            } else toggle(notificationsAllowed()),
            "LOCATION_SERVICES_ENABLED" to toggle(locationServicesOn()),
            "IGNORE_BATTERY_OPTIMIZATIONS" to toggle(ignoringBatteryOptimizations()),
        ),
    )

    companion object {
        /** Pseudo-permission key recorded when the user was sent to the Usage Access settings page. */
        const val USAGE_ACCESS_KEY = "USAGE_ACCESS_SETTINGS_OPENED"
    }
}
