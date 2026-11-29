package app.custos.agent.platform

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import app.custos.agent.domain.NetworkType

data class BatteryInfo(val level: Double, val charging: Boolean)

/** DEVICE_INFO scope: model, OS, battery, connectivity type. No identifiers beyond a hashed install id. */
class DeviceInfoCollector(private val context: Context) {
    val osVersion: String get() = "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})"

    val model: String
        get() {
            val m = Build.MODEL.orEmpty()
            val man = Build.MANUFACTURER.orEmpty().replaceFirstChar { it.uppercase() }
            return if (m.startsWith(man, ignoreCase = true)) m else "$man $m".trim()
        }

    fun battery(): BatteryInfo? {
        val i: Intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return null
        val level = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = i.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        if (level < 0 || scale <= 0) return null
        val status = i.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
        return BatteryInfo((level.toDouble() / scale).coerceIn(0.0, 1.0), charging)
    }

    fun network(): NetworkType {
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return NetworkType.UNKNOWN
        val caps = cm.getNetworkCapabilities(cm.activeNetwork ?: return NetworkType.OFFLINE) ?: return NetworkType.OFFLINE
        return when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> NetworkType.WIFI
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> NetworkType.CELLULAR
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> NetworkType.ETHERNET
            else -> NetworkType.UNKNOWN
        }
    }
}
