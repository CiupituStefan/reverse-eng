import Foundation
import FamilyControls
import ManagedSettings
import DeviceActivity
import CustosKit

// Compiled into the app AND the DeviceActivityMonitor extension.

extension ManagedSettingsStore.Name {
    /// Apps the admin asked to block (mapped on device by the user).
    static let custosBlocked = Self("custos.blocked")
    /// Everything except the allow-list, during downtime.
    static let custosDowntime = Self("custos.downtime")
    /// Apps whose daily limit was reached today.
    static let custosLimits = Self("custos.limits")
}

enum ActivityNames {
    static let prefix = "custos."
    static let downtimePrefix = "custos.downtime."
    static let dailyLimits = DeviceActivityName("custos.limits.daily")
    static let limitEventPrefix = "custos.limit."

    static func downtime(_ index: Int) -> DeviceActivityName { DeviceActivityName("\(downtimePrefix)\(index)") }
    static func limitEvent(packageName: String) -> DeviceActivityEvent.Name {
        DeviceActivityEvent.Name("\(limitEventPrefix)\(packageName)")
    }
    static func packageName(from event: DeviceActivityEvent.Name) -> String? {
        let raw = event.rawValue
        guard raw.hasPrefix(limitEventPrefix) else { return nil }
        return String(raw.dropFirst(limitEventPrefix.count))
    }
}

/// THE MAPPING GAP: the server speaks bundle ids (`com.zhiliaoapp.musically`), Screen Time
/// speaks opaque ApplicationTokens. There is no public API to turn one into the other.
/// So for every policy entry the device user (or parent, on the child's device) picks
/// the matching app(s) in FamilyActivityPicker, and we remember the pairing here.
/// The tokens never leave the device and are never uploaded.
struct AppLimitMapping: Codable, Equatable, Identifiable {
    /// Admin-defined label (the bundle id string from the policy). Used only as a label.
    var packageName: String
    var selection: FamilyActivitySelection
    var id: String { packageName }
}

struct ScreenTimeSelections: Codable, Equatable {
    /// Policy `blockedApps` entries the user has mapped (labels only).
    var blockedLabels: [String] = []
    var blocked = FamilyActivitySelection()
    var limits: [AppLimitMapping] = []
    /// Apps that stay usable during downtime (e.g. Phone is always allowed by iOS; Maps, school apps…).
    var downtimeAllowed = FamilyActivitySelection()

    static func load() -> ScreenTimeSelections {
        guard let data = try? Data(contentsOf: SharedConfig.selectionFile),
              let s = try? JSONDecoder().decode(ScreenTimeSelections.self, from: data) else { return .init() }
        return s
    }

    func save() {
        do {
            try FileManager.default.createDirectory(at: SharedConfig.containerRoot, withIntermediateDirectories: true)
            try JSONEncoder().encode(self).write(to: SharedConfig.selectionFile, options: .atomic)
        } catch {
            NSLog("Custos: cannot save selections: \(error)")
        }
    }

    func mapping(for packageName: String) -> AppLimitMapping? {
        limits.first { $0.packageName == packageName }
    }
}

/// Applies / removes the downtime shield based on the cached policy and the current time.
/// Called from the app (on policy change, foreground) and from the monitor extension at
/// each schedule boundary, so the decision is always recomputed rather than trusted.
enum DowntimeEnforcer {
    static func refresh(now: Date = Date()) {
        let store = ManagedSettingsStore(named: .custosDowntime)
        let policy = PolicyCache(fileURL: SharedConfig.paths.policyFile).policy
        guard let policy, policy.consentedScopes.contains(.parentalControls),
              let dt = policy.downtime, let schedule = try? DowntimeSchedule(policy: dt),
              schedule.isActive(at: now) else {
            store.clearAllSettings()
            return
        }
        let allowed = ScreenTimeSelections.load().downtimeAllowed
        store.shield.applicationCategories = .all(except: allowed.applicationTokens)
        store.shield.webDomainCategories = .all(except: allowed.webDomainTokens)
    }
}
