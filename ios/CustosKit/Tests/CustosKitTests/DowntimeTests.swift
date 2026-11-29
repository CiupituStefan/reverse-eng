import XCTest
@testable import CustosKit

final class DowntimeTests: XCTestCase {
    let bucharest = TimeZone(identifier: "Europe/Bucharest")!
    let overnight = DowntimePolicy(enabled: true, start: "22:00", end: "07:00", timezone: "Europe/Bucharest")

    // Bucharest is UTC+2 in winter (EET). 2026-11-29 is winter time.
    func testOvernightWindowIsActiveAcrossMidnight() throws {
        let s = try DowntimeSchedule(policy: overnight)
        XCTAssertTrue(s.wrapsMidnight)
        XCTAssertTrue(s.isActive(at: date("2026-11-29T20:00:00.000Z")))  // 22:00 local
        XCTAssertTrue(s.isActive(at: date("2026-11-29T22:30:00.000Z")))  // 00:30 local
        XCTAssertTrue(s.isActive(at: date("2026-11-30T04:59:00.000Z")))  // 06:59 local
        XCTAssertFalse(s.isActive(at: date("2026-11-30T05:00:00.000Z"))) // 07:00 local
        XCTAssertFalse(s.isActive(at: date("2026-11-29T19:59:00.000Z"))) // 21:59 local
        XCTAssertFalse(s.isActive(at: date("2026-11-29T10:00:00.000Z"))) // 12:00 local
    }

    func testSameDayWindow() throws {
        let s = try DowntimeSchedule(policy: DowntimePolicy(enabled: true, start: "13:00", end: "15:30", timezone: "UTC"))
        XCTAssertFalse(s.wrapsMidnight)
        XCTAssertTrue(s.isActive(at: date("2026-11-29T13:00:00.000Z")))
        XCTAssertTrue(s.isActive(at: date("2026-11-29T15:29:00.000Z")))
        XCTAssertFalse(s.isActive(at: date("2026-11-29T15:30:00.000Z")))
        XCTAssertFalse(s.isActive(at: date("2026-11-29T12:59:00.000Z")))
    }

    func testDisabledOrEmptyWindowNeverActive() throws {
        let off = try DowntimeSchedule(policy: DowntimePolicy(enabled: false, start: "22:00", end: "07:00", timezone: "UTC"))
        XCTAssertFalse(off.isActive(at: date("2026-11-29T23:00:00.000Z")))
        XCTAssertNil(off.nextTransition(after: Date()))
        XCTAssertTrue(off.deviceActivityIntervals(deviceTimeZone: bucharest, reference: Date()).isEmpty)
        let empty = try DowntimeSchedule(policy: DowntimePolicy(enabled: true, start: "08:00", end: "08:00", timezone: "UTC"))
        XCTAssertFalse(empty.isActive(at: date("2026-11-29T08:00:00.000Z")))
    }

    func testInvalidPolicyThrows() {
        XCTAssertThrowsError(try DowntimeSchedule(policy: DowntimePolicy(enabled: true, start: "25:00", end: "07:00", timezone: "UTC")))
        XCTAssertThrowsError(try DowntimeSchedule(policy: DowntimePolicy(enabled: true, start: "22:00", end: "7:0", timezone: "UTC")))
        XCTAssertThrowsError(try DowntimeSchedule(policy: DowntimePolicy(enabled: true, start: "22:00", end: "07:00", timezone: "Mars/Olympus")))
    }

    func testNextTransition() throws {
        let s = try DowntimeSchedule(policy: overnight)
        let t1 = s.nextTransition(after: date("2026-11-29T10:00:00.000Z"))
        XCTAssertEqual(t1?.date, date("2026-11-29T20:00:00.000Z"))
        XCTAssertEqual(t1?.startsDowntime, true)
        let t2 = s.nextTransition(after: date("2026-11-29T23:00:00.000Z"))
        XCTAssertEqual(t2?.date, date("2026-11-30T05:00:00.000Z"))
        XCTAssertEqual(t2?.startsDowntime, false)
    }

