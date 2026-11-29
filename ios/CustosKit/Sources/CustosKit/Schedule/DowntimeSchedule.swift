import Foundation

/// Time of day, minute precision.
public struct ClockTime: Codable, Sendable, Equatable, Hashable, Comparable, CustomStringConvertible {
    public var hour: Int
    public var minute: Int

    public init(hour: Int, minute: Int) {
        self.hour = hour
        self.minute = minute
    }

    /// Parses `HH:mm` (24h).
    public init?(_ s: String) {
        let parts = s.split(separator: ":")
        guard parts.count == 2, let h = Int(parts[0]), let m = Int(parts[1]),
              (0...23).contains(h), (0...59).contains(m), parts[1].count == 2 else { return nil }
        self.init(hour: h, minute: m)
    }

    public var minuteOfDay: Int { hour * 60 + minute }
    public var description: String { String(format: "%02d:%02d", hour, minute) }
    public static func < (a: ClockTime, b: ClockTime) -> Bool { a.minuteOfDay < b.minuteOfDay }
}

/// One daily interval in device-local time, ready for `DeviceActivitySchedule`
/// (intervalStart / intervalEnd as hour+minute DateComponents, repeats: true).
public struct DailyInterval: Sendable, Equatable, Hashable {
    public var start: ClockTime
    public var end: ClockTime
    public var lengthMinutes: Int {
        let d = end.minuteOfDay - start.minuteOfDay
        return d >= 0 ? d : d + 1440
    }
}

public enum DowntimeError: Error, Equatable, Sendable {
    case invalidTime(String)
    case invalidTimeZone(String)
}

/// Downtime computation from `policy.downtime` (start/end are wall-clock times in `timezone`).
/// Overnight windows (start > end, e.g. 22:00–07:00) are supported. start == end is treated as
/// an empty window (never active).
public struct DowntimeSchedule: Sendable, Equatable {
    /// DeviceActivityCenter rejects intervals shorter than 15 minutes.
    public static let deviceActivityMinimumMinutes = 15

    public var enabled: Bool
    public var start: ClockTime
    public var end: ClockTime
    public var timeZone: TimeZone

    public init(enabled: Bool = true, start: ClockTime, end: ClockTime, timeZone: TimeZone) {
        self.enabled = enabled
        self.start = start
        self.end = end
        self.timeZone = timeZone
    }

    public init(policy: DowntimePolicy) throws {
        guard let s = ClockTime(policy.start) else { throw DowntimeError.invalidTime(policy.start) }
        guard let e = ClockTime(policy.end) else { throw DowntimeError.invalidTime(policy.end) }
        guard let tz = TimeZone(identifier: policy.timezone) else { throw DowntimeError.invalidTimeZone(policy.timezone) }
        self.init(enabled: policy.enabled, start: s, end: e, timeZone: tz)
    }

    public var wrapsMidnight: Bool { start > end }

    private var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = timeZone
        return c
    }

    /// Is downtime in force at `date`?
    public func isActive(at date: Date) -> Bool {
        guard enabled, start != end else { return false }
        let comps = calendar.dateComponents([.hour, .minute], from: date)
        let m = (comps.hour ?? 0) * 60 + (comps.minute ?? 0)
        if start < end {
            return m >= start.minuteOfDay && m < end.minuteOfDay
        }
        return m >= start.minuteOfDay || m < end.minuteOfDay
    }

    /// Next instant (strictly after `date`) at which downtime starts or ends.
    public func nextTransition(after date: Date) -> (date: Date, startsDowntime: Bool)? {
        guard enabled, start != end else { return nil }
        let cal = calendar
        func next(_ t: ClockTime) -> Date? {
            cal.nextDate(after: date, matching: DateComponents(hour: t.hour, minute: t.minute, second: 0),
                         matchingPolicy: .nextTime)
        }
        guard let ns = next(start), let ne = next(end) else { return nil }
        return ns < ne ? (ns, true) : (ne, false)
    }

    /// The window converted into the device's time zone (wall-clock of the policy zone on
    /// the day of `reference`). Recompute daily / on time-zone change: DST in either zone can shift it.
    public func deviceLocalWindow(deviceTimeZone: TimeZone, reference: Date) -> DailyInterval {
        let cal = calendar
        var deviceCal = Calendar(identifier: .gregorian)
        deviceCal.timeZone = deviceTimeZone
        let day = cal.startOfDay(for: reference)
        func convert(_ t: ClockTime) -> ClockTime {
            let instant = cal.date(bySettingHour: t.hour, minute: t.minute, second: 0, of: day) ?? day
            let c = deviceCal.dateComponents([.hour, .minute], from: instant)
            return ClockTime(hour: c.hour ?? 0, minute: c.minute ?? 0)
        }
        return DailyInterval(start: convert(start), end: convert(end))
    }

    /// Device-local daily intervals for DeviceActivitySchedule. A window that wraps midnight
    /// is split into `[start, 23:59]` and `[00:00, end]` (DeviceActivity reports interval
    /// boundaries per calendar day). Segments shorter than 15 minutes are widened towards
    /// the downtime side (start earlier / end later), never shortened, so enforcement is
    /// conservative. The monitor extension re-checks `isActive(at:)` at each boundary.
    public func deviceActivityIntervals(deviceTimeZone: TimeZone, reference: Date) -> [DailyInterval] {
        guard enabled, start != end else { return [] }
        let w = deviceLocalWindow(deviceTimeZone: deviceTimeZone, reference: reference)
        let minLen = Self.deviceActivityMinimumMinutes
        if w.start < w.end {
            var seg = w
            if seg.lengthMinutes < minLen {
                let endM = min(1439, seg.start.minuteOfDay + minLen)
                seg.end = ClockTime(hour: endM / 60, minute: endM % 60)
                if seg.lengthMinutes < minLen {
                    let s = endM - minLen
                    seg.start = ClockTime(hour: s / 60, minute: s % 60)
                }
            }
            return [seg]
        }
        var evening = DailyInterval(start: w.start, end: ClockTime(hour: 23, minute: 59))
        var morning = DailyInterval(start: ClockTime(hour: 0, minute: 0), end: w.end)
        var result: [DailyInterval] = []
        if evening.lengthMinutes < minLen {
            let s = 1439 - minLen
            evening.start = ClockTime(hour: s / 60, minute: s % 60)
        }
        result.append(evening)
        if w.end.minuteOfDay > 0 {
            if morning.lengthMinutes < minLen {
                morning.end = ClockTime(hour: minLen / 60, minute: minLen % 60)
            }
            result.append(morning)
        }
        return result
    }
}
