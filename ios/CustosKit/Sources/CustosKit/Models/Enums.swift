import Foundation

// Shared enumerations — API_DOCUMENTATION.md section 2.

public enum Platform: String, Codable, Sendable, CaseIterable {
    case android = "ANDROID"
    case ios = "IOS"
    case windows = "WINDOWS"
}

public enum DeviceStatus: String, Codable, Sendable {
    case active = "ACTIVE"
    case revoked = "REVOKED"
}

public enum ConsentScope: String, Codable, Sendable, CaseIterable, Hashable {
    case deviceInfo = "DEVICE_INFO"
    case appUsage = "APP_USAGE"
    case appInventory = "APP_INVENTORY"
    case location = "LOCATION"
    case webHistory = "WEB_HISTORY"
    case sessions = "SESSIONS"
    case usb = "USB"
    case print = "PRINT"
    case files = "FILES"
    case network = "NETWORK"
    case screenshots = "SCREENSHOTS"
    case parentalControls = "PARENTAL_CONTROLS"
}

public enum PermissionState: String, Codable, Sendable {
    case granted = "GRANTED"
    case denied = "DENIED"
    case notRequested = "NOT_REQUESTED"
    case restricted = "RESTRICTED"
    case unavailable = "UNAVAILABLE"
}

public enum ActivityType: String, Codable, Sendable, CaseIterable, Hashable {
    case appUsage = "APP_USAGE"
    case appInstalled = "APP_INSTALLED"
    case appRemoved = "APP_REMOVED"
    case session = "SESSION"
    case usb = "USB"
    case print = "PRINT"
    case file = "FILE"
    case network = "NETWORK"
    case webVisit = "WEB_VISIT"
    case battery = "BATTERY"
    case geofence = "GEOFENCE"
    case policyViolation = "POLICY_VIOLATION"
    case agent = "AGENT"

    /// The consent scope the server requires for this activity type (section 2 table).
    public var requiredScope: ConsentScope {
        switch self {
        case .appUsage: return .appUsage
        case .appInstalled, .appRemoved: return .appInventory
        case .session: return .sessions
        case .usb: return .usb
        case .print: return .print
        case .file: return .files
        case .network: return .network
        case .webVisit: return .webHistory
        case .battery, .agent: return .deviceInfo
        case .geofence: return .location
        case .policyViolation: return .parentalControls
        }
    }
}

public enum CommandType: String, Codable, Sendable, CaseIterable {
    case syncNow = "SYNC_NOW"
    case locateNow = "LOCATE_NOW"
    case captureScreenshot = "CAPTURE_SCREENSHOT"
    case refreshPolicy = "REFRESH_POLICY"
    case showMessage = "SHOW_MESSAGE"
}

public enum CommandStatus: String, Codable, Sendable {
    case pending = "PENDING"
    case delivered = "DELIVERED"
    case succeeded = "SUCCEEDED"
    case failed = "FAILED"
    case expired = "EXPIRED"
}

public enum NetworkKind: String, Codable, Sendable {
    case wifi = "WIFI"
    case cellular = "CELLULAR"
    case ethernet = "ETHERNET"
    case offline = "OFFLINE"
    case unknown = "UNKNOWN"
}

public enum LocationSource: String, Codable, Sendable {
    case gps = "GPS"
    case network = "NETWORK"
    case fused = "FUSED"
    case manual = "MANUAL"
}

public enum PushProvider: String, Codable, Sendable {
    case fcm = "FCM"
    case apns = "APNS"
}

public enum GeofenceTransition: String, Codable, Sendable {
    case enter = "ENTER"
    case exit = "EXIT"
}

public enum PolicyViolationRule: String, Codable, Sendable {
    case appBlocked = "APP_BLOCKED"
    case limitReached = "LIMIT_REACHED"
    case downtime = "DOWNTIME"
}

public enum AgentEventKind: String, Codable, Sendable {
    case started = "STARTED"
    case stopped = "STOPPED"
    case updated = "UPDATED"
    case error = "ERROR"
}
