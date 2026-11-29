import Foundation

/// Tiny helper for atomic JSON persistence in the app (or App Group) container.
public struct JSONFileStore<Value: Codable>: Sendable {
    public let url: URL

    public init(url: URL) { self.url = url }

    public func load() -> Value? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? CustosJSON.makeDecoder().decode(Value.self, from: data)
    }

    public func save(_ value: Value) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let data = try CustosJSON.makeEncoder().encode(value)
        try data.write(to: url, options: [.atomic])
    }

    public func delete() {
        try? FileManager.default.removeItem(at: url)
    }
}

/// Non-secret local agent state (everything except the token).
public struct AgentLocalState: Codable, Sendable, Equatable {
    public var acceptedBy: String
    public var policyVersionText: String
    public var consentedScopes: [ConsentScope]
    public var heartbeatIntervalSec: Int
    public var lastHeartbeatAt: Date?
    public var lastSyncAt: Date?
    public var lastError: String?
    public var revoked: Bool

    public init(acceptedBy: String, policyVersionText: String, consentedScopes: [ConsentScope],
                heartbeatIntervalSec: Int = 300, lastHeartbeatAt: Date? = nil, lastSyncAt: Date? = nil,
                lastError: String? = nil, revoked: Bool = false) {
        self.acceptedBy = acceptedBy
        self.policyVersionText = policyVersionText
        self.consentedScopes = consentedScopes
        self.heartbeatIntervalSec = heartbeatIntervalSec
        self.lastHeartbeatAt = lastHeartbeatAt
        self.lastSyncAt = lastSyncAt
        self.lastError = lastError
        self.revoked = revoked
    }
}
