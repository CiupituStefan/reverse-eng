import Foundation

/// Pairing code: 8 chars `[A-Z2-9]`, displayed with a dash (`K7Q2-9MZX`). Contract 3.1.
public enum PairingCode {
    public static let allowed = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789")

    /// Strips dashes / whitespace and uppercases (same normalisation as the server).
    public static func normalize(_ raw: String) -> String {
        raw.uppercased().filter { !$0.isWhitespace && $0 != "-" }
    }

    public static func isValid(_ raw: String) -> Bool {
        let n = normalize(raw)
        return n.count == 8 && n.allSatisfy { allowed.contains($0) }
    }

    /// `K7Q29MZX` → `K7Q2-9MZX` (for display / live formatting of the text field).
    public static func display(_ raw: String) -> String {
        let n = String(normalize(raw).prefix(8))
        guard n.count > 4 else { return n }
        return n.prefix(4) + "-" + n.dropFirst(4)
    }
}

public enum ServerURLError: Error, Equatable, Sendable {
    case invalid
    case insecureScheme
}

/// Normalises what the user types (or what a deep link carries) into the API base URL.
/// Accepts `custos.example.ro`, `https://custos.example.ro`, `https://custos.example.ro/api/v1/`.
/// Result always ends with `/api/v1`. Only https is accepted (rule 6.7), except loopback for development.
public enum ServerURL {
    public static func normalize(_ raw: String, allowInsecureLoopback: Bool = true) throws -> URL {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { throw ServerURLError.invalid }
        if !s.contains("://") { s = "https://" + s }
        guard var comps = URLComponents(string: s), let scheme = comps.scheme?.lowercased(),
              let host = comps.host, !host.isEmpty else { throw ServerURLError.invalid }
        let loopback = ["localhost", "127.0.0.1", "::1"].contains(host.lowercased())
        if scheme != "https" && !(scheme == "http" && loopback && allowInsecureLoopback) {
            throw ServerURLError.insecureScheme
        }
        comps.scheme = scheme
        comps.query = nil
        comps.fragment = nil
        var path = comps.path
        while path.hasSuffix("/") { path.removeLast() }
        if !path.hasSuffix("/api/v1") { path += "/api/v1" }
        comps.path = path
        guard let url = comps.url else { throw ServerURLError.invalid }
        return url
    }
}

/// `custos://enroll?server=<base>&code=<code>` — produced by the dashboard QR (contract 4.2).
public struct EnrollDeepLink: Sendable, Equatable {
    public var serverURL: URL
    public var pairingCode: String

    public enum ParseError: Error, Equatable, Sendable {
        case wrongScheme, wrongAction, missingServer, missingCode, invalidCode
        case invalidServer(ServerURLError)
    }

    public static func parse(_ url: URL) throws -> EnrollDeepLink {
        guard url.scheme?.lowercased() == "custos" else { throw ParseError.wrongScheme }
        guard let comps = URLComponents(url: url, resolvingAgainstBaseURL: false) else { throw ParseError.wrongAction }
        // `custos://enroll?...` → host == "enroll"; also tolerate `custos:enroll?...` / `custos:///enroll`.
        let action = (comps.host?.isEmpty == false ? comps.host! : comps.path.trimmingCharacters(in: ["/"]))
        guard action.lowercased() == "enroll" else { throw ParseError.wrongAction }
        let items = comps.queryItems ?? []
        guard let server = items.first(where: { $0.name == "server" })?.value, !server.isEmpty else {
            throw ParseError.missingServer
        }
        guard let code = items.first(where: { $0.name == "code" })?.value, !code.isEmpty else {
            throw ParseError.missingCode
        }
        guard PairingCode.isValid(code) else { throw ParseError.invalidCode }
        let base: URL
        do { base = try ServerURL.normalize(server) } catch let e as ServerURLError {
            throw ParseError.invalidServer(e)
        }
        return EnrollDeepLink(serverURL: base, pairingCode: PairingCode.normalize(code))
    }

    public static func parse(_ string: String) throws -> EnrollDeepLink {
        guard let url = URL(string: string.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            throw ParseError.wrongScheme
        }
        return try parse(url)
    }
}
