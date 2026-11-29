package app.custos.agent.domain

import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime

data class DowntimeWindow(val start: LocalTime, val end: LocalTime, val zone: ZoneId) {
    /** True if [instantMs] falls inside the window (window may cross midnight, e.g. 22:00-07:00). */
    fun contains(instantMs: Long): Boolean {
        val t = Instant.ofEpochMilli(instantMs).atZone(zone).toLocalTime()
        return if (start == end) false
        else if (start < end) !t.isBefore(start) && t.isBefore(end)
        else !t.isBefore(start) || t.isBefore(end)
    }

    /** True if the half-open interval [fromMs, toMs) overlaps the window (sampled per minute). */
    fun overlaps(fromMs: Long, toMs: Long): Boolean {
        if (toMs <= fromMs) return contains(fromMs)
        var t = fromMs
        while (t < toMs) {
            if (contains(t)) return true
            t += 60_000
        }
        return contains(toMs - 1)
    }

    companion object {
        private val HHMM = Regex("^([01]\\d|2[0-3]):([0-5]\\d)$")

        fun parse(enabled: Boolean, start: String?, end: String?, timezone: String?, fallbackZone: ZoneId): DowntimeWindow? {
            if (!enabled || start == null || end == null) return null
            val s = HHMM.matchEntire(start) ?: return null
            val e = HHMM.matchEntire(end) ?: return null
            val zone = try { timezone?.let { ZoneId.of(it) } ?: fallbackZone } catch (_: Exception) { fallbackZone }
            return DowntimeWindow(
                LocalTime.of(s.groupValues[1].toInt(), s.groupValues[2].toInt()),
                LocalTime.of(e.groupValues[1].toInt(), e.groupValues[2].toInt()),
                zone,
            )
        }
    }
}

data class ParentalRules(
    val dailyLimitsMinutes: Map<String, Int> = emptyMap(),
    val blockedApps: Set<String> = emptySet(),
    val downtime: DowntimeWindow? = null,
) {
    val isEmpty: Boolean get() = dailyLimitsMinutes.isEmpty() && blockedApps.isEmpty() && downtime == null
}

data class Violation(val rule: ViolationRule, val packageName: String?, val detail: String, val dedupKey: String)

/**
 * Detects (does NOT enforce) parental-control violations from usage data. Android offers no public
 * API for a normal app to block other apps; hard enforcement needs a Device/Profile Owner (DPC)
 * — see [EnforcementMode]. Each violation is reported at most once per local day ([Violation.dedupKey]).
 *
 * @param recentSessions sessions observed in the latest collection window (completed + open)
 * @param dailyTotalsSec foreground seconds per package since local midnight
 * @param exempt packages never flagged (this agent, launcher, system UI, dialer...)
 */
class PolicyViolationDetector(private val zone: ZoneId) {
    fun detect(
        rules: ParentalRules,
        recentSessions: List<UsageSession>,
        dailyTotalsSec: Map<String, Long>,
        nowMs: Long,
        alreadyReported: Set<String>,
        exempt: Set<String>,
    ): List<Violation> {
        val day: LocalDate = ZonedDateTime.ofInstant(Instant.ofEpochMilli(nowMs), zone).toLocalDate()
        val out = LinkedHashMap<String, Violation>()
        fun add(v: Violation) { if (v.dedupKey !in alreadyReported && v.dedupKey !in out) out[v.dedupKey] = v }

        val sessions = recentSessions.filter { it.packageName !in exempt }
        for (s in sessions) {
            if (s.packageName in rules.blockedApps) {
                add(Violation(ViolationRule.APP_BLOCKED, s.packageName, "Blocked app opened", "APP_BLOCKED|${s.packageName}|$day"))
            }
        }
        for ((pkg, minutes) in rules.dailyLimitsMinutes) {
            if (pkg in exempt || minutes < 0) continue
            val used = dailyTotalsSec[pkg] ?: 0
            if (used >= minutes * 60L) {
                add(Violation(ViolationRule.LIMIT_REACHED, pkg, "Used ${used / 60} min of $minutes min", "LIMIT_REACHED|$pkg|$day"))
            }
        }
        rules.downtime?.let { dt ->
            for (s in sessions) {
                if (dt.overlaps(s.startMs, s.endMs)) {
                    add(Violation(ViolationRule.DOWNTIME, s.packageName, "Used during downtime ${dt.start}-${dt.end}", "DOWNTIME|${s.packageName}|$day"))
                }
            }
        }
        return out.values.toList()
    }

    companion object {
        /** Keys from previous days are dropped so the stored set stays small. */
        fun pruneReported(keys: Set<String>, today: LocalDate): Set<String> = keys.filterTo(HashSet()) { it.endsWith("|$today") }
    }
}

/**
 * Extension point for a future Android Enterprise DPC build. Only [DETECT_AND_NOTIFY] is
 * implemented: a normal (non Device-Owner) app cannot block other apps through public APIs.
 */
enum class EnforcementMode { DETECT_AND_NOTIFY, DEVICE_OWNER_SUSPEND_PACKAGES }
