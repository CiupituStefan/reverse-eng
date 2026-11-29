import Foundation

/// File-backed cache of the last `DevicePolicy` (shared with extensions through the App Group).
public final class PolicyCache: @unchecked Sendable {
    private let store: JSONFileStore<DevicePolicy>
    private let lock = NSLock()
    private var cached: DevicePolicy?

    public init(fileURL: URL) {
        self.store = JSONFileStore(url: fileURL)
        self.cached = store.load()
    }

    public var policy: DevicePolicy? {
        lock.lock(); defer { lock.unlock() }
        return cached
    }

    public var version: Int? { policy?.version }

    /// True when the heartbeat reports a version different from the cached one (rule in 3.3).
    public func needsRefresh(serverVersion: Int) -> Bool {
        version != serverVersion
    }

    public func update(_ policy: DevicePolicy) throws {
        try store.save(policy)
        lock.lock(); cached = policy; lock.unlock()
    }

    public func clear() {
        store.delete()
        lock.lock(); cached = nil; lock.unlock()
    }

    /// Gate derived from the server's view of consent (authoritative).
    public var consentGate: ConsentGate {
        ConsentGate(scopes: policy?.consentedScopes ?? [])
    }
}

/// What the iOS app can do with a policy, and what it cannot (mapping gap).
public struct IOSPolicyPlan: Sendable, Equatable {
    /// Bundle ids the admin wants limited. On iOS these CANNOT be mapped to
    /// ApplicationTokens automatically; the device user maps each one via FamilyActivityPicker.
    public var appLimitsNeedingSelection: [AppLimit]
    /// Bundle ids the admin wants blocked; same mapping gap.
    public var blockedAppsNeedingSelection: [String]
    public var downtime: DowntimeSchedule?
    public var geofences: [Geofence]
    public var parentalControlsAllowed: Bool
    public var locationAllowed: Bool

    public init(policy: DevicePolicy) {
        let gate = ConsentGate(scopes: policy.consentedScopes)
        parentalControlsAllowed = gate.allowsParentalControls
        locationAllowed = gate.allowsLocation
        appLimitsNeedingSelection = gate.allowsParentalControls ? policy.appLimits : []
        blockedAppsNeedingSelection = gate.allowsParentalControls ? policy.blockedApps : []
        downtime = gate.allowsParentalControls ? policy.downtime.flatMap { try? DowntimeSchedule(policy: $0) } : nil
        geofences = gate.allowsLocation ? policy.geofences : []
    }
}
