import Foundation
import DeviceActivity
import ManagedSettings
import FamilyControls
import CustosKit

/// DeviceActivityMonitor extension (separate process, ~6 MB memory budget, no UI).
///
/// - Downtime schedule boundaries → recompute and apply/remove the downtime shield.
/// - Daily-limit threshold reached → shield the user-mapped selection until midnight and post a
///   POLICY_VIOLATION (rule LIMIT_REACHED) into the App Group inbox. The event carries only the
///   admin-defined label from the policy — the extension cannot learn which app was used
///   (ApplicationTokens are opaque) and no bundle id is derived from the device.
/// The main app uploads inbox events on its next sync; the extension never talks to the server.
final class CustosActivityMonitor: DeviceActivityMonitor {
    private var inbox: SharedInbox { SharedInbox(directory: SharedConfig.paths.inboxDirectory) }

    override func intervalDidStart(for activity: DeviceActivityName) {
        super.intervalDidStart(for: activity)
        if activity.rawValue.hasPrefix(ActivityNames.downtimePrefix) {
            DowntimeEnforcer.refresh()
        } else if activity == ActivityNames.dailyLimits {
            // New day: lift yesterday's limit shields.
            ManagedSettingsStore(named: .custosLimits).clearAllSettings()
        }
    }

    override func intervalDidEnd(for activity: DeviceActivityName) {
        super.intervalDidEnd(for: activity)
        if activity.rawValue.hasPrefix(ActivityNames.downtimePrefix) {
            // At 23:59 of a split overnight window this keeps the shield (still active);
            // at the real end it removes it.
            DowntimeEnforcer.refresh(now: Date().addingTimeInterval(1))
        } else if activity == ActivityNames.dailyLimits {
            ManagedSettingsStore(named: .custosLimits).clearAllSettings()
        }
    }

    override func eventDidReachThreshold(_ event: DeviceActivityEvent.Name, activity: DeviceActivityName) {
        super.eventDidReachThreshold(event, activity: activity)
        guard let label = ActivityNames.packageName(from: event) else { return }
        let policy = PolicyCache(fileURL: SharedConfig.paths.policyFile).policy
        guard let policy, policy.consentedScopes.contains(.parentalControls) else { return }
        let selections = ScreenTimeSelections.load()
        guard let mapping = selections.mapping(for: label) else { return }

        // Enforce: add the mapped selection to today's limit shield.
        let store = ManagedSettingsStore(named: .custosLimits)
        var apps = store.shield.applications ?? []
        apps.formUnion(mapping.selection.applicationTokens)
        store.shield.applications = apps.isEmpty ? nil : apps
        var domains = store.shield.webDomains ?? []
        domains.formUnion(mapping.selection.webDomainTokens)
        store.shield.webDomains = domains.isEmpty ? nil : domains
        if !mapping.selection.categoryTokens.isEmpty {
            var cats = Set<ActivityCategoryToken>()
            if case .specific(let existing, _) = store.shield.applicationCategories { cats = existing }
            cats.formUnion(mapping.selection.categoryTokens)
            store.shield.applicationCategories = .specific(cats)
        }

        // Report (consent re-checked by the app when draining the inbox).
        let minutes = policy.appLimits.first(where: { $0.packageName == label })?.dailyMinutes
        let detail = "Limită zilnică atinsă pentru regula „\(label)”" + (minutes.map { " (\($0) min)" } ?? "")
            + "; aplicația a fost asociată pe dispozitiv de utilizator."
        try? inbox.post(.policyViolation(rule: .limitReached, packageName: nil, detail: detail, at: Date()))
    }
}
