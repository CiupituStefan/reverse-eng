import Foundation

/// What the agent must remember after enrolment. The token is a secret: only stored via `TokenStore`.
public struct DeviceCredentials: Codable, Sendable, Equatable {
    public var deviceId: String
    public var deviceToken: String
    /// Base URL including `/api/v1`.
    public var serverURL: URL

    public init(deviceId: String, deviceToken: String, serverURL: URL) {
        self.deviceId = deviceId
        self.deviceToken = deviceToken
        self.serverURL = serverURL
    }
}

public protocol TokenStore: Sendable {
    func load() throws -> DeviceCredentials?
    func save(_ credentials: DeviceCredentials) throws
    func delete() throws
}

/// For tests and previews.
public final class InMemoryTokenStore: TokenStore, @unchecked Sendable {
    private let lock = NSLock()
    private var value: DeviceCredentials?

    public init(_ value: DeviceCredentials? = nil) { self.value = value }

    public func load() throws -> DeviceCredentials? { lock.lock(); defer { lock.unlock() }; return value }
    public func save(_ credentials: DeviceCredentials) throws { lock.lock(); value = credentials; lock.unlock() }
    public func delete() throws { lock.lock(); value = nil; lock.unlock() }
}

#if canImport(Security)
import Security

public struct KeychainError: Error, Sendable, Equatable {
    public let status: Int32
}

/// Keychain-backed store. `accessGroup` lets the app and its extensions share the item
/// (requires the `keychain-access-groups` entitlement with the same group).
/// Uses `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` so background refresh works
/// after the first unlock, and the token never leaves the device in backups.
public final class KeychainTokenStore: TokenStore, @unchecked Sendable {
    private let service: String
    private let account: String
    private let accessGroup: String?

    public init(service: String = "ro.custos.agent", account: String = "device-credentials",
                accessGroup: String? = nil) {
        self.service = service
        self.account = account
        self.accessGroup = accessGroup
    }

    private func baseQuery() -> [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        if let accessGroup { q[kSecAttrAccessGroup as String] = accessGroup }
        return q
    }

    public func load() throws -> DeviceCredentials? {
        var q = baseQuery()
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = out as? Data else { throw KeychainError(status: status) }
        return try JSONDecoder().decode(DeviceCredentials.self, from: data)
    }

    public func save(_ credentials: DeviceCredentials) throws {
        let data = try JSONEncoder().encode(credentials)
        let attrs: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemUpdate(baseQuery() as CFDictionary, attrs as CFDictionary)
        if status == errSecItemNotFound {
            var add = baseQuery()
            for (k, v) in attrs { add[k] = v }
            let addStatus = SecItemAdd(add as CFDictionary, nil)
            guard addStatus == errSecSuccess else { throw KeychainError(status: addStatus) }
        } else if status != errSecSuccess {
            throw KeychainError(status: status)
        }
    }

    public func delete() throws {
        let status = SecItemDelete(baseQuery() as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainError(status: status) }
    }
}
#endif
