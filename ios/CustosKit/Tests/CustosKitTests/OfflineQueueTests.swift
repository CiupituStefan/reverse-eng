import XCTest
@testable import CustosKit

final class OfflineQueueTests: XCTestCase {
    func ev(_ i: Int, _ t: Date = Date()) -> QueuedPayload {
        .event(ActivityEvent(clientEventId: "e\(i)", type: .battery, occurredAt: t, data: ["level": 0.5, "charging": false]))
    }

    func testPersistsAcrossInstances() async throws {
        let url = tempDir().appendingPathComponent("queue.json")
        let q1 = OfflineQueue(fileURL: url)
        try await q1.enqueue([ev(1), ev(2), .location(LocationPoint(clientEventId: "l1", latitude: 44, longitude: 26, recordedAt: date("2026-11-29T13:05:00.000Z")))])
        let q2 = OfflineQueue(fileURL: url)
        let c = await q2.count
        XCTAssertEqual(c, 3)
        let ids = await q2.peekEvents(limit: 10).map(\.clientEventId)
        XCTAssertEqual(ids, ["e1", "e2"])
        let loc = await q2.peekLocations(limit: 10).first
        XCTAssertEqual(loc?.recordedAt, date("2026-11-29T13:05:00.000Z"))
        try await q2.remove(ids: ["e1"])
        let q3 = OfflineQueue(fileURL: url)
        let c3 = await q3.count
        XCTAssertEqual(c3, 2)
    }

    func testDeduplicatesByClientEventId() async throws {
        let q = OfflineQueue(fileURL: tempDir().appendingPathComponent("q.json"))
        try await q.enqueue([ev(1), ev(1)])
        try await q.enqueue([ev(1)])
        let c = await q.count
        XCTAssertEqual(c, 1)
    }

    func testMaxItemsBoundDropsOldest() async throws {
        let q = OfflineQueue(fileURL: tempDir().appendingPathComponent("q.json"), maxItems: 100)
        try await q.enqueue((0..<150).map { ev($0) })
        let c = await q.count
        XCTAssertEqual(c, 100)
        let first = await q.peekEvents(limit: 1).first?.clientEventId
        XCTAssertEqual(first, "e50")
        let dropped = await q.droppedCount
        XCTAssertEqual(dropped, 50)
    }

    func testDefaultBoundsMatchContract() {
        XCTAssertEqual(OfflineQueue.defaultMaxItems, 50_000)
        XCTAssertEqual(OfflineQueue.defaultMaxAge, 7 * 24 * 3600)
    }

    func testFiftyThousandBoundAtScale() async throws {
        let q = OfflineQueue(fileURL: tempDir().appendingPathComponent("q.json"))
        try await q.enqueue((0..<50_010).map { ev($0) })
        let c = await q.count
        XCTAssertEqual(c, 50_000)
        let first = await q.peekEvents(limit: 1).first?.clientEventId
        XCTAssertEqual(first, "e10")
    }

    func testMaxAgeBoundDropsItemsOlderThanSevenDays() async throws {
        let clock = TestClock(date("2026-11-01T00:00:00.000Z"))
        let url = tempDir().appendingPathComponent("q.json")
        let q = OfflineQueue(fileURL: url, now: { clock.now })
        try await q.enqueue([ev(1)])
        clock.advance(6 * 24 * 3600)
        try await q.enqueue([ev(2)])
        clock.advance(24 * 3600 + 1) // e1 now 7 days + 1 s old
        try await q.purgeExpired()
        let ids = await q.peekEvents(limit: 10).map(\.clientEventId)
        XCTAssertEqual(ids, ["e2"])
        // Bound also applied when reloading + enqueueing.
        clock.advance(7 * 24 * 3600)
        let reloaded = OfflineQueue(fileURL: url, now: { clock.now })
        try await reloaded.enqueue([ev(3)])
        let ids2 = await reloaded.peekEvents(limit: 10).map(\.clientEventId)
        XCTAssertEqual(ids2, ["e3"])
    }

    func testRemoveAllNotAllowedByGate() async throws {
        let q = OfflineQueue(fileURL: tempDir().appendingPathComponent("q.json"))
        try await q.enqueue([ev(1), .location(LocationPoint(latitude: 1, longitude: 1, recordedAt: Date())),
                             .event(.policyViolation(rule: .downtime, at: Date()))])
        let removed = try await q.removeAll(notAllowedBy: ConsentGate(scopes: [.deviceInfo]))
        XCTAssertEqual(removed, 2)
        let c = await q.count
        XCTAssertEqual(c, 1)
    }

    func testWipeDeletesFile() async throws {
        let url = tempDir().appendingPathComponent("q.json")
        let q = OfflineQueue(fileURL: url)
        try await q.enqueue([ev(1)])
        XCTAssertTrue(FileManager.default.fileExists(atPath: url.path))
        await q.wipe()
        XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))
    }

    func testSharedInboxRoundTrip() throws {
        let inbox = SharedInbox(directory: tempDir().appendingPathComponent("inbox"))
        let a = ActivityEvent.policyViolation(rule: .limitReached, detail: "a", at: date("2026-11-29T10:00:00.000Z"))
        let b = ActivityEvent.policyViolation(rule: .limitReached, detail: "b", at: date("2026-11-29T09:00:00.000Z"))
        try inbox.post(a); try inbox.post(b)
        let pending = inbox.pending()
        XCTAssertEqual(pending.map(\.event.data["detail"]), ["b", "a"]) // oldest first
        inbox.remove(pending.map(\.url))
        XCTAssertTrue(inbox.pending().isEmpty)
    }
}
