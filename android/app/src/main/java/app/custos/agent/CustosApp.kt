package app.custos.agent

import android.app.Application
import android.content.Context
import android.provider.Settings
import app.custos.agent.data.api.CustosApi
import app.custos.agent.data.local.AgentStore
import app.custos.agent.data.local.QueueDatabase
import app.custos.agent.data.local.RoomQueueStore
import app.custos.agent.data.local.TokenCipher
import app.custos.agent.domain.DeterministicIds
import app.custos.agent.platform.DeviceInfoCollector
import app.custos.agent.platform.InventoryCollector
import app.custos.agent.platform.LocationCollector
import app.custos.agent.platform.Notifier
import app.custos.agent.platform.PermissionInspector
import app.custos.agent.platform.UsageCollector
import app.custos.agent.service.MonitoringService
import app.custos.agent.sync.AgentController
import app.custos.agent.sync.AgentLifecycle
import app.custos.agent.sync.NoopPushTokenProvider
import app.custos.agent.sync.SyncEngine
import app.custos.agent.sync.UserMessages
import app.custos.agent.work.WorkScheduler

class CustosApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        container.notifier.createChannels()
        if (container.store.isEnrolled && !container.store.disconnected) WorkScheduler.schedulePeriodic(this)
    }
}

val Context.container: AppContainer get() = (applicationContext as CustosApp).container

/** Manual dependency wiring (small app; no DI framework needed). */
class AppContainer(private val app: Application) {
    val store = AgentStore(app, TokenCipher())
    private val db by lazy { QueueDatabase.create(app) }
    val queue by lazy { RoomQueueStore(db.dao()) }
    val notifier = Notifier(app)
    val deviceInfo = DeviceInfoCollector(app)
    val permissions = PermissionInspector(app) { store.askedPermissions }
    val usage = UsageCollector(app)
    val inventory = InventoryCollector(app)
    val location = LocationCollector(app)

    fun apiFor(server: String, pin: String?): CustosApi = CustosApi(server, { store.deviceToken }, pin)

    val lifecycle = object : AgentLifecycle {
        override fun startCollection() {
            WorkScheduler.schedulePeriodic(app)
            WorkScheduler.syncNow(app)
            MonitoringService.start(app, fromUi = true)
        }
        override fun stopCollection() {
            WorkScheduler.cancelAll(app)
            MonitoringService.stop(app)
        }
        override fun scopesChanged() = MonitoringService.refresh(app)
    }

    val controller by lazy { AgentController(store, queue, ::apiFor, lifecycle) }

    val engine by lazy {
        SyncEngine(
            store = store, queue = queue, apiFactory = { controller.currentApi() }, deviceInfo = deviceInfo,
            permissions = permissions, usage = usage, inventory = inventory, location = location, notifier = notifier,
            messages = ResourceMessages(app), push = NoopPushTokenProvider,
            onGone = { controller.wipe() }, onScopesChanged = { lifecycle.scopesChanged() },
        )
    }

    /** Per-install id, hashed client-side (API 3.1 hardwareId). ANDROID_ID is already app-scoped on 8.0+. */
    // ANDROID_ID is app-signing-key scoped on 8.0+ and is only sent as a salted SHA-256 hash (optional field).
    @android.annotation.SuppressLint("HardwareIds")
    fun hardwareId(): String? = Settings.Secure.getString(app.contentResolver, Settings.Secure.ANDROID_ID)
        ?.let { DeterministicIds.sha256Hex("custos|${app.packageName}|$it") }
}

private class ResourceMessages(private val c: Context) : UserMessages {
    override fun messageFromAdmin() = c.getString(R.string.msg_from_admin)
    override fun blockedTitle() = c.getString(R.string.violation_blocked_title)
    override fun blockedBody(app: String) = c.getString(R.string.violation_blocked_body, app)
    override fun limitTitle() = c.getString(R.string.violation_limit_title)
    override fun limitBody(app: String) = c.getString(R.string.violation_limit_body, app)
    override fun downtimeTitle() = c.getString(R.string.violation_downtime_title)
    override fun downtimeBody(app: String) = c.getString(R.string.violation_downtime_body, app)
}
