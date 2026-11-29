import Foundation

/// Error mapping for the status table at the top of API_DOCUMENTATION.md.
public enum APIError: Error, Sendable, Equatable {
    /// 400 — `details` lists invalid fields.
    case validation(message: String?, details: JSONValue?)
    /// 401 — missing / invalid credentials.
    case unauthorized(message: String?)
    /// 403 with `error: "ConsentRequired"` — the batch contained a type without consent.
    case consentRequired([ConsentViolation])
    /// 403 other.
    case forbidden(message: String?)
    /// 404.
    case notFound(message: String?)
    /// 409 with `error: "PolicyVersionMismatch"`.
    case policyVersionMismatch(message: String?)
    /// 409 other (e.g. pairing code used / expired).
    case conflict(message: String?)
    /// 410 — device revoked: stop collection, wipe token and queue.
    case revoked
    /// 429 — `Retry-After` in seconds, if present.
    case rateLimited(retryAfter: TimeInterval?)
    /// 5xx or any other unexpected status.
    case server(statusCode: Int, message: String?)
    /// No HTTP response (offline, DNS, TLS…).
    case transport(String)
    /// Response could not be decoded.
    case decoding(String)
    /// Called an authenticated endpoint without credentials stored.
    case notEnrolled

    /// Whether retrying the same request later can succeed (network / 5xx / 429).
    public var isRetryable: Bool {
        switch self {
        case .transport, .rateLimited, .server: return true
        default: return false
        }
    }

    public static func from(response: HTTPResponse) -> APIError {
        let body = try? CustosJSON.makeDecoder().decode(APIErrorBody.self, from: response.body)
        let message = body?.message
        switch response.statusCode {
        case 400:
            return .validation(message: message, details: body?.details)
        case 401:
            return .unauthorized(message: message)
        case 403:
            if body?.error == "ConsentRequired" {
                var violations: [ConsentViolation] = []
                if let arr = body?.details?.arrayValue {
                    for item in arr {
                        if let t = item["type"]?.stringValue, let s = item["requiredScope"]?.stringValue {
                            violations.append(ConsentViolation(type: t, requiredScope: s))
                        }
                    }
                }
                return .consentRequired(violations)
            }
            return .forbidden(message: message)
        case 404:
            return .notFound(message: message)
        case 409:
            if body?.error == "PolicyVersionMismatch" { return .policyVersionMismatch(message: message) }
            return .conflict(message: message)
        case 410:
            return .revoked
        case 429:
            return .rateLimited(retryAfter: parseRetryAfter(response.header("Retry-After")))
        default:
            return .server(statusCode: response.statusCode, message: message)
        }
    }

    /// `Retry-After` is seconds per the contract; HTTP-date form is accepted too.
    public static func parseRetryAfter(_ value: String?, now: Date = Date()) -> TimeInterval? {
        guard let v = value?.trimmingCharacters(in: .whitespaces), !v.isEmpty else { return nil }
        if let secs = Double(v), secs >= 0 { return secs }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "GMT")
        f.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        if let d = f.date(from: v) { return max(0, d.timeIntervalSince(now)) }
        return nil
    }
}

extension APIError: LocalizedError {
    public var errorDescription: String? {
        switch self {
        case .validation(let m, _): return "Date invalide: \(m ?? "")"
        case .unauthorized: return "Autentificare eșuată (token invalid)."
        case .consentRequired(let v): return "Lipsește consimțământul pentru: \(v.map(\.requiredScope).joined(separator: ", "))"
        case .forbidden(let m): return "Acces interzis. \(m ?? "")"
        case .notFound(let m): return "Nu a fost găsit. \(m ?? "")"
        case .policyVersionMismatch: return "Nota de transparență s-a schimbat. Reîncărcați și acceptați din nou."
        case .conflict(let m): return "Conflict: \(m ?? "codul de asociere a fost deja folosit sau a expirat.")"
        case .revoked: return "Dispozitivul a fost deconectat de administrator."
        case .rateLimited(let r): return "Prea multe cereri. Reîncercare în \(Int(r ?? 0)) s."
        case .server(let c, let m): return "Eroare server \(c). \(m ?? "")"
        case .transport(let m): return "Eroare de rețea: \(m)"
        case .decoding(let m): return "Răspuns invalid: \(m)"
        case .notEnrolled: return "Dispozitivul nu este înrolat."
        }
    }
}
