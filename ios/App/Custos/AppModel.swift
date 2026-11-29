import Foundation
import SwiftUI
import CoreLocation
import CustosKit

/// Main-actor façade over CustosKit's AgentCore for SwiftUI.
@MainActor
final class AppModel: ObservableObject {
    struct AdminMessage: Identifiable, Equatable {
        let id = UUID()
        let title: String
        let body: String
    }

    let core: AgentCore
    let location = LocationService()
    let screenTime = ScreenTimeController()
    let screenTimeAuth = ScreenTimeAuthorization()

    @Published private(set) var status: AgentStatus = .notEnrolled
    @Published private(set) var policy: DevicePolicy?
    @Published private(set) var localState: AgentLocalState?
    @Published private(set) var queueCount = 0
    @Published private(set) var serverHost: String?
    @Published private(set) var lastOutcomeText: String?
    @Published private(set) var isSyncing = false
    @Published var pendingDeepLink: EnrollDeepLink?
    @Published var adminMessage: AdminMessage?
    @Published var errorMessage: String?

    private var started = false

    init() {
        let tokens = KeychainTokenStore(service: SharedConfig.keychainService,
                                        accessGroup: SharedConfig.keychainAccessGroup)
        core = AgentCore(paths: SharedConfig.paths, tokenStore: tokens, transport: URLSessionTransport())
    }

    var consentGate: ConsentGate { ConsentGate(scopes: localState?.consentedScopes ?? []).intersecting(policy) }

    // MARK: lifecycle

    func start() async {
        guard !started else { return }
        started = true
        await core.setObserver { [weak self] note in
            Task { @MainActor in self?.handle(note) }
        }
        location.onLocation = { [weak self] point in
            Task { await self?.ingest(point) }
        }
        location.onRegion = { [weak self] id, transition in
            Task { _ = try? await self?.core.ingestRegionTransition(geofenceId: id, transition: transition) }
        }
        await reloadFromCore()
        if case .active = status {
            if let policy { apply(policy: policy) }
            await NotificationService.shared.registerForPushIfAuthorized()
            BackgroundRefresh.schedule()
            await sync()
        }
    }

    private func reloadFromCore() async {
        status = await core.status
        localState = await core.localState
        policy = core.policyCache.policy
        queueCount = await core.queue.count
        serverHost = await core.serverURL?.host
    }

    func currentPolicyText() async throws -> PolicyText {
        guard let url = await core.serverURL else { throw APIError.notEnrolled }
        return try await core.fetchPolicyText(serverURL: url, lang: "ro")
    }

    private func handle(_ note: AgentNotification) {
        switch note {
        case .statusChanged(let s):
            status = s
            if s == .disconnected { stopAllCollection() }
        case .policyUpdated(let p):
            policy = p
            apply(policy: p)
        case .consentChanged:
            Task { await reloadFromCore(); if let p = policy { apply(policy: p) } }
        }
    }

    // MARK: enrolment

    func fetchPolicyText(server: String) async throws -> (URL, PolicyText) {
        let url = try ServerURL.normalize(server)
        let text = try await core.fetchPolicyText(serverURL: url, lang: "ro")
        return (url, text)
    }

    func enroll(serverURL: URL, code: String, deviceName: String, acceptedBy: String, policyText: PolicyText,
                scopes: Set<ConsentScope>) async throws {
        let info = DeviceInfoProvider.shared
        try await core.enroll(serverURL: serverURL, pairingCode: code,
                              device: DeviceDescription(deviceName: deviceName, model: info.modelIdentifier,
                                                        osVersion: info.osVersion, hardwareId: info.hardwareId),
                              policyVersion: policyText.policyVersion, acceptedBy: acceptedBy, scopes: scopes)
        await reloadFromCore()
        if consentGate.allowsLocation { location.requestWhenInUse() }
        await NotificationService.shared.requestAuthorization()
        BackgroundRefresh.schedule()
        await sync()
    }

    func handleOpenURL(_ url: URL) {
        do {
            pendingDeepLink = try EnrollDeepLink.parse(url)
        } catch {
            errorMessage = "Link de înrolare invalid (\(error))."
        }
    }

    // MARK: sync

    func sync() async {
        guard case .active = status, !isSyncing else { return }
        isSyncing = true
        defer { isSyncing = false }
        _ = await captureLocationIfConsented()
        let hb = await DeviceInfoProvider.shared.heartbeatRequest(location: location.manager)
        if consentGate.allows(.battery), let b = hb.battery {
            _ = try? await core.record(.battery(level: b.level, charging: b.charging, at: Date()))
        }
        let dispatcher = CommandDispatcher(handler: IOSCommandHandler(model: self))
        let outcome = await core.sync(heartbeat: hb, dispatcher: dispatcher)
        await reloadFromCore()
        if let e = outcome.error {
            lastOutcomeText = e.localizedDescription
        } else {
            let up = outcome.upload
            lastOutcomeText = "Sincronizat: \(up?.eventsAccepted ?? 0) evenimente, \(up?.locationsAccepted ?? 0) locații, \(outcome.commandsExecuted) comenzi."
        }
        if let retry = outcome.upload?.retryAfterSeconds { BackgroundRefresh.schedule(after: max(retry, 15 * 60)) }
    }

    /// Background entry point (BGAppRefreshTask, silent push, significant-change relaunch).
    func backgroundSync() async {
        if !started { await start() } else { await sync() }
    }

    func registerPushToken(_ token: Data) async {
        guard case .active = status else { return }
        try? await core.registerPushToken(NotificationService.hex(token))
    }

    // MARK: collection

    func ingest(_ point: LocationPoint) async {
        guard consentGate.allowsLocation else { return }
        _ = try? await core.ingestLocation(point)
        queueCount = await core.queue.count
    }

    /// Returns true if a fix was queued.
    @discardableResult
    func captureLocationIfConsented() async -> Bool {
        guard consentGate.allowsLocation, let fix = await location.currentLocation() else { return false }
        await ingest(LocationService.point(from: fix))
        return true
    }

    func apply(policy: DevicePolicy) {
        let gate = consentGate
        if gate.allowsLocation {
            location.start(geofences: policy.geofences)
        } else {
            location.stop()
        }
        screenTime.apply(policy: policy)
    }

    private func stopAllCollection() {
        location.stop()
        screenTime.clearAll()
        screenTime.forgetSelections()
        BackgroundRefresh.cancel()
    }

    // MARK: consent & disconnect

    func changeConsent(_ scopes: Set<ConsentScope>) async {
        do {
            try await core.changeConsent(scopes: scopes)
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? "\(error)"
        }
        await reloadFromCore()
        if let p = policy { apply(policy: p) } else { stopAllCollection() }
    }

    func disconnect() async {
        let confirmed = await core.disconnect()
        stopAllCollection()
        await reloadFromCore()
        if !confirmed {
            errorMessage = "Datele locale au fost șterse. Serverul nu a putut fi contactat; administratorul va vedea dispozitivul ca offline."
        }
    }

    func startOver() async {
        await core.resetAfterDisconnect()
        await reloadFromCore()
    }

    func presentAdminMessage(title: String, body: String) {
        adminMessage = AdminMessage(title: title, body: body)
    }
}

private extension ConsentGate {
    /// Server consent (policy) ∩ local consent, mirroring AgentCore.consentGate.
    func intersecting(_ policy: DevicePolicy?) -> ConsentGate {
        guard let policy else { return self }
        return ConsentGate(scopes: scopes.intersection(policy.consentedScopes))
    }
}
