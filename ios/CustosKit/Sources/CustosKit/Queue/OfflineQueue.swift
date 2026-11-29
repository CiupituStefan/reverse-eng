import Foundation

public enum QueuedPayload: Codable, Sendable, Equatable {
    case event(ActivityEvent)
    case location(LocationPoint)

    public var clientEventId: String {
        switch self {
        case .event(let e): return e.clientEventId
        case .location(let l): return l.clientEventId
        }
    }

    /// Scope needed to upload this payload.
    public var requiredScope: ConsentScope {
        switch self {
        case .event(let e): return e.type.requiredScope
        case .location: return .location
        }
    }
}

public struct QueuedItem: Codable, Sendable, Equatable {
    public var enqueuedAt: Date
    public var payload: QueuedPayload
    public var id: String { payload.clientEventId }
}

/// File-backed offline queue (contract section 6.5): bounded to `maxAge` (7 days) and
/// `maxItems` (50 000); oldest items are dropped first when a bound is exceeded.
/// Persisted as one JSON document written atomically after each mutation.
public actor OfflineQueue {
    public static let defaultMaxAge: TimeInterval = 7 * 24 * 3600
    public static let defaultMaxItems = 50_000

    public let fileURL: URL
    public let maxAge: TimeInterval
    public let maxItems: Int
    private let now: @Sendable () -> Date
    private var items: [QueuedItem]
    private var ids: Set<String>
    /// Number of items dropped because of bounds since launch (diagnostics).
    public private(set) var droppedCount = 0

    public init(fileURL: URL, maxAge: TimeInterval = OfflineQueue.defaultMaxAge,
                maxItems: Int = OfflineQueue.defaultMaxItems, now: @escaping @Sendable () -> Date = { Date() }) {
        self.fileURL = fileURL
        self.maxAge = maxAge
        self.maxItems = maxItems
        self.now = now
        let loaded: [QueuedItem]
        if let data = try? Data(contentsOf: fileURL),
           let decoded = try? CustosJSON.makeDecoder().decode([QueuedItem].self, from: data) {
            loaded = decoded
        } else {
            loaded = []
        }
        self.items = loaded
        self.ids = Set(loaded.map(\.id))
    }

    public var count: Int { items.count }
    public var eventCount: Int { items.reduce(0) { if case .event = $1.payload { return $0 + 1 }; return $0 } }
    public var locationCount: Int { items.count - eventCount }
    public var oldestEnqueuedAt: Date? { items.first?.enqueuedAt }

    public func enqueue(_ event: ActivityEvent) throws { try enqueue([.event(event)]) }
    public func enqueue(_ location: LocationPoint) throws { try enqueue([.location(location)]) }

    public func enqueue(_ payloads: [QueuedPayload]) throws {
        let t = now()
        for p in payloads where !ids.contains(p.clientEventId) {
            items.append(QueuedItem(enqueuedAt: t, payload: p))
            ids.insert(p.clientEventId)
        }
        enforceBounds()
        try persist()
    }

    public func peekEvents(limit: Int) -> [ActivityEvent] {
        var out: [ActivityEvent] = []
        for item in items {
            if case .event(let e) = item.payload { out.append(e); if out.count == limit { break } }
        }
        return out
    }

    public func peekLocations(limit: Int) -> [LocationPoint] {
        var out: [LocationPoint] = []
        for item in items {
            if case .location(let l) = item.payload { out.append(l); if out.count == limit { break } }
        }
        return out
    }

    public func remove(ids toRemove: [String]) throws {
        let set = Set(toRemove)
        guard !set.isEmpty else { return }
        items.removeAll { set.contains($0.id) }
        ids.subtract(set)
        try persist()
    }

    /// Drop everything that needs a scope no longer consented (consent withdrawn → never upload).
    @discardableResult
    public func removeAll(notAllowedBy gate: ConsentGate) throws -> Int {
        let before = items.count
        items.removeAll { !gate.allows(scope: $0.payload.requiredScope) }
        ids = Set(items.map(\.id))
        try persist()
        return before - items.count
    }

    /// Drop events of the given activity types (e.g. after a 403 ConsentRequired).
    @discardableResult
    public func removeEvents(ofTypes types: Set<String>) throws -> Int {
        let before = items.count
        items.removeAll {
            if case .event(let e) = $0.payload { return types.contains(e.type.rawValue) }
            return false
        }
        ids = Set(items.map(\.id))
        try persist()
        return before - items.count
    }

    /// Re-applies the age bound (call periodically).
    public func purgeExpired() throws {
        enforceBounds()
        try persist()
    }

    /// 410 handling: wipe everything, including the file.
    public func wipe() {
        items.removeAll()
        ids.removeAll()
        try? FileManager.default.removeItem(at: fileURL)
    }

    private func enforceBounds() {
        let cutoff = now().addingTimeInterval(-maxAge)
        let before = items.count
        items.removeAll { $0.enqueuedAt < cutoff }
        if items.count > maxItems {
            items.removeFirst(items.count - maxItems)
        }
        if items.count != before {
            droppedCount += before - items.count
            ids = Set(items.map(\.id))
        }
    }

    private func persist() throws {
        try FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(),
                                                withIntermediateDirectories: true)
        let data = try CustosJSON.makeEncoder().encode(items)
        try data.write(to: fileURL, options: [.atomic])
    }
}
