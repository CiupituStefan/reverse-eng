import Foundation

public struct Coordinate: Codable, Sendable, Equatable, Hashable {
    public var latitude: Double
    public var longitude: Double
    public init(latitude: Double, longitude: Double) {
        self.latitude = latitude
        self.longitude = longitude
    }
}

public enum GeoMath {
    public static let earthRadiusM = 6_371_008.8

    /// Great-circle (haversine) distance in metres.
    public static func distance(_ a: Coordinate, _ b: Coordinate) -> Double {
        let toRad = Double.pi / 180
        let dLat = (b.latitude - a.latitude) * toRad
        let dLon = (b.longitude - a.longitude) * toRad
        let lat1 = a.latitude * toRad, lat2 = b.latitude * toRad
        let h = sin(dLat / 2) * sin(dLat / 2) + cos(lat1) * cos(lat2) * sin(dLon / 2) * sin(dLon / 2)
        return 2 * earthRadiusM * asin(min(1, sqrt(h)))
    }
}

extension Geofence {
    public var center: Coordinate { Coordinate(latitude: latitude, longitude: longitude) }
}

public enum GeofencePresence: String, Codable, Sendable {
    case inside, outside
}

/// Client-side geofence transition logic with hysteresis.
///
/// The server also evaluates geofences on location ingest (3.5); the device evaluates
/// locally so it can (a) emit GEOFENCE events from CLCircularRegion callbacks and
/// (b) decide when a fresh fix is worth uploading.
///
/// - ENTER when distance ≤ radius and the fix is accurate enough (accuracy ≤ max(radius, 100 m)).
/// - EXIT when distance > radius + hysteresis (default max(25 m, accuracy)) — prevents flapping at the boundary.
/// - The first fix for a geofence only establishes state (no transition), matching the server
///   behaviour of comparing against "last known state".
public struct GeofenceEvaluator: Codable, Sendable, Equatable {
    public private(set) var state: [String: GeofencePresence]
    public var minHysteresisM: Double

    public init(state: [String: GeofencePresence] = [:], minHysteresisM: Double = 25) {
        self.state = state
        self.minHysteresisM = minHysteresisM
    }

    public mutating func evaluate(_ location: Coordinate, accuracyM: Double?, geofences: [Geofence])
        -> [(geofence: Geofence, transition: GeofenceTransition)]
    {
        var out: [(Geofence, GeofenceTransition)] = []
        let acc = max(0, accuracyM ?? 0)
        // Forget geofences that were removed from the policy.
        let ids = Set(geofences.map(\.id))
        state = state.filter { ids.contains($0.key) }

        for g in geofences {
            let d = GeoMath.distance(location, g.center)
            let hysteresis = max(minHysteresisM, acc)
            let accurateEnough = acc <= max(g.radiusM, 100)
            let previous = state[g.id]
            var next: GeofencePresence?
            if d <= g.radiusM && accurateEnough {
                next = .inside
            } else if d > g.radiusM + hysteresis {
                next = .outside
            }
            guard let next else { continue } // ambiguous zone → keep previous state
            state[g.id] = next
            if let previous, previous != next {
                out.append((g, next == .inside ? .enter : .exit))
            }
        }
        return out
    }

    /// Apply a transition reported by the OS (CLCircularRegion) or the server.
    /// Returns true if it changed the state (i.e. it should be reported).
    @discardableResult
    public mutating func apply(geofenceId: String, transition: GeofenceTransition) -> Bool {
        let next: GeofencePresence = transition == .enter ? .inside : .outside
        defer { state[geofenceId] = next }
        return state[geofenceId] != next
    }
}

/// iOS allows at most 20 monitored regions per app; pick the nearest ones.
public enum RegionPlanner {
    public static let iOSRegionLimit = 20
    /// Minimum region radius that gives reliable callbacks in practice.
    public static let minimumRadiusM = 100.0

    public static func regionsToMonitor(_ geofences: [Geofence], near location: Coordinate?,
                                        limit: Int = iOSRegionLimit, maxRadius: Double = 50_000) -> [Geofence] {
        let clamped = geofences.map { g -> Geofence in
            var g = g
            g.radiusM = min(max(g.radiusM, minimumRadiusM), maxRadius)
            return g
        }
        guard clamped.count > limit, let location else { return Array(clamped.prefix(limit)) }
        return Array(clamped.sorted {
            GeoMath.distance(location, $0.center) - $0.radiusM < GeoMath.distance(location, $1.center) - $1.radiusM
        }.prefix(limit))
    }
}
