import Foundation

public enum AgentStatus: Sendable, Equatable {
    case notEnrolled
    case active(deviceId: String)
    /// 410 received (or user disconnected): collection stopped, token + queue wiped.
    case disconnected
}

public enum AgentNotification: Sendable, Equatable {
    case statusChanged(AgentStatus)
    case policyUpdated(DevicePolicy)
    case consentChanged([ConsentScope])
}

/// Locations of the agent's local files. On iOS these live in the App Group container so
/// the DeviceActivityMonitor extension can read the policy and post to the inbox.
public struct AgentPaths: Sendable {
    public var root: URL
    public init(root: URL) { self.root = root }
    public var queueFile: URL { root.appendingPathComponent("queue.json") }
    public var policyFile: URL { root.appendingPathComponent("policy.json") }
    public var stateFile: URL { root.appendingPathComponent("state.json") }
    public var geofenceStateFile: URL { root.appendingPathComponent("geofence-state.json") }
    public var inboxDirectory: URL { root.appendingPathComponent("inbox", isDirectory: true) }
}

public struct DeviceDescription: Sendable, Equatable {
    public var deviceName: String
    public var model: String
    public var osVersion: String
    public var hardwareId: String?
    public init(deviceName: String, model: String, osVersion: String, hardwareId: String? = nil) {
        self.deviceName = deviceName
        self.model = model
        self.osVersion = osVersion
        self.hardwareId = hardwareId
    }
}

public struct SyncOutcome: Sendable {
    public var heartbeat: HeartbeatResponse?
    public var policyRefreshed = false
    public var commandsExecuted = 0
    public var upload: UploadReport?
    public var error: APIError?
}

