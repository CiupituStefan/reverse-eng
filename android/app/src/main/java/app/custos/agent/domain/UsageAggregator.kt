package app.custos.agent.domain

/** Platform-neutral copy of the relevant `UsageEvents.Event` fields. */
data class RawUsageEvent(
    val packageName: String,
    val className: String?,
    val timestampMs: Long,
    val kind: Kind,
) {
    enum class Kind {
        /** ACTIVITY_RESUMED / MOVE_TO_FOREGROUND (1) */
        RESUMED,
        /** ACTIVITY_PAUSED / MOVE_TO_BACKGROUND (2), ACTIVITY_STOPPED (23) */
        PAUSED,
        /** SCREEN_NON_INTERACTIVE (16), KEYGUARD_SHOWN (17), DEVICE_SHUTDOWN (26): ends everything */
        END_ALL,
        OTHER,
    }

    companion object {
        // Constants mirrored from android.app.usage.UsageEvents.Event so this stays JVM-testable.
        const val ACTIVITY_RESUMED = 1
        const val ACTIVITY_PAUSED = 2
        const val SCREEN_NON_INTERACTIVE = 16
        const val KEYGUARD_SHOWN = 17
        const val ACTIVITY_STOPPED = 23
        const val DEVICE_SHUTDOWN = 26

        fun kindOf(eventType: Int): Kind = when (eventType) {
            ACTIVITY_RESUMED -> Kind.RESUMED
            ACTIVITY_PAUSED, ACTIVITY_STOPPED -> Kind.PAUSED
            SCREEN_NON_INTERACTIVE, KEYGUARD_SHOWN, DEVICE_SHUTDOWN -> Kind.END_ALL
            else -> Kind.OTHER
        }
    }
}

data class UsageSession(val packageName: String, val startMs: Long, val endMs: Long) {
    val durationSec: Long get() = (endMs - startMs).coerceAtLeast(0) / 1000
}

data class UsageAggregation(
    /** Sessions that ended inside the window (safe to upload). */
    val completed: List<UsageSession>,
    /** Sessions still in the foreground at window end, clipped to window end. */
    val open: List<UsageSession>,
) {
    /**
     * Where the next collection run should start querying: the start of the earliest open
     * session (so that session is re-derived and emitted once it completes), otherwise [windowEnd].
     */
    fun nextCursor(windowEnd: Long): Long = open.minOfOrNull { it.startMs } ?: windowEnd

    /** Total foreground seconds per package (completed + open). */
    fun totalsByPackage(): Map<String, Long> =
        (completed + open).groupBy { it.packageName }.mapValues { (_, s) -> s.sumOf { it.endMs - it.startMs } / 1000 }
}

/**
 * Turns a UsageStatsManager.queryEvents() stream into foreground sessions.
 *
 * Tracking is per package with a set of resumed activity classes, so multi-activity apps and
 * split-screen (several resumed apps at once, Android 10+) are handled. A package whose first
 * event in the window is a pause is assumed to have been in the foreground since [windowStart].
 * Consecutive sessions of the same package separated by <= [mergeGapMs] are merged
 * (activity transitions inside one app).
 */
class UsageAggregator(
    private val mergeGapMs: Long = 3_000,
    private val ignoredPackages: Set<String> = emptySet(),
) {
    fun aggregate(events: List<RawUsageEvent>, windowStart: Long, windowEnd: Long): UsageAggregation {
        val sorted = events.filter { it.timestampMs in windowStart..windowEnd }.sortedBy { it.timestampMs }
        val resumed = HashMap<String, MutableSet<String>>()
        val openSince = HashMap<String, Long>()
        val seen = HashSet<String>()
        val sessions = ArrayList<UsageSession>()

        fun close(pkg: String, at: Long) {
            val start = openSince.remove(pkg) ?: return
            resumed.remove(pkg)
            if (at > start) sessions += UsageSession(pkg, start, at)
        }

        for (e in sorted) {
            if (e.packageName in ignoredPackages && e.kind != RawUsageEvent.Kind.END_ALL) continue
            val cls = e.className ?: ""
            when (e.kind) {
                RawUsageEvent.Kind.RESUMED -> {
                    seen += e.packageName
                    resumed.getOrPut(e.packageName) { HashSet() } += cls
                    openSince.putIfAbsent(e.packageName, e.timestampMs)
                }
                RawUsageEvent.Kind.PAUSED -> {
                    val firstSighting = seen.add(e.packageName)
                    if (firstSighting && e.packageName !in openSince) {
                        // Was already foreground when the window began.
                        if (e.timestampMs > windowStart) sessions += UsageSession(e.packageName, windowStart, e.timestampMs)
                        continue
                    }
                    val set = resumed[e.packageName] ?: continue
                    set -= cls
                    if (set.isEmpty()) close(e.packageName, e.timestampMs)
                }
                RawUsageEvent.Kind.END_ALL -> openSince.keys.toList().forEach { close(it, e.timestampMs) }
                RawUsageEvent.Kind.OTHER -> Unit
            }
        }
        val open = openSince.map { (pkg, start) -> UsageSession(pkg, start, windowEnd) }.filter { it.endMs > it.startMs }
        return UsageAggregation(merge(sessions), open.sortedBy { it.startMs })
    }

    private fun merge(sessions: List<UsageSession>): List<UsageSession> {
        val out = ArrayList<UsageSession>()
        for ((_, list) in sessions.groupBy { it.packageName }) {
            var cur: UsageSession? = null
            for (s in list.sortedBy { it.startMs }) {
                cur = when {
                    cur == null -> s
                    s.startMs - cur.endMs <= mergeGapMs -> cur.copy(endMs = maxOf(cur.endMs, s.endMs))
                    else -> { out += cur; s }
                }
            }
            cur?.let { out += it }
        }
        return out.sortedWith(compareBy({ it.startMs }, { it.packageName }))
    }

    companion object {
        /** Stable clientEventId for a usage session so re-derivation after a cursor rewind is idempotent. */
        fun clientEventId(s: UsageSession): String = DeterministicIds.fromKey("APP_USAGE|${s.packageName}|${s.startMs}")
    }
}
