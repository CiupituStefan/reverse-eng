import XCTest
@testable import CustosKit

final class ConsentTests: XCTestCase {
    func testRequiredScopeTableMatchesContract() {
        let expected: [ActivityType: ConsentScope] = [
            .appUsage: .appUsage, .appInstalled: .appInventory, .appRemoved: .appInventory,
            .session: .sessions, .usb: .usb, .print: .print, .file: .files, .network: .network,
            .webVisit: .webHistory, .battery: .deviceInfo, .agent: .deviceInfo, .geofence: .location,
            .policyViolation: .parentalControls,
        ]
        XCTAssertEqual(expected.count, ActivityType.allCases.count)
        for t in ActivityType.allCases { XCTAssertEqual(t.requiredScope, expected[t], "\(t)") }
    }

    func testGateAllowsOnlyConsentedTypes() {
        let gate = ConsentGate(scopes: [.deviceInfo, .location])
        XCTAssertTrue(gate.allows(.battery))
        XCTAssertTrue(gate.allows(.agent))
        XCTAssertTrue(gate.allows(.geofence))
        XCTAssertFalse(gate.allows(.policyViolation))
        XCTAssertFalse(gate.allows(.appUsage))
        XCTAssertFalse(ConsentGate.none.allows(.battery))
        let (a, r) = gate.partition([.battery(level: 1, charging: true, at: Date()), .policyViolation(rule: .downtime, at: Date())])
        XCTAssertEqual(a.map(\.type), [.battery])
        XCTAssertEqual(r.map(\.type), [.policyViolation])
    }

    func testSelectionNormalizationForcesDeviceInfoAndDropsUnsupported() {
        XCTAssertEqual(ConsentSelection.normalized([]), [.deviceInfo])
        XCTAssertEqual(ConsentSelection.normalized([.appUsage, .appInventory, .webHistory, .screenshots, .location]),
                       [.deviceInfo, .location])
        XCTAssertEqual(ConsentSelection.normalized([.parentalControls, .location]), [.deviceInfo, .location, .parentalControls])
    }

    func testPolicyPlanRespectsConsent() throws {
        var p = try CustosJSON.makeDecoder().decode(DevicePolicy.self, from: Data(policyJSON(
            scopes: ["DEVICE_INFO", "LOCATION"],
            geofences: #"[{"id":"g","name":"n","latitude":1,"longitude":1,"radiusM":100}]"#,
            downtime: #"{"enabled":true,"start":"22:00","end":"07:00","timezone":"Europe/Bucharest"}"#).utf8))
        var plan = IOSPolicyPlan(policy: p)
        XCTAssertFalse(plan.parentalControlsAllowed)
        XCTAssertTrue(plan.appLimitsNeedingSelection.isEmpty)
        XCTAssertNil(plan.downtime)
        XCTAssertEqual(plan.geofences.count, 1)
        p.consentedScopes = [.deviceInfo, .parentalControls]
        plan = IOSPolicyPlan(policy: p)
        XCTAssertEqual(plan.appLimitsNeedingSelection.first?.packageName, "com.zhiliaoapp.musically")
        XCTAssertEqual(plan.blockedAppsNeedingSelection, ["com.example.game"])
        XCTAssertNotNil(plan.downtime)
        XCTAssertTrue(plan.geofences.isEmpty)
    }
}
