import Foundation

/// Platform hooks the dispatcher calls. The iOS app implements this with CoreLocation,
/// UserNotifications etc.; tests use a fake.
public protocol CommandHandling: Sendable {
    /// SYNC_NOW — heartbeat + flush queue.
    func syncNow() async throws
    /// LOCATE_NOW — one-shot location fix enqueued for upload. Returns false if location consent/permission missing.
    func locateNow() async throws -> Bool
    /// REFRESH_POLICY — fetch `/device/policy` and re-apply shields / schedules / regions.
    func refreshPolicy() async throws
    /// SHOW_MESSAGE — visible local notification / in-app banner.
    func showMessage(title: String, body: String) async throws
}

/// Executes pending commands and reports results (3.7 / 3.8).
public struct CommandDispatcher: Sendable {
    public static let screenshotUnsupportedMessage = "unsupported on iOS"

    public let handler: CommandHandling
    private let now: @Sendable () -> Date

    public init(handler: CommandHandling, now: @escaping @Sendable () -> Date = { Date() }) {
        self.handler = handler
        self.now = now
    }

    /// Computes the result for one command without talking to the server.
    public func execute(_ command: DeviceCommand) async -> CommandResult {
        if let exp = command.expiresAt, exp < now() {
            return .failed("expired before execution")
        }
        guard let type = command.type else {
            return .failed("unknown command type \(command.typeRaw)")
        }
        do {
            switch type {
            case .syncNow:
                try await handler.syncNow()
                return .succeeded()
            case .locateNow:
                return try await handler.locateNow()
                    ? .succeeded("location queued")
                    : .failed("location not consented or permission not granted")
            case .refreshPolicy:
                try await handler.refreshPolicy()
                return .succeeded()
            case .showMessage:
                guard let title = command.payload["title"]?.stringValue,
                      let body = command.payload["body"]?.stringValue else {
                    return .failed("SHOW_MESSAGE payload requires title and body")
                }
                try await handler.showMessage(title: title, body: body)
                return .succeeded()
            case .captureScreenshot:
                // iOS offers no public API to capture other apps' screens; never attempted.
                return .failed(Self.screenshotUnsupportedMessage)
            }
        } catch let e as APIError {
            return .failed(e.localizedDescription)
        } catch {
            return .failed(String(describing: error))
        }
    }

    /// Fetches, executes and acknowledges all pending commands. Throws `.revoked` / `.unauthorized`.
    @discardableResult
    public func run(client: APIClient) async throws -> [(DeviceCommand, CommandResult)] {
        let commands = try await client.commands()
        var out: [(DeviceCommand, CommandResult)] = []
        for cmd in commands {
            let result = await execute(cmd)
            do {
                try await client.reportCommandResult(id: cmd.id, result: result)
            } catch let e as APIError {
                switch e {
                case .revoked, .unauthorized: throw e
                // 404: not ours / already gone. Offline: the command ran; it expires server-side.
                default: break
                }
            } catch {}
            out.append((cmd, result))
        }
        return out
    }
}
