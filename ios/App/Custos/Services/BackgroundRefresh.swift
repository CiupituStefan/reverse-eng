import Foundation
import BackgroundTasks

/// BGAppRefreshTask scheduling. iOS decides when (and whether) it runs — typically a few
/// times a day for an app the user opens regularly; never if Background App Refresh is off.
/// Silent pushes (APNs, content-available) and significant-location-change relaunches
/// are the other wake-up paths.
enum BackgroundRefresh {
    static func register(handler: @escaping @Sendable () async -> Void) {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: SharedConfig.bgRefreshTaskID, using: nil) { task in
            guard let task = task as? BGAppRefreshTask else { task.setTaskCompleted(success: false); return }
            schedule() // always queue the next one first
            let work = Task {
                await handler()
                task.setTaskCompleted(success: true)
            }
            task.expirationHandler = { work.cancel() }
        }
    }

    static func schedule(after seconds: TimeInterval = 15 * 60) {
        let request = BGAppRefreshTaskRequest(identifier: SharedConfig.bgRefreshTaskID)
        request.earliestBeginDate = Date(timeIntervalSinceNow: seconds)
        do {
            try BGTaskScheduler.shared.submit(request)
        } catch {
            NSLog("Custos: BG refresh not scheduled: \(error)")
        }
    }

    static func cancel() {
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: SharedConfig.bgRefreshTaskID)
    }
}
