import XCTest
@testable import CustosKit

final class APIClientTests: XCTestCase {
    func testEnrollSendsNormalizedCodeWithoutAuth() async throws {
        let t = FakeTransport()
        t.on("POST device/enroll", status: 201, json: enrollJSON())
        let client = APIClient(baseURL: baseURL, transport: t)
        let req = EnrollRequest(pairingCode: "k7q2 9mzx", deviceName: "iPhone", model: "m", osVersion: "iOS 17",
                                agentVersion: "1.0.0",
                                consent: ConsentPayload(policyVersion: "2026-11-01", acceptedBy: "Ana", acceptedAt: Date(),
                                                        scopes: [.deviceInfo]))
        let r = try await client.enroll(req)
        XCTAssertEqual(r.deviceToken, "tok_abc")
        XCTAssertEqual(r.policy.version, 7)
        let sent = t.requests[0]
        XCTAssertEqual(sent.url.absoluteString, "https://custos.example.ro/api/v1/device/enroll")
        XCTAssertNil(sent.headers["Authorization"])
        XCTAssertEqual(sent.headers["Content-Type"], "application/json; charset=utf-8")
        XCTAssertEqual(bodyJSON(sent)?["pairingCode"], "K7Q29MZX")
    }

    func testDeviceAuthorizationHeader() async throws {
        let t = FakeTransport()
        t.on("POST device/heartbeat", status: 200,
             json: #"{"serverTime":"2026-11-29T14:00:00.000Z","pendingCommands":1,"policyVersion":7,"heartbeatIntervalSec":300}"#)
        let client = APIClient(baseURL: baseURL, transport: t, deviceToken: "tok_abc")
        let r = try await client.heartbeat(HeartbeatRequest(agentVersion: "1.0.0", osVersion: "iOS 17",
                                                            battery: BatteryInfo(level: 0.5, charging: true),
                                                            network: .wifi, permissions: []))
        XCTAssertEqual(r.pendingCommands, 1)
        XCTAssertEqual(t.requests[0].headers["Authorization"], "Device tok_abc")
    }

    func testAuthenticatedCallWithoutTokenThrowsNotEnrolled() async {
        let client = APIClient(baseURL: baseURL, transport: FakeTransport())
        do { _ = try await client.policy(); XCTFail() } catch { XCTAssertEqual(error as? APIError, .notEnrolled) }
    }

    func testEvents403ConsentRequiredMapping() async {
        let t = FakeTransport()
        t.on("POST device/events", status: 403,
             json: #"{"statusCode":403,"error":"ConsentRequired","message":"no consent","details":[{"type":"USB","requiredScope":"USB"}]}"#)
        let client = APIClient(baseURL: baseURL, transport: t, deviceToken: "x")
        do {
            _ = try await client.uploadEvents([ActivityEvent.agent(kind: .started, at: Date())])
            XCTFail("expected error")
        } catch {
            XCTAssertEqual(error as? APIError, .consentRequired([ConsentViolation(type: "USB", requiredScope: "USB")]))
        }
    }

    func testStatusMapping() {
        func map(_ s: Int, _ body: String = "{}", _ h: [String: String] = [:]) -> APIError {
            APIError.from(response: HTTPResponse(statusCode: s, headers: h, body: Data(body.utf8)))
        }
        XCTAssertEqual(map(401), .unauthorized(message: nil))
        XCTAssertEqual(map(403, #"{"statusCode":403,"error":"Forbidden","message":"nope"}"#), .forbidden(message: "nope"))
        XCTAssertEqual(map(404, #"{"statusCode":404,"error":"Not Found","message":"unknown code"}"#), .notFound(message: "unknown code"))
        XCTAssertEqual(map(409, #"{"statusCode":409,"error":"PolicyVersionMismatch","message":"m"}"#), .policyVersionMismatch(message: "m"))
        XCTAssertEqual(map(409, #"{"statusCode":409,"error":"Conflict","message":"used"}"#), .conflict(message: "used"))
        XCTAssertEqual(map(410), .revoked)
        XCTAssertEqual(map(429, "{}", ["retry-after": "42"]), .rateLimited(retryAfter: 42))
        XCTAssertEqual(map(429), .rateLimited(retryAfter: nil))
        XCTAssertEqual(map(503), .server(statusCode: 503, message: nil))
        XCTAssertEqual(map(400, #"{"statusCode":400,"error":"Bad Request","message":["a","b"]}"#),
                       .validation(message: "a; b", details: nil))
    }

    func testRetryAfterHTTPDate() {
        let now = date("2026-11-29T14:00:00.000Z")
        XCTAssertEqual(APIError.parseRetryAfter("Sun, 29 Nov 2026 14:00:30 GMT", now: now), 30)
        XCTAssertNil(APIError.parseRetryAfter("soon"))
        XCTAssertEqual(APIError.parseRetryAfter(" 5 "), 5)
    }

    func testTransportFailureMapsToTransportError() async {
        let client = APIClient(baseURL: baseURL, transport: FakeTransport(), deviceToken: "x") // no routes
        do { _ = try await client.policy(); XCTFail() } catch {
            guard case .transport = error as? APIError else { return XCTFail("\(error)") }
        }
    }

    func testPolicyTextQueryAndCommandsResult() async throws {
        let t = FakeTransport()
        t.on("GET device/policy-text", status: 200,
             json: #"{"policyVersion":"2026-11-01","language":"ro","title":"T","body":"B","scopes":[{"scope":"LOCATION","title":"Localizare","description":"d"}]}"#)
        t.on("POST device/commands/c1/result", status: 204, json: "")
        let client = APIClient(baseURL: baseURL, transport: t, deviceToken: "x")
        let text = try await client.policyText(lang: "en")
        XCTAssertEqual(text.scopes.first?.scope, .location)
        XCTAssertEqual(t.requests[0].url.query, "lang=en")
        try await client.reportCommandResult(id: "c1", result: .failed("unsupported on iOS"))
        XCTAssertEqual(bodyJSON(t.requests[1])?["status"], "FAILED")
    }

    func testUrlSessionTransportRefusesPlainHTTP() async {
        let t = URLSessionTransport()
        do {
            _ = try await t.send(HTTPRequest(method: .get, url: URL(string: "http://custos.example.ro/api/v1/health")!))
            XCTFail()
        } catch { XCTAssertTrue(error is TransportError) }
    }
}
