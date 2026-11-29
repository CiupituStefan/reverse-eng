package app.custos.agent.domain

data class BatterySample(val level: Double, val charging: Boolean, val atMs: Long)

/**
 * Decides when a BATTERY activity event is worth uploading (the heartbeat already carries the
 * current battery; events are for history). Emits on charging change, a >= [stepDelta] level
 * change, crossing the low threshold, or after [maxSilenceMs].
 */
class BatteryEventPolicy(
    private val stepDelta: Double = 0.05,
    private val lowThreshold: Double = 0.15,
    private val maxSilenceMs: Long = 60 * 60_000,
) {
    fun shouldEmit(last: BatterySample?, current: BatterySample): Boolean {
        if (last == null) return true
        if (last.charging != current.charging) return true
        if (kotlin.math.abs(last.level - current.level) >= stepDelta - 1e-9) return true
        if ((last.level > lowThreshold) != (current.level > lowThreshold)) return true
        return current.atMs - last.atMs >= maxSilenceMs
    }
}
