import Foundation

// Device API payloads — API_DOCUMENTATION.md section 3.
// Property names match the JSON keys exactly (camelCase), so synthesized Codable is used.

// MARK: 3.1 enroll

public struct ConsentPayload: Codable, Sendable, Equatable {
    public var policyVersion: String
    public var acceptedBy: String
    public var acceptedAt: Date
    public var scopes: [ConsentScope]

    public init(policyVersion: String, acceptedBy: String, acceptedAt: Date, scopes: [ConsentScope]) {
        self.policyVersion = policyVersion
        self.acceptedBy = acceptedBy
        self.acceptedAt = acceptedAt
        self.scopes = scopes
    }
}

public struct EnrollRequest: Codable, Sendable, Equatable {
    public var pairingCode: String
    public var platform: Platform
    public var deviceName: String
    public var model: String
    public var osVersion: String
    public var agentVersion: String
    public var hardwareId: String?
    public var consent: ConsentPayload

    public init(pairingCode: String, platform: Platform = .ios, deviceName: String, model: String,
                osVersion: String, agentVersion: String, hardwareId: String? = nil, consent: ConsentPayload) {
        self.pairingCode = pairingCode
        self.platform = platform
        self.deviceName = deviceName
        self.model = model
        self.osVersion = osVersion
        self.agentVersion = agentVersion
        self.hardwareId = hardwareId
        self.consent = consent
    }
}

public struct EnrollResponse: Codable, Sendable, Equatable {
    public var deviceId: String
    public var deviceToken: String
    public var heartbeatIntervalSec: Int
    public var policy: DevicePolicy
}

// MARK: 3.2 policy text

public struct PolicyText: Codable, Sendable, Equatable {
    public struct ScopeText: Codable, Sendable, Equatable {
        public var scope: ConsentScope
        public var title: String
        public var description: String
    }
    public var policyVersion: String
    public var language: String
    public var title: String
    public var body: String
    public var scopes: [ScopeText]
}

// MARK: 3.3 heartbeat

public struct BatteryInfo: Codable, Sendable, Equatable {
    public var level: Double
    public var charging: Bool
    public init(level: Double, charging: Bool) {
        self.level = min(max(level, 0), 1)
        self.charging = charging
    }
}

public struct PermissionReport: Codable, Sendable, Equatable {
    public var name: String
    public var state: PermissionState
    public init(name: String, state: PermissionState) {
        self.name = String(name.prefix(100))
        self.state = state
    }
}

public struct HeartbeatRequest: Codable, Sendable, Equatable {
    public var agentVersion: String
    public var osVersion: String
    public var battery: BatteryInfo?
    public var network: NetworkKind
    public var permissions: [PermissionReport]

    public init(agentVersion: String, osVersion: String, battery: BatteryInfo?, network: NetworkKind,
                permissions: [PermissionReport]) {
        self.agentVersion = agentVersion
        self.osVersion = osVersion
        self.battery = battery
        self.network = network
        self.permissions = Array(permissions.prefix(64))
    }
}

public struct HeartbeatResponse: Codable, Sendable, Equatable {
    public var serverTime: Date
    public var pendingCommands: Int
    public var policyVersion: Int
    public var heartbeatIntervalSec: Int
}

// MARK: 3.4 events

public struct ActivityEvent: Codable, Sendable, Equatable, Identifiable {
    public var clientEventId: String
    public var type: ActivityType
    public var occurredAt: Date
    public var endedAt: Date?
    public var data: JSONValue

    public var id: String { clientEventId }

    public init(clientEventId: String = UUID().uuidString.lowercased(), type: ActivityType, occurredAt: Date,
                endedAt: Date? = nil, data: JSONValue) {
        self.clientEventId = clientEventId
        self.type = type
        self.occurredAt = occurredAt
        self.endedAt = endedAt
        self.data = data
    }

    /// Max serialized size of `data` (contract: ≤ 8 KB).
    public static let maxDataBytes = 8 * 1024

