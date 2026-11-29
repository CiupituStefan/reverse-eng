import XCTest
@testable import CustosKit

final class CommandDispatcherTests: XCTestCase {
    func cmd(_ type: CommandType, payload: JSONValue = [:], expires: Date? = nil) -> DeviceCommand {
        DeviceCommand(id: UUID().uuidString, type: type, payload: payload, createdAt: Date(), expiresAt: expires)
    }

    func testScreenshotIsFailedUnsupportedOnIOS() async {
        let h = FakeHandler()
        let r = await CommandDispatcher(handler: h).execute(cmd(.captureScreenshot))
        XCTAssertEqual(r, .failed("unsupported on iOS"))
        XCTAssertTrue(h.calls.isEmpty)
    }

    func testEachSupportedCommandCallsHandler() async {
        let h = FakeHandler()
        let d = CommandDispatcher(handler: h)
        let r1 = await d.execute(cmd(.syncNow))
        let r2 = await d.execute(cmd(.locateNow))
        let r3 = await d.execute(cmd(.refreshPolicy))
        let r4 = await d.execute(cmd(.showMessage, payload: ["title": "Salut", "body": "Vino la cină"]))
        XCTAssertEqual([r1.status, r2.status, r3.status, r4.status], [.succeeded, .succeeded, .succeeded, .succeeded])
        XCTAssertEqual(h.calls, ["sync", "locate", "policy", "message:Salut|Vino la cină"])
    }

    func testLocateFailsWithoutConsent() async {
        let h = FakeHandler()
        h.locateResult = false
        let r = await CommandDispatcher(handler: h).execute(cmd(.locateNow))
        XCTAssertEqual(r.status, .failed)
    }

    func testShowMessageRequiresPayload() async {
        let r = await CommandDispatcher(handler: FakeHandler()).execute(cmd(.showMessage, payload: ["title": "x"]))
        XCTAssertEqual(r.status, .failed)
    }

    func testExpiredAndUnknownCommandsFail() async throws {
        let d = CommandDispatcher(handler: FakeHandler())
        let expired = await d.execute(cmd(.syncNow, expires: Date().addingTimeInterval(-1)))
        XCTAssertEqual(expired.status, .failed)
        let unknown = try CustosJSON.makeDecoder().decode(DeviceCommand.self, from: Data(
            #"{"id":"x","type":"WIPE_DEVICE","payload":{},"createdAt":"2026-11-29T14:00:00.000Z"}"#.utf8))
        let r = await d.execute(unknown)
        XCTAssertEqual(r, .failed("unknown command type WIPE_DEVICE"))
    }

    func testRunReportsEveryResultAndToleratesNotFound() async throws {
        let t = FakeTransport()
        t.on("GET device/commands", status: 200, json: #"{"commands":[{"id":"a","type":"REFRESH_POLICY","payload":{},"createdAt":"2026-11-29T14:00:00.000Z"},{"id":"b","type":"LOCATE_NOW","payload":{},"createdAt":"2026-11-29T14:00:00.000Z"}]}"#)
        t.on("POST device/commands/a/result", status: 204, json: "")
        t.on("POST device/commands/b/result", status: 404, json: #"{"statusCode":404,"error":"Not Found"}"#)
        let results = try await CommandDispatcher(handler: FakeHandler())
            .run(client: APIClient(baseURL: baseURL, transport: t, deviceToken: "tok"))
        XCTAssertEqual(results.count, 2)
        XCTAssertEqual(bodyJSON(t.requests(for: "POST device/commands/a/result")[0])?["status"], "SUCCEEDED")
    }

    func testRunPropagatesRevoked() async {
        let t = FakeTransport()
        t.on("GET device/commands", status: 410)
        do {
            _ = try await CommandDispatcher(handler: FakeHandler()).run(client: APIClient(baseURL: baseURL, transport: t, deviceToken: "tok"))
            XCTFail()
        } catch { XCTAssertEqual(error as? APIError, .revoked) }
    }
}
