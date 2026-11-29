import Foundation

/// ISO-8601 UTC coding with milliseconds, as required by the contract
/// (`2026-11-29T14:03:00.000Z`). Decoding also accepts timestamps without fractions.
public enum CustosJSON {
    public static func makeEncoder() -> JSONEncoder {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .custom { date, encoder in
            var c = encoder.singleValueContainer()
            try c.encode(ISO8601.string(from: date))
        }
        e.outputFormatting = [.sortedKeys]
        return e
    }

    public static func makeDecoder() -> JSONDecoder {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .custom { decoder in
            let c = try decoder.singleValueContainer()
            let s = try c.decode(String.self)
            guard let date = ISO8601.date(from: s) else {
                throw DecodingError.dataCorruptedError(in: c, debugDescription: "Invalid ISO-8601 date: \(s)")
            }
            return date
        }
        return d
    }
}

public enum ISO8601 {
    // ISO8601DateFormatter is thread-safe for formatting once configured on Apple platforms;
    // on Linux we create instances per call to stay safe under concurrency.
    private static func formatter(fractional: Bool) -> ISO8601DateFormatter {
        let f = ISO8601DateFormatter()
        f.timeZone = TimeZone(identifier: "UTC")
        f.formatOptions = fractional ? [.withInternetDateTime, .withFractionalSeconds] : [.withInternetDateTime]
        return f
    }

    public static func string(from date: Date) -> String {
        formatter(fractional: true).string(from: date)
    }

    public static func date(from string: String) -> Date? {
        formatter(fractional: true).date(from: string) ?? formatter(fractional: false).date(from: string)
    }
}
