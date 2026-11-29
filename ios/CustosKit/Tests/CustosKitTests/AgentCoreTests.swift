import XCTest
@testable import CustosKit

final class AgentCoreTests: XCTestCase {
    let hbOK = #"{"serverTime":"2026-11-29T14:00:00.000Z","pendingCommands":0,"policyVersion":7,"heartbeatIntervalSec":300}"#
    let hbReq = HeartbeatRequest(agentVersion: "1.0.0", osVersion: "iOS 17", battery: nil, network: .wifi, permissions: [])

    func testEnrollPersistsCredentialsStateAndPolicy() async throws {
        let t = FakeTransport()
        let tokens = InMemoryTokenStore()
        let dir = tempDir()
        let agent = try await enrolledAgent(transport: t, dir: dir, tokens: tokens,
                                            scopes: [.location, .appUsage, .webHistory]) // unsupported ones dropped
        let status = await agent.status
        XCTAssertEqual(status, .active(deviceId: "11111111-1111-4111-8111-111111111111"))
        XCTAssertEqual(try tokens.load()?.deviceToken, "tok_abc")
        let body = bodyJSON(t.requests(for: "POST device/enroll")[0])
        XCTAssertEqual(body?["platform"], "IOS")
        XCTAssertEqual(body?["pairingCode"], "K7Q29MZX")
        // DEVICE_INFO forced, APP_USAGE / WEB_HISTORY removed (not possible on iOS).
        XCTAssertEqual(body?["consent"]?["scopes"], ["DEVICE_INFO", "LOCATION"])
        XCTAssertEqual(body?["consent"]?["policyVersion"], "2026-11-01")
        XCTAssertTrue(FileManager.default.fileExists(atPath: dir.appendingPathComponent("policy.json").path))
        // AGENT STARTED queued.
        let q = await agent.queue.count
        XCTAssertEqual(q, 1)

        // A fresh instance restores the enrolled state from disk + token store.
        let again = makeAgent(transport: t, dir: dir, tokens: tokens)
        let s2 = await again.status
        XCTAssertEqual(s2, .active(deviceId: "11111111-1111-4111-8111-111111111111"))
        let pv = again.policyCache.version
        XCTAssertEqual(pv, 7)
    }

    func testEnrollRejectsInvalidPairingCodeLocally() async {
        let t = FakeTransport()
        let agent = makeAgent(transport: t)
        do {
            try await agent.enroll(serverURL: baseURL, pairingCode: "K7Q2-9MZ", device: DeviceDescription(deviceName: "a", model: "b", osVersion: "c"),
                                   policyVersion: "v", acceptedBy: "x", scopes: [])
            XCTFail()
        } catch { guard case .validation = error as? APIError else { return XCTFail() } }
        XCTAssertEqual(t.requests.count, 0)
    }

