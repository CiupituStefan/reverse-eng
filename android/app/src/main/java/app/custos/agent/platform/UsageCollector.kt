package app.custos.agent.platform

import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import app.custos.agent.domain.RawUsageEvent

/**
 * APP_USAGE via UsageStatsManager.queryEvents (requires the user to grant "Usage access" in
 * system settings; it cannot be requested with a runtime dialog). Only package/class names and
 * timestamps are read — never content.
 */
class UsageCollector(private val context: Context) {
    private val usm = context.getSystemService(UsageStatsManager::class.java)

    fun queryEvents(startMs: Long, endMs: Long): List<RawUsageEvent> {
        val manager = usm ?: return emptyList()
        val events = manager.queryEvents(startMs, endMs) ?: return emptyList()
        val out = ArrayList<RawUsageEvent>()
        val e = UsageEvents.Event()
        while (events.hasNextEvent()) {
            events.getNextEvent(e)
            val kind = RawUsageEvent.kindOf(e.eventType)
            if (kind == RawUsageEvent.Kind.OTHER) continue
            out += RawUsageEvent(e.packageName ?: continue, e.className, e.timeStamp, kind)
        }
        return out
    }

    fun appLabel(pkg: String): String = try {
        val pm = context.packageManager
        pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
    } catch (_: PackageManager.NameNotFoundException) {
        pkg
    }

    /** Packages never counted as violations: this agent, the home launcher(s), system UI. */
    fun exemptPackages(): Set<String> {
        val pm = context.packageManager
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        val launchers = pm.queryIntentActivities(home, 0).mapNotNull { it.activityInfo?.packageName }
        return (launchers + context.packageName + "com.android.systemui" + "android").toSet()
    }
}
