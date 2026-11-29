import Foundation
import XCTest
@testable import CustosKit

/// Scriptable fake transport: route by "METHOD /path" (path relative to /api/v1), records every request.
final class FakeTransport: HTTPTransport, @unchecked Sendable {
    typealias Handler = @Sendable (HTTPRequest) throws -> HTTPResponse
    private let lock = NSLock()
    private var routes: [String: [Handler]] = [:]
    private(set) var requests: [HTTPRequest] = []

    /// Queue responses for a route; the last one is reused when exhausted.
    func on(_ route: String, _ handler: @escaping Handler) {
        lock.lock(); routes[route, default: []].append(handler); lock.unlock()
    }

    func on(_ route: String, status: Int, json: String = "{}", headers: [String: String] = [:]) {
        on(route) { _ in HTTPResponse(statusCode: status, headers: headers, body: Data(json.utf8)) }
    }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        try respond(request)
    }

    private func respond(_ request: HTTPRequest) throws -> HTTPResponse {
        let path = request.url.path.replacingOccurrences(of: "/api/v1/", with: "")
        let key = "\(request.method.rawValue) \(path)"
        let handler: Handler? = lock.withLock {
            requests.append(request)
            guard var list = routes[key], !list.isEmpty else { return nil }
            let h = list.count > 1 ? list.removeFirst() : list[0]
            routes[key] = list
            return h
        }
        guard let handler else { throw TransportError("no route for \(key)") }
        return try handler(request)
    }

    func requests(for route: String) -> [HTTPRequest] {
        lock.lock(); defer { lock.unlock() }
        return requests.filter { "\($0.method.rawValue) \($0.url.path.replacingOccurrences(of: "/api/v1/", with: ""))" == route }
    }

    func count(_ route: String) -> Int { requests(for: route).count }
}

/// Records sleeps instead of waiting.
final class RecordingSleeper: Sleeper, @unchecked Sendable {
    private let lock = NSLock()
    private(set) var sleeps: [TimeInterval] = []
    func sleep(seconds: TimeInterval) async throws {
        lock.withLock { sleeps.append(seconds) }
    }
}

/// Mutable clock for bounds / expiry tests.
final class TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var current: Date
    init(_ start: Date) { current = start }
    var now: Date { lock.lock(); defer { lock.unlock() }; return current }
    func advance(_ seconds: TimeInterval) { lock.lock(); current += seconds; lock.unlock() }
}

func tempDir() -> URL {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("custoskit-tests-\(UUID().uuidString)")
    try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}

func date(_ iso: String) -> Date { ISO8601.date(from: iso)! }

let baseURL = URL(string: "https://custos.example.ro/api/v1")!

func policyJSON(version: Int = 7, scopes: [String] = ["DEVICE_INFO", "LOCATION", "PARENTAL_CONTROLS"],
                geofences: String = "[]", downtime: String = "null") -> String {
    """
    {"version":\(version),"heartbeatIntervalSec":300,"locationIntervalSec":900,
     "consentedScopes":[\(scopes.map { "\"\($0)\"" }.joined(separator: ","))],
     "geofences":\(geofences),
     "appLimits":[{"packageName":"com.zhiliaoapp.musically","dailyMinutes":60}],
     "blockedApps":["com.example.game"],
     "downtime":\(downtime),
     "watchedFolders":[],"screenshotOnDemand":false}
    """
}

func enrollJSON(scopes: [String] = ["DEVICE_INFO", "LOCATION", "PARENTAL_CONTROLS"]) -> String {
    #"{"deviceId":"11111111-1111-4111-8111-111111111111","deviceToken":"tok_abc","heartbeatIntervalSec":300,"policy":"# + policyJSON(scopes: scopes) + "}"
}

func bodyJSON(_ r: HTTPRequest) -> JSONValue? {
    guard let b = r.body else { return nil }
    return try? CustosJSON.makeDecoder().decode(JSONValue.self, from: b)
}

extension XCTestCase {
    func makeAgent(transport: FakeTransport, dir: URL = tempDir(), tokens: TokenStore = InMemoryTokenStore(),
                   sleeper: RecordingSleeper = RecordingSleeper(), clock: TestClock? = nil) -> AgentCore {
        let uploader = BatchUploader(backoff: BackoffPolicy(base: 1, cap: 60, maxAttempts: 4), sleeper: sleeper,
                                     random: { 0.5 })
        if let clock {
            return AgentCore(paths: AgentPaths(root: dir), tokenStore: tokens, transport: transport,
                             uploader: uploader, now: { clock.now })
        }
        return AgentCore(paths: AgentPaths(root: dir), tokenStore: tokens, transport: transport, uploader: uploader)
    }

    func enrolledAgent(transport: FakeTransport, dir: URL = tempDir(), tokens: TokenStore = InMemoryTokenStore(),
                       sleeper: RecordingSleeper = RecordingSleeper(),
                       scopes: Set<ConsentScope> = [.deviceInfo, .location, .parentalControls]) async throws -> AgentCore {
        transport.on("POST device/enroll", status: 201, json: enrollJSON())
        let agent = makeAgent(transport: transport, dir: dir, tokens: tokens, sleeper: sleeper)
        try await agent.enroll(serverURL: baseURL, pairingCode: "k7q2-9mzx",
                               device: DeviceDescription(deviceName: "iPhone Ana", model: "iPhone15,2", osVersion: "iOS 17.2"),
                               policyVersion: "2026-11-01", acceptedBy: "Ana Popescu", scopes: scopes)
        return agent
    }
}
