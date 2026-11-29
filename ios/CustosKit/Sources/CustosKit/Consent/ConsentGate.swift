import Foundation

/// Consent gating per ActivityType (contract section 2 table, rule 6.4).
/// Collectors must ask the gate *before* collecting, not just before uploading.
public struct ConsentGate: Sendable, Equatable {
    public let scopes: Set<ConsentScope>

    public init(scopes: some Sequence<ConsentScope>) {
        self.scopes = Set(scopes)
    }

    public static let none = ConsentGate(scopes: [])

    public func allows(scope: ConsentScope) -> Bool { scopes.contains(scope) }
    public func allows(_ type: ActivityType) -> Bool { scopes.contains(type.requiredScope) }
    public var allowsLocation: Bool { scopes.contains(.location) }
    public var allowsParentalControls: Bool { scopes.contains(.parentalControls) }

    /// Splits events into allowed and rejected (the rejected ones must be dropped, never sent).
    public func partition(_ events: [ActivityEvent]) -> (allowed: [ActivityEvent], rejected: [ActivityEvent]) {
        var a: [ActivityEvent] = [], r: [ActivityEvent] = []
        for e in events { if allows(e.type) { a.append(e) } else { r.append(e) } }
        return (a, r)
    }
}

/// Validates a scope selection made on the consent screen.
public enum ConsentSelection {
    /// DEVICE_INFO is always required; scopes iOS cannot honour are removed so the
    /// device never claims consent for data it cannot (and will not) collect.
    public static func normalized(_ selected: Set<ConsentScope>,
                                  supported: [ConsentScope] = CustosKitInfo.supportedScopes) -> [ConsentScope] {
        var s = selected.intersection(supported)
        s.insert(.deviceInfo)
        return ConsentScope.allCases.filter { s.contains($0) }
    }
}
