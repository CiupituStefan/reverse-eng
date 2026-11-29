import Foundation

/// Typed client for the device API (section 3). All methods throw `APIError` only.
public struct APIClient: Sendable {
    /// Base URL including `/api/v1`, e.g. `https://custos.example.ro/api/v1`.
    public let baseURL: URL
    public let transport: HTTPTransport
    /// Device token for `Authorization: Device <token>`; nil before enrolment.
    public var deviceToken: String?
    public var userAgent: String

    public init(baseURL: URL, transport: HTTPTransport, deviceToken: String? = nil,
                userAgent: String = "CustosAgent-iOS/\(CustosKitInfo.agentVersion)") {
        self.baseURL = baseURL
        self.transport = transport
        self.deviceToken = deviceToken
        self.userAgent = userAgent
    }

    // MARK: endpoints

    /// 3.1 — no auth; the pairing code is the credential.
    public func enroll(_ request: EnrollRequest) async throws -> EnrollResponse {
        var req = request
        req.pairingCode = PairingCode.normalize(req.pairingCode)
        return try await send(.post, "device/enroll", body: req, authenticated: false)
    }

    /// 3.2 — no auth.
    public func policyText(lang: String = "ro") async throws -> PolicyText {
        try await send(.get, "device/policy-text", query: [URLQueryItem(name: "lang", value: lang)],
                       authenticated: false)
    }

    /// 3.3
    public func heartbeat(_ request: HeartbeatRequest) async throws -> HeartbeatResponse {
        try await send(.post, "device/heartbeat", body: request)
    }

    /// 3.4 — 1..500 events.
    public func uploadEvents(_ events: [ActivityEvent]) async throws -> EventsResponse {
        precondition(!events.isEmpty && events.count <= 500, "events batch must be 1..500")
        return try await send(.post, "device/events", body: EventsBatch(events: events))
    }

    /// 3.5 — 1..500 points.
    public func uploadLocations(_ points: [LocationPoint]) async throws -> LocationsResponse {
        precondition(!points.isEmpty && points.count <= 500, "locations batch must be 1..500")
        return try await send(.post, "device/locations", body: LocationsBatch(locations: points))
    }

    /// 3.6
    public func policy() async throws -> DevicePolicy {
        try await send(.get, "device/policy")
    }

    /// 3.7 — returns pending commands (server marks them DELIVERED).
    public func commands() async throws -> [DeviceCommand] {
        let r: CommandsResponse = try await send(.get, "device/commands")
        return r.commands
    }

    /// 3.8
    public func reportCommandResult(id: String, result: CommandResult) async throws {
        let _: Empty = try await send(.post, "device/commands/\(id)/result", body: result)
    }

    /// 3.11
    public func registerPushToken(_ token: String) async throws {
        let _: Empty = try await send(.post, "device/push-token", body: PushTokenRequest(provider: .apns, token: token))
    }

    /// 3.12
    public func updateConsent(_ request: ConsentUpdateRequest) async throws {
        let _: Empty = try await send(.put, "device/consent", body: request)
    }

    /// 3.13 — self-unenroll.
    public func unenroll() async throws {
        let _: Empty = try await send(.delete, "device")
    }

    // 3.9 (screenshots) and 3.10 (application inventory) are intentionally not implemented:
    // neither is possible on stock iOS through public APIs. See ios/README.md.

    // MARK: plumbing

    struct Empty: Decodable {}
    private struct NoBody: Encodable {}

    private func send<Response: Decodable>(_ method: HTTPMethod, _ path: String, query: [URLQueryItem] = [],
                                           authenticated: Bool = true) async throws -> Response {
        try await send(method, path, body: Optional<NoBody>.none, query: query, authenticated: authenticated)
    }

    private func send<Body: Encodable, Response: Decodable>(_ method: HTTPMethod, _ path: String, body: Body?,
                                                            query: [URLQueryItem] = [],
                                                            authenticated: Bool = true) async throws -> Response {
        var headers = ["Accept": "application/json", "User-Agent": userAgent]
        if authenticated {
            guard let token = deviceToken else { throw APIError.notEnrolled }
            headers["Authorization"] = "Device \(token)"
        }
        var data: Data?
        if let body {
            do { data = try CustosJSON.makeEncoder().encode(body) } catch {
                throw APIError.decoding("encode: \(error)")
            }
            headers["Content-Type"] = "application/json; charset=utf-8"
        }
        let request = HTTPRequest(method: method, url: makeURL(path, query: query), headers: headers, body: data)

        let response: HTTPResponse
        do {
            response = try await transport.send(request)
        } catch let e as TransportError {
            throw APIError.transport(e.message)
        } catch {
            throw APIError.transport(String(describing: error))
        }

        guard (200..<300).contains(response.statusCode) else {
            throw APIError.from(response: response)
        }
        if Response.self == Empty.self {
            return Empty() as! Response
        }
        do {
            return try CustosJSON.makeDecoder().decode(Response.self, from: response.body)
        } catch {
            throw APIError.decoding(String(describing: error))
        }
    }

    func makeURL(_ path: String, query: [URLQueryItem]) -> URL {
        var url = baseURL
        for part in path.split(separator: "/") { url.appendPathComponent(String(part)) }
        guard !query.isEmpty, var comps = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url }
        comps.queryItems = query
        return comps.url ?? url
    }
}

public enum CustosKitInfo {
    public static let agentVersion = "1.0.0"
    /// Scopes the iOS agent can technically honour through public APIs.
    /// APP_USAGE / APP_INVENTORY / WEB_HISTORY / SESSIONS / USB / PRINT / FILES / NETWORK / SCREENSHOTS
    /// cannot be collected on stock iOS — see README "Not possible on iOS".
    public static let supportedScopes: [ConsentScope] = [.deviceInfo, .location, .parentalControls]
}
