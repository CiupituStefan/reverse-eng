package app.custos.agent.work

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.custos.agent.container
import app.custos.agent.service.MonitoringService
import java.util.concurrent.TimeUnit

/** WorkManager fallback: runs a sync cycle every 15 min (platform minimum) even if the service was killed. */
class SyncWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val c = applicationContext.container
        if (!c.store.isEnrolled || c.store.disconnected) return Result.success()
        c.engine.runCycle(reason = "work", forceFlush = inputData.getBoolean(KEY_FORCE, false))
        return Result.success()
    }

    /** Only used for the expedited-request fallback on API < 31 (shows the same visible notification). */
    override suspend fun getForegroundInfo(): androidx.work.ForegroundInfo {
        val c = applicationContext.container
        return androidx.work.ForegroundInfo(
            app.custos.agent.platform.Notifier.ID_MONITORING + 1,
            c.notifier.monitoringNotification(c.engine.effectiveScopes()),
        )
    }

    companion object {
        const val KEY_FORCE = "force"
    }
}

object WorkScheduler {
    private const val PERIODIC = "custos-sync"
    private const val NOW = "custos-sync-now"

    fun schedulePeriodic(context: Context) {
        val req = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES).build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, req)
    }

    fun syncNow(context: Context) {
        val req = OneTimeWorkRequestBuilder<SyncWorker>()
            .setInputData(androidx.work.workDataOf(SyncWorker.KEY_FORCE to true))
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, req)
    }

    fun cancelAll(context: Context) {
        WorkManager.getInstance(context).cancelUniqueWork(PERIODIC)
        WorkManager.getInstance(context).cancelUniqueWork(NOW)
    }
}

/** Restarts the visible monitoring service after reboot / app update (only if enrolled). */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val store = context.container.store
        if (!store.isEnrolled || store.disconnected) return
        WorkScheduler.schedulePeriodic(context)
        MonitoringService.start(context, fromUi = false)
    }
}