    public var dataSizeBytes: Int {
        (try? CustosJSON.makeEncoder().encode(data).count) ?? Int.max
    }

    // Typed factories for the event types the iOS agent can actually produce.

    public static func battery(level: Double, charging: Bool, at date: Date) -> ActivityEvent {
        ActivityEvent(type: .battery, occurredAt: date,
                      data: ["level": .number(min(max(level, 0), 1)), "charging": .bool(charging)])
    }

    public static func geofence(id: String, transition: GeofenceTransition, at date: Date) -> ActivityEvent {
        ActivityEvent(type: .geofence, occurredAt: date,
                      data: ["geofenceId": .string(id), "transition": .string(transition.rawValue)])
    }

    /// On iOS `packageName` is normally nil: ApplicationTokens are opaque, so the agent
    /// only reports an admin-defined label in `detail`.
    public static func policyViolation(rule: PolicyViolationRule, packageName: String? = nil, detail: String? = nil,
                                       at date: Date) -> ActivityEvent {
        ActivityEvent(type: .policyViolation, occurredAt: date,
                      data: .obj(["rule": .string(rule.rawValue),
                                  "packageName": packageName.map(JSONValue.string),
                                  "detail": detail.map(JSONValue.string)]))
    }

    public static func agent(kind: AgentEventKind, message: String? = nil, at date: Date) -> ActivityEvent {
        ActivityEvent(type: .agent, occurredAt: date,
                      data: .obj(["kind": .string(kind.rawValue), "message": message.map(JSONValue.string)]))
    }
}

public struct EventsBatch: Codable, Sendable, Equatable {
    public var events: [ActivityEvent]
    public init(events: [ActivityEvent]) { self.events = events }
}

public struct EventsResponse: Codable, Sendable, Equatable {
    public var accepted: Int
    public var duplicates: Int
}

// MARK: 3.5 locations

public struct LocationPoint: Codable, Sendable, Equatable, Identifiable {
    public var clientEventId: String
    public var latitude: Double
    public var longitude: Double
    public var accuracyM: Double?
    public var altitudeM: Double?
    public var speedMps: Double?
    public var recordedAt: Date
    public var source: LocationSource

    public var id: String { clientEventId }

    public init(clientEventId: String = UUID().uuidString.lowercased(), latitude: Double, longitude: Double,
                accuracyM: Double? = nil, altitudeM: Double? = nil, speedMps: Double? = nil, recordedAt: Date,
                source: LocationSource = .fused) {
        self.clientEventId = clientEventId
        self.latitude = latitude
        self.longitude = longitude
        self.accuracyM = accuracyM
        self.altitudeM = altitudeM
        self.speedMps = speedMps
        self.recordedAt = recordedAt
        self.source = source
    }

    public var isValid: Bool {
        (-90.0...90.0).contains(latitude) && (-180.0...180.0).contains(longitude)
    }
}

public struct LocationsBatch: Codable, Sendable, Equatable {
    public var locations: [LocationPoint]
    public init(locations: [LocationPoint]) { self.locations = locations }
}

public struct GeofenceTransitionInfo: Codable, Sendable, Equatable {
    public var geofenceId: String
    public var transition: GeofenceTransition
}

public struct LocationsResponse: Codable, Sendable, Equatable {
    public var accepted: Int
    public var duplicates: Int
    public var geofenceTransitions: [GeofenceTransitionInfo]?
}

// MARK: 3.6 policy

public struct Geofence: Codable, Sendable, Equatable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var latitude: Double
    public var longitude: Double
    public var radiusM: Double

    public init(id: String, name: String, latitude: Double, longitude: Double, radiusM: Double) {
        self.id = id
        self.name = name
        self.latitude = latitude
        self.longitude = longitude
        self.radiusM = radiusM
    }
}

