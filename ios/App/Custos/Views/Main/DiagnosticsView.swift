import SwiftUI
import CoreLocation
import FamilyControls
import CustosKit

struct DiagnosticsView: View {
    @EnvironmentObject private var model: AppModel
    @State private var permissions: [PermissionReport] = []
    @State private var queueEvents = 0
    @State private var queueLocations = 0
    @State private var dropped = 0
    @State private var deviceId: String?

    var body: some View {
        List {
            Section("Agent") {
                LabeledContent("Versiune", value: CustosKitInfo.agentVersion)
                LabeledContent("ID dispozitiv", value: deviceId ?? "—")
                LabeledContent("Server", value: model.serverHost ?? "—")
                LabeledContent("Versiune politică", value: model.policy.map { "\($0.version)" } ?? "—")
                LabeledContent("Interval heartbeat", value: "\(model.localState?.heartbeatIntervalSec ?? 0) s")
                LabeledContent("Ultimul heartbeat", value: model.localState?.lastHeartbeatAt?.formatted() ?? "—")
                if let e = model.localState?.lastError { LabeledContent("Ultima eroare", value: e) }
            }
            Section("Coadă offline (max 7 zile / 50 000)") {
                LabeledContent("Evenimente", value: "\(queueEvents)")
                LabeledContent("Locații", value: "\(queueLocations)")
                LabeledContent("Eliminate (limite)", value: "\(dropped)")
            }
            Section("Permisiuni raportate") {
                ForEach(permissions, id: \.name) { p in
                    LabeledContent(p.name, value: p.state.rawValue)
                }
            }
            Section("Consimțământ efectiv") {
                Text(model.consentGate.scopes.map(\.rawValue).sorted().joined(separator: ", "))
                    .font(.caption.monospaced())
            }
            Section("Fundal") {
                Text("iOS decide când rulează aplicația în fundal (Background App Refresh, notificări silențioase, deplasări semnificative). Intervalul cerut de server este respectat cât permite sistemul.")
                    .font(.caption)
            }
        }
        .navigationTitle("Diagnostic")
        .task { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        permissions = await DeviceInfoProvider.shared.permissions(location: model.location.manager)
        queueEvents = await model.core.queue.eventCount
        queueLocations = await model.core.queue.locationCount
        dropped = await model.core.queue.droppedCount
        deviceId = await model.core.deviceId
    }
}
