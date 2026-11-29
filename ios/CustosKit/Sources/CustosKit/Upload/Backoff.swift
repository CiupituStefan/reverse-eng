import Foundation

/// Exponential backoff with "full jitter" (AWS architecture blog): delay = random(0, min(cap, base·2^attempt)).
/// A `Retry-After` from a 429 always wins over the computed delay.
public struct BackoffPolicy: Sendable, Equatable {
    public var base: TimeInterval
    public var cap: TimeInterval
    public var maxAttempts: Int

    public init(base: TimeInterval = 2, cap: TimeInterval = 15 * 60, maxAttempts: Int = 6) {
        self.base = base
        self.cap = cap
        self.maxAttempts = maxAttempts
    }

    /// Upper bound of the jitter window for `attempt` (0-based).
    public func ceiling(attempt: Int) -> TimeInterval {
        let exp = base * pow(2, Double(min(attempt, 30)))
        return min(cap, exp)
    }

    /// - Parameter random: returns a value in [0, 1); injectable for deterministic tests.
    public func delay(attempt: Int, retryAfter: TimeInterval? = nil,
                      random: () -> Double = { Double.random(in: 0..<1) }) -> TimeInterval {
        if let retryAfter { return max(0, retryAfter) }
        return ceiling(attempt: attempt) * random()
    }
}

/// Injectable sleeper so tests don't actually wait.
public protocol Sleeper: Sendable {
    func sleep(seconds: TimeInterval) async throws
}

public struct TaskSleeper: Sleeper {
    public init() {}
    public func sleep(seconds: TimeInterval) async throws {
        guard seconds > 0 else { return }
        try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
    }
}
