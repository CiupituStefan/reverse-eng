import Foundation
import UIKit
import Network
import CoreLocation
import UserNotifications
import FamilyControls
import CryptoKit
import CustosKit

/// Collects DEVICE_INFO (model, OS, battery, connectivity) and the permission list for the heartbeat.
@MainActor
final class DeviceInfoProvider {
    static let shared = DeviceInfoProvider()

    private let pathMonitor = NWPathMonitor()
    private var currentPath: NWPath?

    private init() {
        UIDevice.current.isBatteryMonitoringEnabled = true
        pathMonitor.pathUpdateHandler = { [weak self] path in
            Task { @MainActor in self?.currentPath = path }
        }
        pathMonitor.start(queue: DispatchQueue(label: "ro.custos.path"))
    }

    /// Hardware model identifier, e.g. `iPhone15,2` (public `uname`).
    var modelIdentifier: String {
        var info = utsname()
        uname(&info)
        let mirror = Mirror(reflecting: info.machine)
        return mirror.children.reduce(into: "") { acc, el in
            if let v = el.value as? Int8, v != 0 { acc.append(Character(UnicodeScalar(UInt8(v)))) }
        }
    }

    var osVersion: String { "iOS \(UIDevice.current.systemVersion)" }

    /// Since iOS 16 `UIDevice.name` returns a generic name ("iPhone") without a special
    /// entitlement, so onboarding asks the user to type the device name.
    var suggestedDeviceName: String { UIDevice.current.name }

    /// Per-install id: SHA-256 of identifierForVendor (hashed client-side, as the contract asks).
    var hardwareId: String? {
        guard let idfv = UIDevice.current.identifierForVendor?.uuidString else { return nil }
        return SHA256.hash(data: Data(idfv.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    var battery: BatteryInfo? {
        let level = UIDevice.current.batteryLevel
        guard level >= 0 else { return nil } // -1 = unknown (simulator)
        let state = UIDevice.current.batteryState
        return BatteryInfo(level: Double(level), charging: state == .charging || state == .full)
    }

    var network: NetworkKind {
        guard let p = currentPath else { return .unknown }
        guard p.status == .satisfied else { return .offline }
        if p.usesInterfaceType(.wifi) { return .wifi }
        if p.usesInterfaceType(.cellular) { return .cellular }
        if p.usesInterfaceType(.wiredEthernet) { return .ethernet }
        return .unknown
    }

    func permissions(location: CLLocationManager) async -> [PermissionReport] {
        var out: [PermissionReport] = []
        let auth = location.authorizationStatus
        func locState(always: Bool) -> PermissionState {
            switch auth {
            case .authorizedAlways: return .granted
            case .authorizedWhenInUse: return always ? .denied : .granted
            case .denied: return .denied
            case .restricted: return .restricted
            case .notDetermined: return .notRequested
            @unknown default: return .unavailable
            }
        }
        out.append(PermissionReport(name: "LOCATION_WHEN_IN_USE", state: locState(always: false)))
        out.append(PermissionReport(name: "LOCATION_ALWAYS", state: locState(always: true)))
        out.append(PermissionReport(name: "LOCATION_PRECISE",
                                    state: auth == .notDetermined ? .notRequested
                                        : (location.accuracyAuthorization == .fullAccuracy ? .granted : .denied)))

        let fc: PermissionState
        switch AuthorizationCenter.shared.authorizationStatus {
        case .approved: fc = .granted
        case .denied: fc = .denied
        case .notDetermined: fc = .notRequested
        @unknown default: fc = .unavailable
        }
        out.append(PermissionReport(name: "FAMILY_CONTROLS", state: fc))

        let settings = await UNUserNotificationCenter.current().notificationSettings()
        let n: PermissionState
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral: n = .granted
        case .denied: n = .denied
        case .notDetermined: n = .notRequested
        @unknown default: n = .unavailable
        }
        out.append(PermissionReport(name: "NOTIFICATIONS", state: n))

        let bg: PermissionState
        switch UIApplication.shared.backgroundRefreshStatus {
        case .available: bg = .granted
        case .denied: bg = .denied
        case .restricted: bg = .restricted
        @unknown default: bg = .unavailable
        }
        out.append(PermissionReport(name: "BACKGROUND_APP_REFRESH", state: bg))
        // Honest markers for what iOS does not offer at all.
        out.append(PermissionReport(name: "APP_USAGE_EXPORT", state: .unavailable))
        out.append(PermissionReport(name: "APP_INVENTORY", state: .unavailable))
        return out
    }

    func heartbeatRequest(location: CLLocationManager) async -> HeartbeatRequest {
        HeartbeatRequest(agentVersion: CustosKitInfo.agentVersion, osVersion: osVersion, battery: battery,
                         network: network, permissions: await permissions(location: location))
    }

    var deviceDescription: (model: String, os: String) { (modelIdentifier, osVersion) }
}