public struct AppLimit: Codable, Sendable, Equatable, Hashable {
    public var packageName: String
    public var dailyMinutes: Int
    public init(packageName: String, dailyMinutes: Int) {
        self.packageName = packageName
        self.dailyMinutes = dailyMinutes
    }
}

public struct DowntimePolicy: Codable, Sendable, Equatable, Hashable {
    public var enabled: Bool
    public var start: String
    public var end: String
    public var timezone: String
    public init(enabled: Bool, start: String, end: String, timezone: String) {
        self.enabled = enabled
        self.start = start
        self.end = end
        self.timezone = timezone
    }
}

public struct DevicePolicy: Codable, Sendable, Equatable {
    public var version: Int
    public var heartbeatIntervalSec: Int
    public var locationIntervalSec: Int
    public var consentedScopes: [ConsentScope]
    public var geofences: [Geofence]
    public var appLimits: [AppLimit]
    public var blockedApps: [String]
    public var downtime: DowntimePolicy?
    /// Windows-only; ignored on iOS but decoded so the cache round-trips.
    public var watchedFolders: [String]
    /// Windows-only; ignored on iOS.
    public var screenshotOnDemand: Bool

    public init(version: Int, heartbeatIntervalSec: Int = 300, locationIntervalSec: Int = 900,
                consentedScopes: [ConsentScope], geofences: [Geofence] = [], appLimits: [AppLimit] = [],
                blockedApps: [String] = [], downtime: DowntimePolicy? = nil, watchedFolders: [String] = [],
                screenshotOnDemand: Bool = false) {
        self.version = version
        self.heartbeatIntervalSec = heartbeatIntervalSec
        self.locationIntervalSec = locationIntervalSec
        self.consentedScopes = consentedScopes
        self.geofences = geofences
        self.appLimits = appLimits
        self.blockedApps = blockedApps
        self.downtime = downtime
        self.watchedFolders = watchedFolders
        self.screenshotOnDemand = screenshotOnDemand
    }

    enum CodingKeys: String, CodingKey {
        case version, heartbeatIntervalSec, locationIntervalSec, consentedScopes, geofences, appLimits,
             blockedApps, downtime, watchedFolders, screenshotOnDemand
    }

    // Tolerant decoding: the contract says fields are always present, but a missing
    // Windows-only field must never brick the iOS agent.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        version = try c.decode(Int.self, forKey: .version)
        heartbeatIntervalSec = try c.decodeIfPresent(Int.self, forKey: .heartbeatIntervalSec) ?? 300
        locationIntervalSec = try c.decodeIfPresent(Int.self, forKey: .locationIntervalSec) ?? 900
        // Unknown scope strings (future server versions) are skipped rather than failing.
        let rawScopes = try c.decodeIfPresent([String].self, forKey: .consentedScopes) ?? []
        consentedScopes = rawScopes.compactMap(ConsentScope.init(rawValue:))
        geofences = try c.decodeIfPresent([Geofence].self, forKey: .geofences) ?? []
        appLimits = try c.decodeIfPresent([AppLimit].self, forKey: .appLimits) ?? []
        blockedApps = try c.decodeIfPresent([String].self, forKey: .blockedApps) ?? []
        downtime = try c.decodeIfPresent(DowntimePolicy.self, forKey: .downtime)
        watchedFolders = try c.decodeIfPresent([String].self, forKey: .watchedFolders) ?? []
        screenshotOnDemand = try c.decodeIfPresent(Bool.self, forKey: .screenshotOnDemand) ?? false
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(version, forKey: .version)
        try c.encode(heartbeatIntervalSec, forKey: .heartbeatIntervalSec)
        try c.encode(locationIntervalSec, forKey: .locationIntervalSec)
        try c.encode(consentedScopes, forKey: .consentedScopes)
        try c.encode(geofences, forKey: .geofences)
        try c.encode(appLimits, forKey: .appLimits)
        try c.encode(blockedApps, forKey: .blockedApps)
        try c.encode(downtime, forKey: .downtime) // explicit null, as the contract shows
        try c.encode(watchedFolders, forKey: .watchedFolders)
        try c.encode(screenshotOnDemand, forKey: .screenshotOnDemand)
    }
}

