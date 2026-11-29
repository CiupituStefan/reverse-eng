import Foundation
import CustosKit

/// Bridges CustosKit's CommandDispatcher to iOS services.
/// CAPTURE_SCREENSHOT never reaches here: the dispatcher answers FAILED "unsupported on iOS".
struct IOSCommandHandler: CommandHandling {
    let model: AppModel

    func syncNow() async throws {
        // The surrounding sync already uploads after commands run; just make sure a fresh
        // location is part of it when consented.
        _ = await model.captureLocationIfConsented()
    }

    func locateNow() async throws -> Bool {
        await model.captureLocationIfConsented()
    }

    func refreshPolicy() async throws {
        let policy = try await model.core.refreshPolicy()
        await model.apply(policy: policy)
    }

    func showMessage(title: String, body: String) async throws {
        try await NotificationService.shared.show(title: title, body: body)
        await model.presentAdminMessage(title: title, body: body)
    }
}