    func testEnrollPolicyVersionMismatchLeavesAgentUnenrolled() async {
        let t = FakeTransport()
        t.on("POST device/enroll", status: 409, json: #"{"statusCode":409,"error":"PolicyVersionMismatch","message":"x"}"#)
        let tokens = InMemoryTokenStore()
        let agent = makeAgent(transport: t, tokens: tokens)
        do {
            try await agent.enroll(serverURL: baseURL, pairingCode: "K7Q2-9MZX", device: DeviceDescription(deviceName: "a", model: "b", osVersion: "c"),
                                   policyVersion: "old", acceptedBy: "x", scopes: [])
            XCTFail()
        } catch { XCTAssertEqual(error as? APIError, .policyVersionMismatch(message: "x")) }
        let s = await agent.status
        XCTAssertEqual(s, .notEnrolled)
        XCTAssertNil(try tokens.load())
    }

    func testRecordIsConsentGated() async throws {
        let t = FakeTransport()
        let agent = try await enrolledAgent(transport: t, scopes: [.deviceInfo])
        let usb = ActivityEvent(type: .usb, occurredAt: Date(), data: ["kind": "CONNECTED", "deviceName": "x"])
        let ok1 = try await agent.record(usb)
        let ok2 = try await agent.record(LocationPoint(latitude: 44, longitude: 26, recordedAt: Date()))
        let ok3 = try await agent.record(.policyViolation(rule: .limitReached, at: Date()))
        let ok4 = try await agent.record(.battery(level: 0.5, charging: false, at: Date()))
        XCTAssertFalse(ok1); XCTAssertFalse(ok2); XCTAssertFalse(ok3); XCTAssertTrue(ok4)
    }

    func testServerConsentIsIntersectedWithLocalConsent() async throws {
        let t = FakeTransport()
        let agent = try await enrolledAgent(transport: t, scopes: [.deviceInfo, .location, .parentalControls])
        t.on("GET device/policy", status: 200, json: policyJSON(version: 8, scopes: ["DEVICE_INFO"]))
        try await agent.refreshPolicy()
        let gate = await agent.consentGate
        XCTAssertEqual(gate.scopes, [.deviceInfo])
    }

    func testEvents403ConsentRequiredDropsOffendingTypeAndContinues() async throws {
        let t = FakeTransport()
        let agent = try await enrolledAgent(transport: t)
        try await agent.record(.geofence(id: "g1", transition: .enter, at: Date()))
        // Server says GEOFENCE (LOCATION) is no longer consented, then accepts the rest.
        t.on("POST device/events", status: 403,
             json: #"{"statusCode":403,"error":"ConsentRequired","message":"m","details":[{"type":"GEOFENCE","requiredScope":"LOCATION"}]}"#)
        t.on("POST device/events", status: 202, json: #"{"accepted":1,"duplicates":0}"#)
        let report = try await agent.flush()
        XCTAssertTrue(report.completed)
        XCTAssertEqual(report.droppedForConsent, 1)
        XCTAssertEqual(report.eventsAccepted, 1)
        let second = t.requests(for: "POST device/events")[1]
        XCTAssertEqual(bodyJSON(second)?["events"]?.arrayValue?.count, 1)
        XCTAssertEqual(bodyJSON(second)?["events"]?.arrayValue?.first?["type"], "AGENT")
        let remaining = await agent.queue.count
        XCTAssertEqual(remaining, 0)
    }

    func test410WipesTokenQueuePolicyAndStopsCollection() async throws {
        let t = FakeTransport()
        let tokens = InMemoryTokenStore()
        let dir = tempDir()
        let agent = try await enrolledAgent(transport: t, dir: dir, tokens: tokens)
        try await agent.record(LocationPoint(latitude: 44.4, longitude: 26.1, recordedAt: Date()))
        try agent.inbox.post(.policyViolation(rule: .limitReached, at: Date()))
        t.on("POST device/heartbeat", status: 410, json: #"{"statusCode":410,"error":"Gone","message":"revoked"}"#)

        let outcome = await agent.sync(heartbeat: hbReq, dispatcher: nil)
        XCTAssertEqual(outcome.error, .revoked)
        let status = await agent.status
        XCTAssertEqual(status, .disconnected)
        XCTAssertNil(try tokens.load())
        let q = await agent.queue.count
        XCTAssertEqual(q, 0)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("queue.json").path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("policy.json").path))
        XCTAssertTrue(agent.inbox.pending().isEmpty)
        // Collection stops.
        let recorded = try await agent.record(.battery(level: 0.3, charging: false, at: Date()))
        XCTAssertFalse(recorded)
        // Disconnected screen survives restart.
        let restarted = makeAgent(transport: t, dir: dir, tokens: tokens)
        let s2 = await restarted.status
        XCTAssertEqual(s2, .disconnected)
        await restarted.resetAfterDisconnect()
        let s3 = await restarted.status
        XCTAssertEqual(s3, .notEnrolled)
    }

    func test410DuringUploadAlsoWipes() async throws {
        let t = FakeTransport()
        let tokens = InMemoryTokenStore()
        let agent = try await enrolledAgent(transport: t, tokens: tokens)
        t.on("POST device/events", status: 410)
        do { _ = try await agent.flush(); XCTFail() } catch { XCTAssertEqual(error as? APIError, .revoked) }
        XCTAssertNil(try tokens.load())
        let s = await agent.status
        XCTAssertEqual(s, .disconnected)
    }

    func testSyncRefreshesPolicyRunsCommandsAndUploads() async throws {
        let t = FakeTransport()
        let agent = try await enrolledAgent(transport: t)
        t.on("POST device/heartbeat", status: 200,
             json: #"{"serverTime":"2026-11-29T14:00:00.000Z","pendingCommands":2,"policyVersion":9,"heartbeatIntervalSec":120}"#)
        t.on("GET device/policy", status: 200, json: policyJSON(version: 9))
        t.on("GET device/commands", status: 200, json: #"{"commands":[{"id":"c1","type":"CAPTURE_SCREENSHOT","payload":{},"createdAt":"2026-11-29T14:00:00.000Z"},{"id":"c2","type":"SYNC_NOW","payload":{},"createdAt":"2026-11-29T14:00:00.000Z"}]}"#)
        t.on("POST device/commands/c1/result", status: 204, json: "")
        t.on("POST device/commands/c2/result", status: 204, json: "")
        t.on("POST device/events", status: 202, json: #"{"accepted":1,"duplicates":0}"#)
        try agent.inbox.post(.policyViolation(rule: .limitReached, detail: "appLimit", at: Date()))

        let handler = FakeHandler()
        let outcome = await agent.sync(heartbeat: hbReq, dispatcher: CommandDispatcher(handler: handler))
        XCTAssertNil(outcome.error)
        XCTAssertTrue(outcome.policyRefreshed)
        XCTAssertEqual(outcome.commandsExecuted, 2)
        XCTAssertEqual(outcome.upload?.eventsAccepted, 1)
        // AGENT STARTED + inbox POLICY_VIOLATION in a single batch.
        XCTAssertEqual(bodyJSON(t.requests(for: "POST device/events")[0])?["events"]?.arrayValue?.count, 2)
        XCTAssertEqual(bodyJSON(t.requests(for: "POST device/commands/c1/result")[0])?["message"], "unsupported on iOS")
        let pv = agent.policyCache.version
        XCTAssertEqual(pv, 9)
        let state = await agent.localState
        XCTAssertEqual(state?.heartbeatIntervalSec, 120)
        XCTAssertNotNil(state?.lastSyncAt)
        XCTAssertEqual(handler.calls, ["sync"])
    }

    func testSyncSkipsPolicyFetchWhenVersionUnchanged() async throws {
        let t = FakeTransport()
        let agent = try await enrolledAgent(transport: t)
        t.on("POST device/heartbeat", status: 200, json: hbOK)
        t.on("POST device/events", status: 202, json: #"{"accepted":1,"duplicates":0}"#)
        let outcome = await agent.sync(heartbeat: hbReq, dispatcher: nil)
        XCTAssertFalse(outcome.policyRefreshed)
        XCTAssertEqual(t.count("GET device/policy"), 0)
        XCTAssertEqual(t.count("GET device/commands"), 0)
    }

    func testChangeConsentPurgesQueueAndSendsPut() async throws {
        let t = FakeTransport()
        let agent = try await enrolledAgent(transport: t)
        try await agent.record(LocationPoint(latitude: 44.4, longitude: 26.1, recordedAt: Date()))
        t.on("PUT device/consent", status: 200, json: "{}")
        t.on("GET device/policy", status: 200, json: policyJSON(version: 8, scopes: ["DEVICE_INFO", "PARENTAL_CONTROLS"]))
        try await agent.changeConsent(scopes: [.parentalControls])
        let body = bodyJSON(t.requests(for: "PUT device/consent")[0])
        XCTAssertEqual(body?["scopes"], ["DEVICE_INFO", "PARENTAL_CONTROLS"])
        XCTAssertEqual(body?["acceptedBy"], "Ana Popescu")
        let locs = await agent.queue.locationCount
        XCTAssertEqual(locs, 0)
        let allowed = try await agent.record(LocationPoint(latitude: 1, longitude: 1, recordedAt: Date()))
        XCTAssertFalse(allowed)
    }

    func testDisconnectWipesEvenWhenOffline() async throws {
        let t = FakeTransport()
        let tokens = InMemoryTokenStore()
        let agent = try await enrolledAgent(transport: t, tokens: tokens)
        // No route for DELETE device → transport error (offline).
        let confirmed = await agent.disconnect()
        XCTAssertFalse(confirmed)
        XCTAssertNil(try tokens.load())
        let s = await agent.status
        XCTAssertEqual(s, .disconnected)
    }

    func testDisconnectConfirmedByServer() async throws {
        let t = FakeTransport()
        let agent = try await enrolledAgent(transport: t)
        t.on("DELETE device", status: 204, json: "")
        let confirmed = await agent.disconnect()
        XCTAssertTrue(confirmed)
        XCTAssertEqual(t.requests(for: "DELETE device")[0].headers["Authorization"], "Device tok_abc")
    }

    func testIngestLocationEmitsGeofenceEvents() async throws {
        let t = FakeTransport()
        let agent = try await enrolledAgent(transport: t)
        t.on("GET device/policy", status: 200, json: policyJSON(
            version: 8, geofences: #"[{"id":"home","name":"Acasă","latitude":44.4268,"longitude":26.1025,"radiusM":150}]"#))
        try await agent.refreshPolicy()
        _ = try await agent.ingestLocation(LocationPoint(latitude: 44.45, longitude: 26.1025, accuracyM: 10, recordedAt: Date())) // ~2.6 km away
        let entered = try await agent.ingestLocation(LocationPoint(latitude: 44.4269, longitude: 26.1025, accuracyM: 10, recordedAt: Date()))
        XCTAssertEqual(entered.count, 1)
        XCTAssertEqual(entered.first?.1, .enter)
        let events = await agent.queue.peekEvents(limit: 10)
        XCTAssertEqual(events.filter { $0.type == .geofence }.count, 1)
        // OS region callback for the same state does not duplicate.
        let dup = try await agent.ingestRegionTransition(geofenceId: "home", transition: .enter)
        XCTAssertFalse(dup)
        let exit = try await agent.ingestRegionTransition(geofenceId: "home", transition: .exit)
        XCTAssertTrue(exit)
    }

    func testPushTokenRegistration() async throws {
        let t = FakeTransport()
        let agent = try await enrolledAgent(transport: t)
        t.on("POST device/push-token", status: 204, json: "")
        try await agent.registerPushToken("abcdef")
        let body = bodyJSON(t.requests(for: "POST device/push-token")[0])
        XCTAssertEqual(body?["provider"], "APNS")
        XCTAssertEqual(body?["token"], "abcdef")
    }
}

final class FakeHandler: CommandHandling, @unchecked Sendable {
    private let lock = NSLock()
    private(set) var calls: [String] = []
    var locateResult = true
    private func log(_ s: String) { lock.lock(); calls.append(s); lock.unlock() }
    func syncNow() async throws { log("sync") }
    func locateNow() async throws -> Bool { log("locate"); return locateResult }
    func refreshPolicy() async throws { log("policy") }
    func showMessage(title: String, body: String) async throws { log("message:\(title)|\(body)") }
}
