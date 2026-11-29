package app.custos.agent.domain

import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

data class Geofence(val id: String, val name: String, val latitude: Double, val longitude: Double, val radiusM: Double)

data class GeofenceChange(val geofenceId: String, val transition: GeofenceTransition)

/**
 * Local geofence evaluation helper. NOTE: the server already evaluates geofences on location
 * ingest (API 3.5), so the agent does NOT upload GEOFENCE events by default (that would double
 * notifications). This helper is used for on-device display and is ready for a future mode.
 *
 * A small hysteresis avoids flapping on the border: to EXIT you must be farther than
 * radius + hysteresis; to ENTER you must be within radius. Fixes with accuracy worse than
 * [maxAccuracyM] are ignored. Unknown previous state + inside => ENTER, unknown + outside => no event.
 */
class GeofenceEvaluator(private val hysteresisM: Double = 20.0, private val maxAccuracyM: Double = 200.0) {

    fun evaluate(
        fences: List<Geofence>,
        lat: Double,
        lng: Double,
        accuracyM: Double?,
        previouslyInside: Map<String, Boolean>,
    ): Pair<List<GeofenceChange>, Map<String, Boolean>> {
        if (accuracyM != null && accuracyM > maxAccuracyM) return emptyList<GeofenceChange>() to previouslyInside
        val changes = ArrayList<GeofenceChange>()
        val state = HashMap<String, Boolean>()
        for (f in fences) {
            val d = distanceM(lat, lng, f.latitude, f.longitude)
            val prev = previouslyInside[f.id]
            val inside = when (prev) {
                true -> d <= f.radiusM + hysteresisM
                false, null -> d <= f.radiusM
            }
            if (prev != inside && !(prev == null && !inside)) {
                changes += GeofenceChange(f.id, if (inside) GeofenceTransition.ENTER else GeofenceTransition.EXIT)
            }
            state[f.id] = inside
        }
        return changes to state
    }

    companion object {
        private const val EARTH_RADIUS_M = 6_371_008.8

        /** Haversine great-circle distance in metres. */
        fun distanceM(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
            val dLat = Math.toRadians(lat2 - lat1)
            val dLng = Math.toRadians(lng2 - lng1)
            val a = sin(dLat / 2).pow(2) + cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLng / 2).pow(2)
            return 2 * EARTH_RADIUS_M * asin(sqrt(a.coerceIn(0.0, 1.0)))
        }
    }
}
