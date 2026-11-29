package app.custos.agent.platform

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import android.os.Looper
import app.custos.agent.domain.LocationSource
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.Executors
import kotlin.coroutines.resume

data class Fix(val lat: Double, val lng: Double, val accuracyM: Double?, val altitudeM: Double?, val speedMps: Double?, val atMs: Long, val source: LocationSource)

/**
 * LOCATION scope via the platform [LocationManager] (no Google Play services dependency, so it
 * also works on de-Googled devices; on Android 12+ the platform "fused" provider is used when
 * present). Callers must check the permission first ([PermissionInspector.hasFineOrCoarseLocation]).
 */
class LocationCollector(private val context: Context) {
    private val lm: LocationManager? = context.getSystemService(LocationManager::class.java)

    private fun provider(): String? {
        val m = lm ?: return null
        val enabled = m.getProviders(true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && LocationManager.FUSED_PROVIDER in enabled) return LocationManager.FUSED_PROVIDER
        if (LocationManager.GPS_PROVIDER in enabled) return LocationManager.GPS_PROVIDER
        if (LocationManager.NETWORK_PROVIDER in enabled) return LocationManager.NETWORK_PROVIDER
        return null
    }

    @SuppressLint("MissingPermission") // permission checked by the caller (SyncEngine / CommandExecutor)
    suspend fun currentFix(timeoutMs: Long = 60_000): Fix? {
        val m = lm ?: return null
        val p = provider() ?: return null
        val loc: Location? = withTimeoutOrNull(timeoutMs) {
            suspendCancellableCoroutine { cont ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    val signal = CancellationSignal()
                    val exec = Executors.newSingleThreadExecutor()
                    cont.invokeOnCancellation { signal.cancel(); exec.shutdown() }
                    m.getCurrentLocation(p, signal, exec) { l -> exec.shutdown(); if (cont.isActive) cont.resume(l) }
                } else {
                    val listener = object : LocationListener {
                        override fun onLocationChanged(location: Location) { if (cont.isActive) cont.resume(location) }
                        @Deprecated("Deprecated in Java")
                        override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) = Unit
                        override fun onProviderEnabled(provider: String) = Unit
                        override fun onProviderDisabled(provider: String) = Unit
                    }
                    cont.invokeOnCancellation { m.removeUpdates(listener) }
                    @Suppress("DEPRECATION")
                    m.requestSingleUpdate(p, listener, Looper.getMainLooper())
                }
            }
        } ?: m.getLastKnownLocation(p)?.takeIf { System.currentTimeMillis() - it.time < 5 * 60_000 }
        return loc?.toFix()
    }

    private fun Location.toFix() = Fix(
        lat = latitude,
        lng = longitude,
        accuracyM = if (hasAccuracy()) accuracy.toDouble() else null,
        altitudeM = if (hasAltitude()) altitude else null,
        speedMps = if (hasSpeed()) speed.toDouble() else null,
        atMs = time,
        source = when (provider) {
            LocationManager.GPS_PROVIDER -> LocationSource.GPS
            LocationManager.NETWORK_PROVIDER -> LocationSource.NETWORK
            else -> LocationSource.FUSED
        },
    )
}