/// Orchestrates enrolment, heartbeat, policy, commands, queue and the 410 wipe.
/// Platform-neutral: the iOS app supplies device info, location fixes and command hooks.
public actor AgentCore {
    public nonisolated let paths: AgentPaths
    public nonisolated let queue: OfflineQueue
    public nonisolated let policyCache: PolicyCache
    public nonisolated let inbox: SharedInbox
    private let tokenStore: TokenStore
    private let stateStore: JSONFileStore<AgentLocalState>
    private let geofenceStore: JSONFileStore<GeofenceEvaluator>
    private let transport: HTTPTransport
    private var uploader: BatchUploader
    private let now: @Sendable () -> Date
    private var observer: (@Sendable (AgentNotification) -> Void)?

    public private(set) var status: AgentStatus
    public private(set) var localState: AgentLocalState?
    private var credentials: DeviceCredentials?
    private var geofenceEvaluator: GeofenceEvaluator

    public init(paths: AgentPaths, tokenStore: TokenStore, transport: HTTPTransport,
                uploader: BatchUploader = BatchUploader(), now: @escaping @Sendable () -> Date = { Date() }) {
        self.paths = paths
        self.tokenStore = tokenStore
        self.transport = transport
        self.uploader = uploader
        self.now = now
        self.queue = OfflineQueue(fileURL: paths.queueFile, now: now)
        self.policyCache = PolicyCache(fileURL: paths.policyFile)
        self.inbox = SharedInbox(directory: paths.inboxDirectory)
        self.stateStore = JSONFileStore(url: paths.stateFile)
        self.geofenceStore = JSONFileStore(url: paths.geofenceStateFile)
        self.geofenceEvaluator = geofenceStore.load() ?? GeofenceEvaluator()
        let creds = (try? tokenStore.load()) ?? nil
        let state = stateStore.load()
        self.credentials = creds
        self.localState = state
        if let creds {
            self.status = .active(deviceId: creds.deviceId)
        } else if state?.revoked == true {
            self.status = .disconnected
        } else {
            self.status = .notEnrolled
        }
    }

    public func setObserver(_ observer: (@Sendable (AgentNotification) -> Void)?) {
        self.observer = observer
    }

    // MARK: derived state

    /// Effective consent = what the server says (policy) ∩ what the user accepted locally.
    /// Before the first policy fetch, local acceptance is used.
    public var consentGate: ConsentGate {
        guard case .active = status else { return .none }
        let local = Set(localState?.consentedScopes ?? [])
        if let server = policyCache.policy?.consentedScopes {
            return ConsentGate(scopes: local.intersection(server))
        }
        return ConsentGate(scopes: local)
    }

    public var serverURL: URL? { credentials?.serverURL }
    public var deviceId: String? { credentials?.deviceId }

    public func client() throws -> APIClient {
        guard let c = credentials else { throw APIError.notEnrolled }
        return APIClient(baseURL: c.serverURL, transport: transport, deviceToken: c.deviceToken)
    }

    // MARK: enrolment

    /// 3.2 — fetch the transparency notice to show before enrolment.
    public func fetchPolicyText(serverURL: URL, lang: String = "ro") async throws -> PolicyText {
        try await APIClient(baseURL: serverURL, transport: transport).policyText(lang: lang)
    }

    /// 3.1 — enrol with explicit, per-scope consent accepted on the device.
    @discardableResult
    public func enroll(serverURL: URL, pairingCode: String, device: DeviceDescription, policyVersion: String,
                       acceptedBy: String, scopes: Set<ConsentScope>) async throws -> EnrollResponse {
        guard PairingCode.isValid(pairingCode) else {
            throw APIError.validation(message: "Cod de asociere invalid", details: nil)
        }
        let finalScopes = ConsentSelection.normalized(scopes)
        let request = EnrollRequest(
            pairingCode: PairingCode.normalize(pairingCode), platform: .ios, deviceName: device.deviceName,
            model: device.model, osVersion: device.osVersion, agentVersion: CustosKitInfo.agentVersion,
            hardwareId: device.hardwareId,
            consent: ConsentPayload(policyVersion: policyVersion, acceptedBy: acceptedBy, acceptedAt: now(),
                                    scopes: finalScopes))
        let response = try await APIClient(baseURL: serverURL, transport: transport).enroll(request)
        let creds = DeviceCredentials(deviceId: response.deviceId, deviceToken: response.deviceToken,
                                      serverURL: serverURL)
        do { try tokenStore.save(creds) } catch {
            throw APIError.transport("Nu s-a putut salva tokenul în Keychain: \(error)")
        }
        credentials = creds
        let state = AgentLocalState(acceptedBy: acceptedBy, policyVersionText: policyVersion,
                                    consentedScopes: finalScopes, heartbeatIntervalSec: response.heartbeatIntervalSec)
        try? stateStore.save(state)
        localState = state
        try? policyCache.update(response.policy)
        await queue.wipe() // start clean (e.g. re-enrol after a previous disconnect)
        setStatus(.active(deviceId: response.deviceId))
        observer?(.policyUpdated(response.policy))
        _ = try? await record(.agent(kind: .started, message: "iOS agent enrolled", at: now()))
        return response
    }

    // MARK: collection (always consent-gated)

    /// Enqueue an event if (and only if) its scope is consented. Returns false if dropped.
    @discardableResult
    public func record(_ event: ActivityEvent) async throws -> Bool {
        guard consentGate.allows(event.type), event.dataSizeBytes <= ActivityEvent.maxDataBytes else { return false }
        try await queue.enqueue(event)
        return true
    }

    @discardableResult
    public func record(_ location: LocationPoint) async throws -> Bool {
        guard consentGate.allowsLocation, location.isValid else { return false }
        try await queue.enqueue(location)
        return true
    }

    /// Location fix from CoreLocation: queue it, evaluate geofences locally, queue GEOFENCE events.
    @discardableResult
    public func ingestLocation(_ location: LocationPoint) async throws -> [(Geofence, GeofenceTransition)] {
        guard try await record(location) else { return [] }
        let fences = policyCache.policy?.geofences ?? []
        let transitions = geofenceEvaluator.evaluate(
            Coordinate(latitude: location.latitude, longitude: location.longitude),
            accuracyM: location.accuracyM, geofences: fences)
        try? geofenceStore.save(geofenceEvaluator)
        for t in transitions {
            try await record(.geofence(id: t.geofence.id, transition: t.transition, at: location.recordedAt))
        }
        return transitions.map { ($0.geofence, $0.transition) }
    }

    /// Region callback from CLLocationManager (didEnterRegion / didExitRegion).
    @discardableResult
    public func ingestRegionTransition(geofenceId: String, transition: GeofenceTransition) async throws -> Bool {
        guard consentGate.allowsLocation else { return false }
        guard geofenceEvaluator.apply(geofenceId: geofenceId, transition: transition) else { return false }
        try? geofenceStore.save(geofenceEvaluator)
        return try await record(.geofence(id: geofenceId, transition: transition, at: now()))
    }

    /// Moves events posted by extensions (App Group inbox) into the queue, consent-gated.
    @discardableResult
    public func drainInbox() async throws -> Int {
        let pending = inbox.pending()
        var n = 0
        for (_, e) in pending where try await record(e) { n += 1 }
        inbox.remove(pending.map(\.url))
        return n
    }

    // MARK: sync

    public func heartbeat(_ request: HeartbeatRequest) async throws -> HeartbeatResponse {
        try await guarded {
            let r = try await self.client().heartbeat(request)
            self.updateState { $0.lastHeartbeatAt = self.now(); $0.heartbeatIntervalSec = r.heartbeatIntervalSec }
            return r
        }
    }

    @discardableResult
    public func refreshPolicy() async throws -> DevicePolicy {
        try await guarded {
            let p = try await self.client().policy()
            try? self.policyCache.update(p)
            _ = try? await self.queue.removeAll(notAllowedBy: self.consentGate)
            self.observer?(.policyUpdated(p))
            return p
        }
    }

    public func flush() async throws -> UploadReport {
        try await guarded {
            let client = try self.client()
            let report = try await self.uploader.flush(queue: self.queue, client: client, gate: self.consentGate)
            if report.completed { self.updateState { $0.lastSyncAt = self.now(); $0.lastError = nil } }
            if let e = report.deferredError { self.updateState { $0.lastError = e.localizedDescription } }
            return report
        }
    }

    /// Full cycle: inbox → heartbeat → policy (if version changed) → commands → upload.
    /// Never throws; a 410 inside switches status to `.disconnected`.
    public func sync(heartbeat request: HeartbeatRequest, dispatcher: CommandDispatcher?) async -> SyncOutcome {
        var out = SyncOutcome()
        guard case .active = status else { out.error = .notEnrolled; return out }
        do {
            _ = try await drainInbox()
            try await queue.purgeExpired()
            let hb = try await heartbeat(request)
            out.heartbeat = hb
            if policyCache.needsRefresh(serverVersion: hb.policyVersion) {
                _ = try await refreshPolicy()
                out.policyRefreshed = true
            }
            if hb.pendingCommands > 0, let dispatcher {
                let results = try await guarded { try await dispatcher.run(client: try self.client()) }
                out.commandsExecuted = results.count
            }
            out.upload = try await flush()
        } catch let e as APIError {
            out.error = e
            updateState { $0.lastError = e.localizedDescription }
        } catch {
            out.error = .transport(String(describing: error))
        }
        return out
    }

    // MARK: consent & disconnect (rule 6.3)

    /// 3.12 — change or withdraw consent. Withdrawn scopes stop immediately (queue purged locally first).
    public func changeConsent(scopes: Set<ConsentScope>) async throws {
        guard let state = localState else { throw APIError.notEnrolled }
        let finalScopes = ConsentSelection.normalized(scopes)
        // Apply locally first so collection stops even if the request fails.
        updateState { $0.consentedScopes = finalScopes }
        try await queue.removeAll(notAllowedBy: consentGate)
        observer?(.consentChanged(finalScopes))
        try await guarded {
            try await self.client().updateConsent(
                ConsentUpdateRequest(policyVersion: state.policyVersionText, acceptedBy: state.acceptedBy,
                                     scopes: finalScopes))
        }
        _ = try? await refreshPolicy()
    }

    /// 3.13 — the user can always disconnect. Local data is wiped even if the server is unreachable.
    /// - Returns: true if the server confirmed the unenrolment.
    @discardableResult
    public func disconnect() async -> Bool {
        var confirmed = false
        if let client = try? client() {
            do { try await client.unenroll(); confirmed = true } catch APIError.revoked { confirmed = true } catch {}
        }
        await wipe()
        return confirmed
    }

    /// Rule 6.6 — on 410: stop collection, wipe token and local queue, show "disconnected".
    public func handleRevoked() async {
        await wipe()
    }

    public func registerPushToken(_ token: String) async throws {
        try await guarded { try await self.client().registerPushToken(token) }
    }

    // MARK: helpers

    private func wipe() async {
        try? tokenStore.delete()
        credentials = nil
        await queue.wipe()
        inbox.wipe()
        policyCache.clear()
        geofenceStore.delete()
        geofenceEvaluator = GeofenceEvaluator()
        var s = localState ?? AgentLocalState(acceptedBy: "", policyVersionText: "", consentedScopes: [])
        s.revoked = true
        s.consentedScopes = []
        try? stateStore.save(s)
        localState = s
        setStatus(.disconnected)
    }

    /// Resets the "disconnected" screen so the user can enrol again.
    public func resetAfterDisconnect() {
        stateStore.delete()
        localState = nil
        if credentials == nil { setStatus(.notEnrolled) }
    }

    private func guarded<T: Sendable>(_ body: () async throws -> T) async throws -> T {
        do {
            return try await body()
        } catch APIError.revoked {
            await handleRevoked()
            throw APIError.revoked
        }
    }

    private func updateState(_ change: (inout AgentLocalState) -> Void) {
        guard var s = localState else { return }
        change(&s)
        localState = s
        try? stateStore.save(s)
    }

    private func setStatus(_ s: AgentStatus) {
        guard s != status else { return }
        status = s
        observer?(.statusChanged(s))
    }
}
