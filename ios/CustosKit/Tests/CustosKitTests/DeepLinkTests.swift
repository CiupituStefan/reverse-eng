import XCTest
@testable import CustosKit

final class DeepLinkTests: XCTestCase {
    func testParsesDashboardEnrollURL() throws {
        let link = try EnrollDeepLink.parse("custos://enroll?server=https%3A%2F%2Fcustos.example.ro%2Fapi%2Fv1&code=K7Q2-9MZX")
        XCTAssertEqual(link.serverURL.absoluteString, "https://custos.example.ro/api/v1")
        XCTAssertEqual(link.pairingCode, "K7Q29MZX")
    }

    func testServerWithoutApiPathIsNormalized() throws {
        let link = try EnrollDeepLink.parse("custos://enroll?server=https://custos.example.ro&code=k7q29mzx")
        XCTAssertEqual(link.serverURL.absoluteString, "https://custos.example.ro/api/v1")
        XCTAssertEqual(link.pairingCode, "K7Q29MZX")
    }

    func testErrors() {
        XCTAssertThrowsError(try EnrollDeepLink.parse("https://enroll?server=x&code=K7Q29MZX")) {
            XCTAssertEqual($0 as? EnrollDeepLink.ParseError, .wrongScheme)
        }
        XCTAssertThrowsError(try EnrollDeepLink.parse("custos://pair?server=https://a.ro&code=K7Q29MZX")) {
            XCTAssertEqual($0 as? EnrollDeepLink.ParseError, .wrongAction)
        }
        XCTAssertThrowsError(try EnrollDeepLink.parse("custos://enroll?code=K7Q29MZX")) {
            XCTAssertEqual($0 as? EnrollDeepLink.ParseError, .missingServer)
        }
        XCTAssertThrowsError(try EnrollDeepLink.parse("custos://enroll?server=https://a.ro")) {
            XCTAssertEqual($0 as? EnrollDeepLink.ParseError, .missingCode)
        }
        XCTAssertThrowsError(try EnrollDeepLink.parse("custos://enroll?server=https://a.ro&code=K7Q2-9MZ1")) {
            // '1' is not in [A-Z2-9]
            XCTAssertEqual($0 as? EnrollDeepLink.ParseError, .invalidCode)
        }
        XCTAssertThrowsError(try EnrollDeepLink.parse("custos://enroll?server=http://custos.example.ro&code=K7Q29MZX")) {
            XCTAssertEqual($0 as? EnrollDeepLink.ParseError, .invalidServer(.insecureScheme))
        }
    }

    func testServerURLNormalization() throws {
        XCTAssertEqual(try ServerURL.normalize("custos.example.ro").absoluteString, "https://custos.example.ro/api/v1")
        XCTAssertEqual(try ServerURL.normalize(" https://custos.example.ro/api/v1/ ").absoluteString, "https://custos.example.ro/api/v1")
        XCTAssertEqual(try ServerURL.normalize("https://ex.ro:8443/custos").absoluteString, "https://ex.ro:8443/custos/api/v1")
        XCTAssertEqual(try ServerURL.normalize("http://localhost:3000").absoluteString, "http://localhost:3000/api/v1")
        XCTAssertThrowsError(try ServerURL.normalize("http://localhost:3000", allowInsecureLoopback: false))
        XCTAssertThrowsError(try ServerURL.normalize("ftp://ex.ro"))
        XCTAssertThrowsError(try ServerURL.normalize(""))
    }

    func testPairingCode() {
        XCTAssertTrue(PairingCode.isValid("K7Q2-9MZX"))
        XCTAssertTrue(PairingCode.isValid(" k7q2 9mzx "))
        XCTAssertFalse(PairingCode.isValid("K7Q2-9MZ"))
        XCTAssertFalse(PairingCode.isValid("K7Q2-9MZO0")) // too long
        XCTAssertFalse(PairingCode.isValid("K7Q2-9MZ0")) // '0' excluded
        XCTAssertEqual(PairingCode.normalize("k7q2-9mzx"), "K7Q29MZX")
        XCTAssertEqual(PairingCode.display("k7q29mzx"), "K7Q2-9MZX")
        XCTAssertEqual(PairingCode.display("k7q"), "K7Q")
    }
}
