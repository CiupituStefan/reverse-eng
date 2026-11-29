import Foundation

public struct UploadReport: Sendable, Equatable {
    public var eventsAccepted = 0
    public var eventsDuplicates = 0
    public var locationsAccepted = 0
    public var locationsDuplicates = 0
    public var geofenceTransitions: [GeofenceTransitionInfo] = []
    /// Items dropped because consent is missing (locally or per 403 ConsentRequired).
    public var droppedForConsent = 0
    /// Items dropped because the server rejected them as invalid (400) or they exceed 8 KB.
    public var droppedInvalid = 0
    public var retries = 0
    /// Total time the uploader asked the sleeper to wait.
    public var waitedSeconds: TimeInterval = 0
    /// True when the queue was fully drained.
    public var completed = false
    /// Last retryable error if the uploader gave up for now (items stay queued).
    public var deferredError: APIError?
    /// When deferred: how long to wait before the next flush (from Retry-After or backoff).
    public var retryAfterSeconds: TimeInterval?

    public init() {}
}

/// Uploads the offline queue in batches of ≤ 500 (contract 3.4 / 3.5), with exponential
/// backoff + jitter, honouring `Retry-After` (rule 6.5).
///
/// Throws only for errors that must change agent state: `.revoked` (410) and `.unauthorized` (401).
public struct BatchUploader: Sendable {
    public static let maxBatch = 500

    public var backoff: BackoffPolicy
    public var sleeper: Sleeper
    public var random: @Sendable () -> Double
    /// Waits longer than this are not slept inline (iOS background time is short);
    /// the flush returns with `retryAfterSeconds` so the caller can reschedule.
    public var maxInlineWait: TimeInterval

    public init(backoff: BackoffPolicy = BackoffPolicy(), sleeper: Sleeper = TaskSleeper(),
                maxInlineWait: TimeInterval = 120,
                random: @escaping @Sendable () -> Double = { Double.random(in: 0..<1) }) {
        self.backoff = backoff
        self.maxInlineWait = maxInlineWait
        self.sleeper = sleeper
        self.random = random
    }

    public func flush(queue: OfflineQueue, client: APIClient, gate: ConsentGate) async throws -> UploadReport {
        var report = UploadReport()

        // Rule 6.4: never upload data for scopes not consented — purge before sending.
        report.droppedForConsent += try await queue.removeAll(notAllowedBy: gate)

        var attempt = 0
        while true {
            try Task.checkCancellation()
            let events = await queue.peekEvents(limit: Self.maxBatch)
            let locations = events.isEmpty ? await queue.peekLocations(limit: Self.maxBatch) : []
            if events.isEmpty && locations.isEmpty {
                report.completed = true
                return report
            }

            do {
                if !events.isEmpty {
                    let oversized = events.filter { $0.dataSizeBytes > ActivityEvent.maxDataBytes }
                    if !oversized.isEmpty {
                        try await queue.remove(ids: oversized.map(\.clientEventId))
                        report.droppedInvalid += oversized.count
                        continue
                    }
                    let r = try await client.uploadEvents(events)
                    report.eventsAccepted += r.accepted
                    report.eventsDuplicates += r.duplicates
                    try await queue.remove(ids: events.map(\.clientEventId))
                } else {
                    let r = try await client.uploadLocations(locations)
                    report.locationsAccepted += r.accepted
                    report.locationsDuplicates += r.duplicates
                    report.geofenceTransitions += r.geofenceTransitions ?? []
                    try await queue.remove(ids: locations.map(\.clientEventId))
                }
                attempt = 0
            } catch let error as APIError {
                switch error {
                case .revoked, .unauthorized, .notEnrolled:
                    throw error
                case .consentRequired(let violations):
                    // Server is authoritative: drop the offending types and keep going.
                    if events.isEmpty {
                        try await queue.remove(ids: locations.map(\.clientEventId))
                        report.droppedForConsent += locations.count
                    } else {
                        var types = Set(violations.map(\.type))
                        if types.isEmpty { types = Set(events.map(\.type.rawValue)) }
                        report.droppedForConsent += try await queue.removeEvents(ofTypes: types)
                    }
                case .validation:
                    // A 400 will never succeed on retry; drop the poison batch so the queue keeps flowing.
                    let ids = events.isEmpty ? locations.map(\.clientEventId) : events.map(\.clientEventId)
                    try await queue.remove(ids: ids)
                    report.droppedInvalid += ids.count
                default:
                    guard error.isRetryable, attempt + 1 < backoff.maxAttempts else {
                        report.deferredError = error
                        return report
                    }
                    var retryAfter: TimeInterval?
                    if case .rateLimited(let ra) = error { retryAfter = ra }
                    let wait = backoff.delay(attempt: attempt, retryAfter: retryAfter, random: random)
                    if wait > maxInlineWait {
                        report.deferredError = error
                        report.retryAfterSeconds = wait
                        return report
                    }
                    attempt += 1
                    report.retries += 1
                    report.waitedSeconds += wait
                    try await sleeper.sleep(seconds: wait)
                }
            }
        }
    }
}
