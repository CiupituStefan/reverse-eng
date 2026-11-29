import Foundation
import FamilyControls
import ManagedSettings
import DeviceActivity
import CustosKit

/// Applies the parental-control part of the policy with public Screen Time APIs:
/// - ManagedSettings shields for blocked apps (user-mapped tokens) and downtime;
/// - DeviceActivity schedules for downtime windows and daily-limit threshold events.
/// Requires PARENTAL_CONTROLS consent and FamilyControls authorisation; otherwise everything is cleared.
@MainActor
final class ScreenTimeController: ObservableObject {
    @Published var selections = ScreenTimeSelections.load()
    @Published private(set) var lastError: String?
    private let center = DeviceActivityCenter()

    /// Entries from the policy that still need the user to pick the matching app.
    func unmappedLimits(in policy: DevicePolicy) -> [AppLimit] {
        policy.appLimits.filter { selections.mapping(for: $0.packageName) == nil }
    }

    func unmappedBlocked(in policy: DevicePolicy) -> [String] {
        policy.blockedApps.filter { !selections.blockedLabels.contains($0) }
    }

    func saveSelections(policy: DevicePolicy?) {
        selections.save()
        if let policy { apply(policy: policy) }
    }

    func apply(policy: DevicePolicy) {
        let plan = IOSPolicyPlan(policy: policy)
        guard plan.parentalControlsAllowed, AuthorizationCenter.shared.authorizationStatus == .approved else {
            clearAll()
            return
        }
        lastError = nil

        // 1. Blocked apps — only the tokens the user mapped to policy entries still in the policy.
        let blockedStore = ManagedSettingsStore(named: .custosBlocked)
        let stillBlocked = selections.blockedLabels.filter { policy.blockedApps.contains($0) }
        if stillBlocked.isEmpty {
            blockedStore.clearAllSettings()
        } else {
            blockedStore.shield.applications = selections.blocked.applicationTokens.isEmpty
                ? nil : selections.blocked.applicationTokens
            blockedStore.shield.applicationCategories = selections.blocked.categoryTokens.isEmpty
                ? nil : .specific(selections.blocked.categoryTokens)
            blockedStore.shield.webDomains = selections.blocked.webDomainTokens.isEmpty
                ? nil : selections.blocked.webDomainTokens
        }

        // 2. Reset our DeviceActivity schedules, then re-create them.
        center.stopMonitoring(center.activities.filter { $0.rawValue.hasPrefix(ActivityNames.prefix) })

        if let downtime = plan.downtime, downtime.enabled {
            let intervals = downtime.deviceActivityIntervals(deviceTimeZone: .current, reference: Date())
            for (i, iv) in intervals.enumerated() {
                let schedule = DeviceActivitySchedule(
                    intervalStart: DateComponents(hour: iv.start.hour, minute: iv.start.minute),
                    intervalEnd: DateComponents(hour: iv.end.hour, minute: iv.end.minute),
                    repeats: true)
                do { try center.startMonitoring(ActivityNames.downtime(i), during: schedule) } catch {
                    lastError = "Programul de odihnă nu a putut fi pornit: \(error.localizedDescription)"
                }
            }
        }
        DowntimeEnforcer.refresh()

        // 3. Daily limits — one threshold event per mapped policy entry.
        var events: [DeviceActivityEvent.Name: DeviceActivityEvent] = [:]
        for limit in policy.appLimits {
            guard let m = selections.mapping(for: limit.packageName), limit.dailyMinutes > 0 else { continue }
            let threshold = DateComponents(hour: limit.dailyMinutes / 60, minute: limit.dailyMinutes % 60)
            events[ActivityNames.limitEvent(packageName: limit.packageName)] = DeviceActivityEvent(
                applications: m.selection.applicationTokens,
                categories: m.selection.categoryTokens,
                webDomains: m.selection.webDomainTokens,
                threshold: threshold)
        }
        if events.isEmpty {
            ManagedSettingsStore(named: .custosLimits).clearAllSettings()
        } else {
            let day = DeviceActivitySchedule(intervalStart: DateComponents(hour: 0, minute: 0),
                                             intervalEnd: DateComponents(hour: 23, minute: 59), repeats: true)
            do { try center.startMonitoring(ActivityNames.dailyLimits, during: day, events: events) } catch {
                lastError = "Limitele zilnice nu au putut fi pornite: \(error.localizedDescription)"
            }
        }
    }

    /// Consent withdrawn, authorisation revoked or device disconnected: remove every restriction.
    func clearAll() {
        center.stopMonitoring(center.activities.filter { $0.rawValue.hasPrefix(ActivityNames.prefix) })
        ManagedSettingsStore(named: .custosBlocked).clearAllSettings()
        ManagedSettingsStore(named: .custosDowntime).clearAllSettings()
        ManagedSettingsStore(named: .custosLimits).clearAllSettings()
    }

    func forgetSelections() {
        selections = ScreenTimeSelections()
        selections.save()
    }
}
