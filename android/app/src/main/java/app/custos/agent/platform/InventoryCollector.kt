package app.custos.agent.platform

import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import app.custos.agent.data.api.ApplicationDto
import app.custos.agent.domain.DeterministicIds

/**
 * APP_INVENTORY: launchable applications only. Package visibility (Android 11+) is obtained
 * through a `<queries>` MAIN/LAUNCHER intent filter in the manifest instead of
 * QUERY_ALL_PACKAGES (restricted by Google Play policy). Background services without a launcher
 * entry are therefore not listed — documented in the README.
 */
class InventoryCollector(private val context: Context) {
    fun collect(): List<ApplicationDto> {
        val pm = context.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(0))
        } else {
            @Suppress("DEPRECATION")
            pm.queryIntentActivities(intent, 0)
        }
        return resolved.mapNotNull { it.activityInfo?.packageName }.distinct().mapNotNull { pkg ->
            try {
                val pi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0))
                } else {
                    @Suppress("DEPRECATION")
                    pm.getPackageInfo(pkg, 0)
                }
                val ai = pi.applicationInfo
                ApplicationDto(
                    packageName = pkg,
                    appName = ai?.let { pm.getApplicationLabel(it).toString() },
                    version = pi.versionName,
                    isSystem = ai != null && (ai.flags and ApplicationInfo.FLAG_SYSTEM) != 0,
                )
            } catch (_: PackageManager.NameNotFoundException) {
                null
            }
        }.sortedBy { it.packageName }.take(2000)
    }

    companion object {
        fun hash(apps: List<ApplicationDto>): String =
            DeterministicIds.sha256Hex(apps.joinToString("\n") { "${it.packageName}|${it.version}|${it.appName}" })
    }
}
