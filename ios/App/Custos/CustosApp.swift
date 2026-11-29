import SwiftUI
import UIKit
import CustosKit

@main
struct CustosApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(appDelegate.model)
                .onOpenURL { url in appDelegate.model.handleOpenURL(url) } // custos://enroll?server=&code=
                .task { await appDelegate.model.start() }
        }
        .onChange(of: scenePhase) { phase in
            if phase == .active {
                Task {
                    appDelegate.model.screenTimeAuth.refresh()
                    await appDelegate.model.sync()
                }
            }
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    @MainActor lazy var model = AppModel()

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        NotificationService.shared.configure()
        // Must be registered before the end of launch.
        BackgroundRefresh.register { [weak self] in
            await self?.model.backgroundSync()
        }
        // Relaunched by significant-location-change / region event: CLLocationManager must be
        // recreated and its delegate set — AppModel.start() does that.
        if launchOptions?[.location] != nil {
            Task { @MainActor in await self.model.start() }
        }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Task { @MainActor in await self.model.registerPushToken(deviceToken) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NSLog("Custos: APNs registration failed: \(error)")
    }

    /// Silent push ("you have commands"): content-available = 1. ~30 s of background time.
    func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                     fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        Task { @MainActor in
            await self.model.backgroundSync()
            completionHandler(.newData)
        }
    }
}

struct RootView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        Group {
            switch model.status {
            case .notEnrolled: OnboardingView()
            case .active: MainView()
            case .disconnected: DisconnectedView()
            }
        }
        .alert("Mesaj de la administrator", isPresented: Binding(
            get: { model.adminMessage != nil }, set: { if !$0 { model.adminMessage = nil } })
        ) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("\(model.adminMessage?.title ?? "")\n\n\(model.adminMessage?.body ?? "")")
        }
        .alert("Atenție", isPresented: Binding(
            get: { model.errorMessage != nil }, set: { if !$0 { model.errorMessage = nil } })
        ) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.errorMessage ?? "")
        }
    }
}
