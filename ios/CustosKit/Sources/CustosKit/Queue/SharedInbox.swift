import Foundation

/// Cross-process hand-off from app extensions (DeviceActivityMonitor) to the main app.
///
/// Extensions run in a separate process with a tiny memory budget and should not talk
/// to the server; they drop one JSON file per event into a directory in the shared
/// App Group container. The main app drains the directory into its `OfflineQueue`.
/// One-file-per-event + atomic writes avoids needing cross-process locks.
public struct SharedInbox: Sendable {
    public let directory: URL

    public init(directory: URL) { self.directory = directory }

    public func post(_ event: ActivityEvent) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let data = try CustosJSON.makeEncoder().encode(event)
        let name = "\(Int(event.occurredAt.timeIntervalSince1970 * 1000))-\(event.clientEventId).json"
        try data.write(to: directory.appendingPathComponent(name), options: [.atomic])
    }

    /// Reads all pending events (oldest first) without deleting them.
    public func pending() -> [(url: URL, event: ActivityEvent)] {
        let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        let decoder = CustosJSON.makeDecoder()
        return files
            .filter { $0.pathExtension == "json" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
            .compactMap { url in
                guard let d = try? Data(contentsOf: url), let e = try? decoder.decode(ActivityEvent.self, from: d) else {
                    try? FileManager.default.removeItem(at: url) // corrupt → discard
                    return nil
                }
                return (url, e)
            }
    }

    public func remove(_ urls: [URL]) {
        for u in urls { try? FileManager.default.removeItem(at: u) }
    }

    public func wipe() {
        try? FileManager.default.removeItem(at: directory)
    }
}
