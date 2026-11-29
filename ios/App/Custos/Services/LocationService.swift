import Foundation
import CoreLocation
import CustosKit

/// CoreLocation wrapper. Only runs when the LOCATION scope is consented.
///
/// iOS cannot sample every `locationIntervalSec` in the background. We use, in order of
/// battery cost: region monitoring (geofences, max 20), significant-location-change
/// (~500 m moves, relaunches the app), visits, and one-shot fixes for LOCATE_NOW / sync.
/// The blue status-bar indicator is shown for background updates (transparency).
@MainActor
final class LocationService: NSObject, ObservableObject, CLLocationManagerDelegate {
    let manager = CLLocationManager()
    @Published private(set) var authorization: CLAuthorizationStatus
    @Published private(set) var lastFix: CLLocation?

    /// Called for every fix / region transition; set by AppModel.
    var onLocation: ((LocationPoint) -> Void)?
    var onRegion: ((String, GeofenceTransition) -> Void)?

    private var oneShotWaiters: [CheckedContinuation<CLLocation?, Never>] = []
    private var running = false

    override init() {
        authorization = manager.authorizationStatus
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        manager.pausesLocationUpdatesAutomatically = true
        manager.activityType = .other
    }

    func requestWhenInUse() { manager.requestWhenInUseAuthorization() }

    /// Must be requested after When-In-Use has been granted (iOS shows the upgrade prompt later).
    func requestAlways() { manager.requestAlwaysAuthorization() }

    func start(geofences: [Geofence]) {
        guard authorization == .authorizedAlways || authorization == .authorizedWhenInUse else { return }
        running = true
        if authorization == .authorizedAlways {
            // Requires UIBackgroundModes=location; only enabled with Always authorization.
            manager.allowsBackgroundLocationUpdates = true
            manager.showsBackgroundLocationIndicator = true
        }
        if CLLocationManager.significantLocationChangeMonitoringAvailable() {
            manager.startMonitoringSignificantLocationChanges()
        }
        manager.startMonitoringVisits()
        updateRegions(geofences)
    }

    func stop() {
        running = false
        manager.stopMonitoringSignificantLocationChanges()
        manager.stopMonitoringVisits()
        manager.stopUpdatingLocation()
        for r in manager.monitoredRegions { manager.stopMonitoring(for: r) }
        manager.allowsBackgroundLocationUpdates = false
    }

    func updateRegions(_ geofences: [Geofence]) {
        guard CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self) else { return }
        let near = lastFix.map { Coordinate(latitude: $0.coordinate.latitude, longitude: $0.coordinate.longitude) }
        let wanted = RegionPlanner.regionsToMonitor(geofences, near: near,
                                                    maxRadius: manager.maximumRegionMonitoringDistance)
        let wantedIds = Set(wanted.map(\.id))
        for r in manager.monitoredRegions where !wantedIds.contains(r.identifier) { manager.stopMonitoring(for: r) }
        for g in wanted {
            let region = CLCircularRegion(center: CLLocationCoordinate2D(latitude: g.latitude, longitude: g.longitude),
                                          radius: g.radiusM, identifier: g.id)
            region.notifyOnEntry = true
            region.notifyOnExit = true
            manager.startMonitoring(for: region)
        }
    }

    /// One-shot fix (LOCATE_NOW / sync). Times out after `timeout` seconds.
    func currentLocation(timeout: TimeInterval = 20) async -> CLLocation? {
        guard authorization == .authorizedAlways || authorization == .authorizedWhenInUse else { return nil }
        return await withCheckedContinuation { cont in
            oneShotWaiters.append(cont)
            manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
            manager.requestLocation()
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: UInt64(timeout * 1_000_000_000))
                self.resolveWaiters(with: nil)
            }
        }
    }

    private func resolveWaiters(with location: CLLocation?) {
        let waiters = oneShotWaiters
        oneShotWaiters.removeAll()
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        waiters.forEach { $0.resume(returning: location) }
    }

    static func point(from l: CLLocation) -> LocationPoint {
        LocationPoint(latitude: l.coordinate.latitude, longitude: l.coordinate.longitude,
                      accuracyM: l.horizontalAccuracy >= 0 ? l.horizontalAccuracy : nil,
                      altitudeM: l.verticalAccuracy >= 0 ? l.altitude : nil,
                      speedMps: l.speed >= 0 ? l.speed : nil,
                      recordedAt: l.timestamp, source: .fused) // iOS fuses GPS / Wi-Fi / cell
    }

    // MARK: CLLocationManagerDelegate (called on the main thread: manager was created there)

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in
            self.authorization = manager.authorizationStatus
            if manager.authorizationStatus == .authorizedAlways {
                manager.allowsBackgroundLocationUpdates = true
                manager.showsBackgroundLocationIndicator = true
            }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        Task { @MainActor in
            guard let last = locations.last else { return }
            self.lastFix = last
            self.resolveWaiters(with: last)
            for l in locations where l.horizontalAccuracy >= 0 { self.onLocation?(Self.point(from: l)) }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didVisit visit: CLVisit) {
        Task { @MainActor in
            let l = CLLocation(coordinate: visit.coordinate, altitude: 0, horizontalAccuracy: visit.horizontalAccuracy,
                               verticalAccuracy: -1, timestamp: Date())
            self.onLocation?(Self.point(from: l))
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in self.resolveWaiters(with: nil) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didEnterRegion region: CLRegion) {
        Task { @MainActor in self.onRegion?(region.identifier, .enter) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {
        Task { @MainActor in self.onRegion?(region.identifier, .exit) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, monitoringDidFailFor region: CLRegion?,
                                     withError error: Error) {
        NSLog("Custos: region monitoring failed for \(region?.identifier ?? "?"): \(error)")
    }
}