    func testDeviceIntervalsSplitAtMidnight() throws {
        let s = try DowntimeSchedule(policy: overnight)
        let iv = s.deviceActivityIntervals(deviceTimeZone: bucharest, reference: date("2026-11-29T10:00:00.000Z"))
        XCTAssertEqual(iv, [
            DailyInterval(start: ClockTime(hour: 22, minute: 0), end: ClockTime(hour: 23, minute: 59)),
            DailyInterval(start: ClockTime(hour: 0, minute: 0), end: ClockTime(hour: 7, minute: 0)),
        ])
        XCTAssertTrue(iv.allSatisfy { $0.lengthMinutes >= DowntimeSchedule.deviceActivityMinimumMinutes })
    }

    func testPolicyTimeZoneConvertedToDeviceTimeZone() throws {
        // Policy in Bucharest (UTC+2), device travelling in London (UTC+0 in November).
        let s = try DowntimeSchedule(policy: overnight)
        let w = s.deviceLocalWindow(deviceTimeZone: TimeZone(identifier: "Europe/London")!,
                                    reference: date("2026-11-29T10:00:00.000Z"))
        XCTAssertEqual(w.start, ClockTime(hour: 20, minute: 0))
        XCTAssertEqual(w.end, ClockTime(hour: 5, minute: 0))
    }

    func testDSTChangesConversion() throws {
        // Summer: Bucharest UTC+3, London UTC+1 → still 2 h apart, but the UTC instant moves.
        let s = try DowntimeSchedule(policy: overnight)
        XCTAssertTrue(s.isActive(at: date("2026-07-01T19:00:00.000Z")))  // 22:00 EEST
        XCTAssertFalse(s.isActive(at: date("2026-07-01T18:59:00.000Z")))
        let w = s.deviceLocalWindow(deviceTimeZone: TimeZone(identifier: "UTC")!, reference: date("2026-07-01T10:00:00.000Z"))
        XCTAssertEqual(w.start, ClockTime(hour: 19, minute: 0))
    }

    func testShortSegmentsAreWidenedToFifteenMinutes() throws {
        let late = DowntimeSchedule(start: ClockTime(hour: 23, minute: 50), end: ClockTime(hour: 0, minute: 10), timeZone: bucharest)
        let iv = late.deviceActivityIntervals(deviceTimeZone: bucharest, reference: date("2026-11-29T10:00:00.000Z"))
        XCTAssertEqual(iv, [
            DailyInterval(start: ClockTime(hour: 23, minute: 44), end: ClockTime(hour: 23, minute: 59)),
            DailyInterval(start: ClockTime(hour: 0, minute: 0), end: ClockTime(hour: 0, minute: 15)),
        ])
        let tiny = DowntimeSchedule(start: ClockTime(hour: 12, minute: 0), end: ClockTime(hour: 12, minute: 5), timeZone: bucharest)
        XCTAssertEqual(tiny.deviceActivityIntervals(deviceTimeZone: bucharest, reference: Date()),
                       [DailyInterval(start: ClockTime(hour: 12, minute: 0), end: ClockTime(hour: 12, minute: 15))])
        let toMidnight = DowntimeSchedule(start: ClockTime(hour: 21, minute: 0), end: ClockTime(hour: 0, minute: 0), timeZone: bucharest)
        XCTAssertEqual(toMidnight.deviceActivityIntervals(deviceTimeZone: bucharest, reference: Date()),
                       [DailyInterval(start: ClockTime(hour: 21, minute: 0), end: ClockTime(hour: 23, minute: 59))])
    }

    func testClockTimeParsing() {
        XCTAssertEqual(ClockTime("07:05"), ClockTime(hour: 7, minute: 5))
        XCTAssertNil(ClockTime("24:00"))
        XCTAssertNil(ClockTime("ab:cd"))
        XCTAssertEqual(ClockTime(hour: 7, minute: 5).description, "07:05")
    }
}
