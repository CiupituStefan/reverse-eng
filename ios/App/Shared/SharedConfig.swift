import Foundation
import CustosKit

/// Identifiers shared by the app and its extensions. Must match project.yml and the
/// entitlements files (App Group + keychain access group).
enum SharedConfig {
    static let appGroupID = "group.ro.custos.agent"
    static let keychainService = "ro.custos.agent"
    /// `$(AppIdentifierPrefix)ro.custos.shared` — the team prefix is read from Info.plist (`CustosKeychainGroup`).
    static var keychainAccessGroup: String? {
        Bundle.main.object(forInfoDictionaryKey: "CustosKeychainGroup") as? String
    }

    /// Root of all agent files inside the shared App Group container.
    static var containerRoot: URL {
        if let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupID) {
            return url.appendingPathComponent("Custos", isDirectory: true)
        }
        // Fallback for previews / misconfigured signing: app-private Application Support.
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("Custos", isDirectory: true)
    }

    static var paths: AgentPaths { AgentPaths(root: containerRoot) }
    static var selectionFile: URL { containerRoot.appendingPathComponent("screentime-selection.json") }

    static let bgRefreshTaskID = "ro.custos.agent.refresh"
}
