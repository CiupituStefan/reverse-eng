import Foundation
import FamilyControls

/// FamilyControls authorization.
///
/// Two real modes exist:
/// - `.individual` (iOS 16+): the person using THIS device authorises Screen Time controls
///   on their own device (e.g. an adult or teen who agrees to self-limits, or a device the
///   admin owns and the user consents to). Authenticated with Face ID / Touch ID / passcode.
///   The user can revoke it in Settings at any time.
/// - `.child` (iOS 15+): the device is signed into a child Apple ID in a Family Sharing group;
///   a parent/guardian must approve with their Apple ID credentials. The child cannot remove
///   the app or revoke authorisation without the parent.
/// Both are visible to the user, both show the system Screen Time prompt — there is no silent mode.
enum ScreenTimeMode: String, CaseIterable, Identifiable, Codable {
    case individual, child
    var id: String { rawValue }

    var title: String {
        switch self {
        case .individual: return "Dispozitivul meu (individual)"
        case .child: return "Dispozitivul unui copil (Partajare familială)"
        }
    }

    var explanation: String {
        switch self {
        case .individual:
            return "Tu, utilizatorul acestui dispozitiv, autorizezi limitele Screen Time cu Face ID / cod. Poți revoca oricând din Configurări > Timp de utilizare."
        case .child:
            return "Dispozitivul folosește un Apple ID de copil din Partajarea familială. Un părinte trebuie să aprobe cu Apple ID-ul său. Copilul nu poate dezactiva controlul fără părinte."
        }
    }

    var member: FamilyControlsMember {
        switch self {
        case .individual: return .individual
        case .child: return .child
        }
    }
}

@MainActor
final class ScreenTimeAuthorization: ObservableObject {
    @Published private(set) var status: AuthorizationStatus = AuthorizationCenter.shared.authorizationStatus
    @Published var lastError: String?

    func refresh() { status = AuthorizationCenter.shared.authorizationStatus }

    func request(_ mode: ScreenTimeMode) async {
        do {
            try await AuthorizationCenter.shared.requestAuthorization(for: mode.member)
            lastError = nil
        } catch {
            // FamilyControlsError: .restricted, .unavailable, .invalidAccountType (child mode on a
            // non-child Apple ID), .authorizationCanceled, .networkError, ...
            lastError = "Autorizarea Screen Time a eșuat: \(error.localizedDescription)"
        }
        refresh()
    }

    func revoke() {
        AuthorizationCenter.shared.revokeAuthorization { [weak self] _ in
            Task { @MainActor in self?.refresh() }
        }
    }

    var isApproved: Bool { status == .approved }
}
