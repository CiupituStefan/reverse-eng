import XCTest
@testable import CustosKit

final class ModelsTests: XCTestCase {
    func testDatesEncodeAsISO8601WithMillisUTC() throws {
        let e = ActivityEvent.battery(level: 0.82, charging: false, at: date("2026-11-29T14:03:00.000Z"))
        let json = String(decoding: try CustosJSON.makeEncoder().encode(e), as: UTF8.self)
        XCTAssertTrue(json.contains("\"occurredAt\":\"2026-11-29T14:03:00.000Z\""), json)
        XCTAssertTrue(json.contains("\"type\":\"BATTERY\""))
        XCTAssertTrue(json.contains("\"level\":0.82"))
    }

    func testDecodesDatesWithAndWithoutFractions() throws {
        XCTAssertEqual(ISO8601.date(from: "2026-11-29T14:03:00Z"), ISO8601.date(from: "2026-11-29T14:03:00.000Z"))
        XCTAssertNotNil(ISO8601.date(from: "2026-11-29T14:03:00.123Z"))
    }

    func testPolicyDecodesContractExample() throws {
        let p = try CustosJSON.makeDecoder().decode(DevicePolicy.self, from: Data(policyJSON(
            geofences: #"[{"id":"g1","name":"Acasă","latitude":44.4,"longitude":26.1,"radiusM":150}]"#,
            downtime: #"{"enabled":true,"start":"22:00","end":"07:00","timezone":"Europe/Bucharest"}"#).utf8))
        XCTAssertEqual(p.version, 7)
        XCTAssertEqual(p.geofences.first?.name, "Acasă")
        XCTAssertEqual(p.appLimits, [AppLimit(packageName: "com.zhiliaoapp.musically", dailyMinutes: 60)])
        XCTAssertEqual(p.downtime?.start, "22:00")
        XCTAssertEqual(p.consentedScopes, [.deviceInfo, .location, .parentalControls])
    }

    func testPolicyEncodesNullDowntimeExplicitly() throws {
        let p = DevicePolicy(version: 1, consentedScopes: [.deviceInfo])
        let json = String(decoding: try CustosJSON.makeEncoder().encode(p), as: UTF8.self)
        XCTAssertTrue(json.contains("\"downtime\":null"), json)
    }

    func testPolicyToleratesUnknownScopeAndMissingWindowsFields() throws {
        let json = #"{"version":2,"consentedScopes":["DEVICE_INFO","FUTURE_SCOPE"],"geofences":[],"appLimits":[],"blockedApps":[],"downtime":null}"#
        let p = try CustosJSON.makeDecoder().decode(DevicePolicy.self, from: Data(json.utf8))
        XCTAssertEqual(p.consentedScopes, [.deviceInfo])
        XCTAssertEqual(p.watchedFolders, [])
        XCTAssertFalse(p.screenshotOnDemand)
    }

    func testEnrollRequestUsesContractKeys() throws {
        let req = EnrollRequest(pairingCode: "K7Q29MZX", deviceName: "iPhone", model: "iPhone15,2", osVersion: "iOS 17",
                                agentVersion: "1.0.0",
                                consent: ConsentPayload(policyVersion: "2026-11-01", acceptedBy: "Ana",
                                                        acceptedAt: date("2026-11-29T14:00:00.000Z"),
                                                        scopes: [.deviceInfo, .location]))
        let v = try CustosJSON.makeDecoder().decode(JSONValue.self, from: CustosJSON.makeEncoder().encode(req))
        XCTAssertEqual(v["platform"], "IOS")
        XCTAssertEqual(v["consent"]?["scopes"], ["DEVICE_INFO", "LOCATION"])
        XCTAssertEqual(v["consent"]?["acceptedAt"], "2026-11-29T14:00:00.000Z")
        XCTAssertNil(v["hardwareId"]) // optional omitted
    }

    func testCommandWithUnknownTypeDecodes() throws {
        let json = #"{"commands":[{"id":"c1","type":"SELF_DESTRUCT","payload":{},"createdAt":"2026-11-29T14:00:00.000Z","expiresAt":"2026-11-30T14:00:00.000Z"},{"id":"c2","type":"SHOW_MESSAGE","payload":{"title":"Salut","body":"Cina e gata"},"createdAt":"2026-11-29T14:00:00.000Z"}]}"#
        let r = try CustosJSON.makeDecoder().decode(CommandsResponse.self, from: Data(json.utf8))
        XCTAssertNil(r.commands[0].type)
        XCTAssertEqual(r.commands[1].type, .showMessage)
        XCTAssertEqual(r.commands[1].payload["title"], "Salut")
    }

    func testPolicyViolationEventHasNoPackageNameByDefault() throws {
        let e = ActivityEvent.policyViolation(rule: .limitReached, detail: "Limită: jocuri", at: Date())
        XCTAssertEqual(e.data["rule"], "LIMIT_REACHED")
        XCTAssertNil(e.data["packageName"])
        XCTAssertEqual(e.type.requiredScope, .parentalControls)
    }

    func testIntegralNumbersEncodeAsIntegers() throws {
        let v: JSONValue = ["durationSec": 1500]
        XCTAssertEqual(String(decoding: try CustosJSON.makeEncoder().encode(v), as: UTF8.self), #"{"durationSec":1500}"#)
    }

    func testHeartbeatClampsPermissionsTo64() {
        let perms = (0..<80).map { PermissionReport(name: "P\($0)", state: .granted) }
        let hb = HeartbeatRequest(agentVersion: "1", osVersion: "iOS", battery: nil, network: .wifi, permissions: perms)
        XCTAssertEqual(hb.permissions.count, 64)
    }
}
