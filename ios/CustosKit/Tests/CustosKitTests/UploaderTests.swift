import XCTest
@testable import CustosKit

final class UploaderTests: XCTestCase {
    func makeQueue(_ clock: TestClock? = nil) -> OfflineQueue {
        let url = tempDir().appendingPathComponent("q.json")
        if let clock { return OfflineQueue(fileURL: url, now: { clock.now }) }
        return OfflineQueue(fileURL: url)
    }

    let gate = ConsentGate(scopes: [.deviceInfo, .location, .parentalControls])
    let client = { (t: FakeTransport) in APIClient(baseURL: baseURL, transport: t, deviceToken: "tok") }

    func battery(_ i: Int) -> QueuedPayload { .event(.battery(level: 0.5, charging: false, at: Date(timeIntervalSince1970: Double(i)))) }

    func testUploadsInBatchesOf500ThenLocations() async throws {
        let q = makeQueue()
        try await q.enqueue((0..<1200).map(battery))
        try await q.enqueue((0..<3).map { _ in .location(LocationPoint(latitude: 44, longitude: 26, recordedAt: Date())) })
        let t = FakeTransport()
        t.on("POST device/events") { req in
            let n = bodyJSON(req)?["events"]?.arrayValue?.count ?? 0
            return HTTPResponse(statusCode: 202, body: Data(#"{"accepted":\#(n),"duplicates":0}"#.utf8))
        }
        t.on("POST device/locations", status: 202,
             json: #"{"accepted":3,"duplicates":0,"geofenceTransitions":[{"geofenceId":"g1","transition":"ENTER"}]}"#)
        let r = try await BatchUploader(sleeper: RecordingSleeper()).flush(queue: q, client: client(t), gate: gate)
        XCTAssertTrue(r.completed)
        XCTAssertEqual(t.requests(for: "POST device/events").map { bodyJSON($0)?["events"]?.arrayValue?.count }, [500, 500, 200])
        XCTAssertEqual(r.eventsAccepted, 1200)
        XCTAssertEqual(r.locationsAccepted, 3)
        XCTAssertEqual(r.geofenceTransitions.first?.transition, .enter)
        let c = await q.count
        XCTAssertEqual(c, 0)
    }

    func testHonoursRetryAfterOn429() async throws {
        let q = makeQueue()
        try await q.enqueue([battery(1)])
        let t = FakeTransport()
        t.on("POST device/events", status: 429, json: #"{"statusCode":429,"error":"Too Many Requests"}"#, headers: ["Retry-After": "7"])
        t.on("POST device/events", status: 202, json: #"{"accepted":1,"duplicates":0}"#)
        let sleeper = RecordingSleeper()
        let r = try await BatchUploader(sleeper: sleeper, random: { 0.0 }).flush(queue: q, client: client(t), gate: gate)
        XCTAssertTrue(r.completed)
        XCTAssertEqual(sleeper.sleeps, [7]) // Retry-After wins over (zero) jitter
        XCTAssertEqual(r.retries, 1)
    }

    func testLongRetryAfterIsDeferredNotSlept() async throws {
        let q = makeQueue()
        try await q.enqueue([battery(1)])
        let t = FakeTransport()
        t.on("POST device/events", status: 429, headers: ["Retry-After": "3600"])
        let sleeper = RecordingSleeper()
        let r = try await BatchUploader(sleeper: sleeper).flush(queue: q, client: client(t), gate: gate)
        XCTAssertFalse(r.completed)
        XCTAssertEqual(r.retryAfterSeconds, 3600)
        XCTAssertEqual(r.deferredError, .rateLimited(retryAfter: 3600))
        XCTAssertTrue(sleeper.sleeps.isEmpty)
        let c = await q.count
        XCTAssertEqual(c, 1) // nothing lost
    }

    func testExponentialBackoffWithJitterThenDefer() async throws {
        let q = makeQueue()
        try await q.enqueue([battery(1)])
        let t = FakeTransport()
        t.on("POST device/events", status: 503)
        let sleeper = RecordingSleeper()
        let up = BatchUploader(backoff: BackoffPolicy(base: 2, cap: 100, maxAttempts: 4), sleeper: sleeper, random: { 0.5 })
        let r = try await up.flush(queue: q, client: client(t), gate: gate)
        XCTAssertEqual(sleeper.sleeps, [1, 2, 4]) // 0.5 × (2, 4, 8)
        XCTAssertEqual(t.count("POST device/events"), 4)
        XCTAssertEqual(r.deferredError, .server(statusCode: 503, message: nil))
        let c = await q.count
        XCTAssertEqual(c, 1)
    }

    func testBackoffCeilingIsCapped() {
        let p = BackoffPolicy(base: 2, cap: 900, maxAttempts: 10)
        XCTAssertEqual(p.ceiling(attempt: 0), 2)
        XCTAssertEqual(p.ceiling(attempt: 3), 16)
        XCTAssertEqual(p.ceiling(attempt: 20), 900)
        for _ in 0..<100 { XCTAssertLessThanOrEqual(p.delay(attempt: 5), 64) }
        XCTAssertEqual(p.delay(attempt: 5, retryAfter: 3), 3)
    }

    func testTransportErrorsAreRetried() async throws {
        let q = makeQueue()
        try await q.enqueue([battery(1)])
        let t = FakeTransport()
        t.on("POST device/events") { _ in throw TransportError("offline") }
        t.on("POST device/events", status: 202, json: #"{"accepted":1,"duplicates":0}"#)
        let r = try await BatchUploader(sleeper: RecordingSleeper()).flush(queue: q, client: client(t), gate: gate)
        XCTAssertTrue(r.completed)
        XCTAssertEqual(r.retries, 1)
    }

    func testValidationErrorDropsPoisonBatch() async throws {
        let q = makeQueue()
        try await q.enqueue([battery(1)])
        let t = FakeTransport()
        t.on("POST device/events", status: 400, json: #"{"statusCode":400,"error":"Bad Request","message":"bad","details":[]}"#)
        let r = try await BatchUploader(sleeper: RecordingSleeper()).flush(queue: q, client: client(t), gate: gate)
        XCTAssertTrue(r.completed)
        XCTAssertEqual(r.droppedInvalid, 1)
    }

    func testOversizedEventDroppedWithoutSending() async throws {
        let q = makeQueue()
        let big = ActivityEvent.agent(kind: .error, message: String(repeating: "x", count: 9000), at: Date())
        try await q.enqueue(big)
        let t = FakeTransport()
        let r = try await BatchUploader(sleeper: RecordingSleeper()).flush(queue: q, client: client(t), gate: gate)
        XCTAssertTrue(r.completed)
        XCTAssertEqual(r.droppedInvalid, 1)
        XCTAssertEqual(t.requests.count, 0)
    }

    func testNonConsentedItemsPurgedBeforeUpload() async throws {
        let q = makeQueue()
        try await q.enqueue([.location(LocationPoint(latitude: 1, longitude: 1, recordedAt: Date())), battery(1)])
        let t = FakeTransport()
        t.on("POST device/events", status: 202, json: #"{"accepted":1,"duplicates":0}"#)
        let r = try await BatchUploader(sleeper: RecordingSleeper())
            .flush(queue: q, client: client(t), gate: ConsentGate(scopes: [.deviceInfo]))
        XCTAssertEqual(r.droppedForConsent, 1)
        XCTAssertEqual(t.count("POST device/locations"), 0)
    }

    func testLocations403DropsLocations() async throws {
        let q = makeQueue()
        try await q.enqueue([.location(LocationPoint(latitude: 1, longitude: 1, recordedAt: Date()))])
        let t = FakeTransport()
        t.on("POST device/locations", status: 403, json: #"{"statusCode":403,"error":"ConsentRequired","details":[]}"#)
        let r = try await BatchUploader(sleeper: RecordingSleeper()).flush(queue: q, client: client(t), gate: gate)
        XCTAssertTrue(r.completed)
        XCTAssertEqual(r.droppedForConsent, 1)
    }

    func testUnauthorizedPropagates() async throws {
        let q = makeQueue()
        try await q.enqueue([battery(1)])
        let t = FakeTransport()
        t.on("POST device/events", status: 401)
        do {
            _ = try await BatchUploader(sleeper: RecordingSleeper()).flush(queue: q, client: client(t), gate: gate)
            XCTFail()
        } catch { XCTAssertEqual(error as? APIError, .unauthorized(message: nil)) }
        let c = await q.count
        XCTAssertEqual(c, 1)
    }
}
