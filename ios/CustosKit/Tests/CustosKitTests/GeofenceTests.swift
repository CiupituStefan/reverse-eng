import XCTest
@testable import CustosKit

final class GeofenceTests: XCTestCase {
    let home = Geofence(id: "home", name: "Acasă", latitude: 44.4268, longitude: 26.1025, radiusM: 150)

    func at(metersNorth m: Double) -> Coordinate {
        Coordinate(latitude: 44.4268 + m / 111_195, longitude: 26.1025)
    }

    func testHaversineDistance() {
        // 1° of latitude ≈ 111.195 km on the mean-radius sphere.
        let d = GeoMath.distance(Coordinate(latitude: 0, longitude: 0), Coordinate(latitude: 1, longitude: 0))
        XCTAssertEqual(d, 111_195, accuracy: 10)
        // Bucharest → Cluj-Napoca ≈ 324 km.
        let bc = GeoMath.distance(Coordinate(latitude: 44.4268, longitude: 26.1025), Coordinate(latitude: 46.7712, longitude: 23.6236))
        XCTAssertEqual(bc / 1000, 324, accuracy: 5)
        XCTAssertEqual(GeoMath.distance(at(metersNorth: 0), at(metersNorth: 0)), 0, accuracy: 0.001)
    }

    func testFirstFixEstablishesStateWithoutTransition() {
        var ev = GeofenceEvaluator()
        XCTAssertTrue(ev.evaluate(at(metersNorth: 10), accuracyM: 10, geofences: [home]).isEmpty)
        XCTAssertEqual(ev.state["home"], .inside)
    }

    func testEnterAndExitWithHysteresis() {
        var ev = GeofenceEvaluator()
        _ = ev.evaluate(at(metersNorth: 1000), accuracyM: 10, geofences: [home])
        XCTAssertEqual(ev.state["home"], .outside)

        let enter = ev.evaluate(at(metersNorth: 100), accuracyM: 10, geofences: [home])
        XCTAssertEqual(enter.map(\.transition), [.enter])

        // 160 m: outside the radius but inside the 25 m hysteresis band → no EXIT (no flapping).
        XCTAssertTrue(ev.evaluate(at(metersNorth: 160), accuracyM: 10, geofences: [home]).isEmpty)
        XCTAssertEqual(ev.state["home"], .inside)

        let exit = ev.evaluate(at(metersNorth: 200), accuracyM: 10, geofences: [home])
        XCTAssertEqual(exit.map(\.transition), [.exit])
        XCTAssertTrue(ev.evaluate(at(metersNorth: 300), accuracyM: 10, geofences: [home]).isEmpty)
    }

    func testInaccurateFixDoesNotEnter() {
        var ev = GeofenceEvaluator(state: ["home": .outside])
        // 1.5 km accuracy (cell-tower fix) is too coarse to claim ENTER into a 150 m fence.
        XCTAssertTrue(ev.evaluate(at(metersNorth: 50), accuracyM: 1500, geofences: [home]).isEmpty)
        XCTAssertEqual(ev.state["home"], .outside)
    }

    func testLargeAccuracyWidensExitBand() {
        var ev = GeofenceEvaluator(state: ["home": .inside])
        // 200 m away with 80 m accuracy → hysteresis 80 m → 200 < 230: still inside.
        XCTAssertTrue(ev.evaluate(at(metersNorth: 200), accuracyM: 80, geofences: [home]).isEmpty)
        XCTAssertEqual(ev.evaluate(at(metersNorth: 240), accuracyM: 80, geofences: [home]).map(\.transition), [.exit])
    }

    func testRemovedGeofenceIsForgotten() {
        var ev = GeofenceEvaluator(state: ["home": .inside, "old": .inside])
        _ = ev.evaluate(at(metersNorth: 0), accuracyM: 5, geofences: [home])
        XCTAssertNil(ev.state["old"])
    }

    func testApplyOSRegionTransition() {
        var ev = GeofenceEvaluator()
        XCTAssertTrue(ev.apply(geofenceId: "home", transition: .enter))
        XCTAssertFalse(ev.apply(geofenceId: "home", transition: .enter))
        XCTAssertTrue(ev.apply(geofenceId: "home", transition: .exit))
    }

    func testRegionPlannerKeepsNearest20AndClampsRadius() {
        let fences = (0..<30).map { i in
            Geofence(id: "g\(i)", name: "\(i)", latitude: 44 + Double(i) * 0.1, longitude: 26, radiusM: 30)
        }
        let picked = RegionPlanner.regionsToMonitor(fences, near: Coordinate(latitude: 46.9, longitude: 26))
        XCTAssertEqual(picked.count, 20)
        XCTAssertTrue(picked.contains { $0.id == "g29" })
        XCTAssertFalse(picked.contains { $0.id == "g0" })
        XCTAssertTrue(picked.allSatisfy { $0.radiusM == RegionPlanner.minimumRadiusM })
        XCTAssertEqual(RegionPlanner.regionsToMonitor(Array(fences.prefix(5)), near: nil).count, 5)
    }
}