// MARK: 3.7 / 3.8 commands

public struct DeviceCommand: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    /// Raw type string; unknown future types decode fine and are answered FAILED.
    public var typeRaw: String
    public var payload: JSONValue
    public var createdAt: Date
    public var expiresAt: Date?

    public var type: CommandType? { CommandType(rawValue: typeRaw) }

    enum CodingKeys: String, CodingKey {
        case id, typeRaw = "type", payload, createdAt, expiresAt
    }

    public init(id: String, type: CommandType, payload: JSONValue = [:], createdAt: Date, expiresAt: Date? = nil) {
        self.id = id
        self.typeRaw = type.rawValue
        self.payload = payload
        self.createdAt = createdAt
        self.expiresAt = expiresAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        typeRaw = try c.decode(String.self, forKey: .typeRaw)
        payload = try c.decodeIfPresent(JSONValue.self, forKey: .payload) ?? [:]
        createdAt = try c.decode(Date.self, forKey: .createdAt)
        expiresAt = try c.decodeIfPresent(Date.self, forKey: .expiresAt)
    }
}

public struct CommandsResponse: Codable, Sendable, Equatable {
    public var commands: [DeviceCommand]
}

public struct ShowMessagePayload: Codable, Sendable, Equatable {
    public var title: String
    public var body: String
}

public enum CommandResultStatus: String, Codable, Sendable {
    case succeeded = "SUCCEEDED"
    case failed = "FAILED"
}

public struct CommandResult: Codable, Sendable, Equatable {
    public var status: CommandResultStatus
    public var message: String?
    public var data: JSONValue?

    public init(status: CommandResultStatus, message: String? = nil, data: JSONValue? = nil) {
        self.status = status
        self.message = message
        self.data = data
    }

    public static func succeeded(_ message: String? = nil, data: JSONValue? = nil) -> CommandResult {
        CommandResult(status: .succeeded, message: message, data: data)
    }

    public static func failed(_ message: String) -> CommandResult {
        CommandResult(status: .failed, message: message)
    }
}

// MARK: 3.11 push token, 3.12 consent

public struct PushTokenRequest: Codable, Sendable, Equatable {
    public var provider: PushProvider
    public var token: String
    public init(provider: PushProvider = .apns, token: String) {
        self.provider = provider
        self.token = token
    }
}

public struct ConsentUpdateRequest: Codable, Sendable, Equatable {
    public var policyVersion: String
    public var acceptedBy: String
    public var scopes: [ConsentScope]
    public init(policyVersion: String, acceptedBy: String, scopes: [ConsentScope]) {
        self.policyVersion = policyVersion
        self.acceptedBy = acceptedBy
        self.scopes = scopes
    }
}

// MARK: errors

public struct APIErrorBody: Codable, Sendable, Equatable {
    public var statusCode: Int
    public var error: String
    public var message: String?
    public var details: JSONValue?

    enum CodingKeys: String, CodingKey { case statusCode, error, message, details }

    public init(statusCode: Int, error: String, message: String?, details: JSONValue?) {
        self.statusCode = statusCode
        self.error = error
        self.message = message
        self.details = details
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        statusCode = try c.decodeIfPresent(Int.self, forKey: .statusCode) ?? 0
        error = try c.decodeIfPresent(String.self, forKey: .error) ?? ""
        // NestJS may send `message` as an array of strings on validation errors.
        if let s = try? c.decode(String.self, forKey: .message) {
            message = s
        } else if let arr = try? c.decode([String].self, forKey: .message) {
            message = arr.joined(separator: "; ")
        } else {
            message = nil
        }
        details = try c.decodeIfPresent(JSONValue.self, forKey: .details)
    }
}

public struct ConsentViolation: Codable, Sendable, Equatable {
    public var type: String
    public var requiredScope: String
}
