import SwiftUI
import CustosKit

/// Main screen: always reachable, shows status, exactly what is monitored, and offers
/// "Schimbă consimțământul" and "Deconectează" (contract rule 6.3).
struct MainView: View {
    @EnvironmentObject private var model: AppModel
    @State private var showDisconnect = false

    var body: some View {
        NavigationStack {
            List {
                statusSection
                monitoredSection
                if model.consentGate.allowsParentalControls { parentalSection }
                if model.consentGate.allowsLocation { locationSection }
                Section("Transparență") {
                    NavigationLink("Nota de transparență") {
                        PolicyTextLoader()
                    }
                    NavigationLink("Ce NU poate face Custos pe iOS") { LimitationsView() }
                    NavigationLink("Diagnostic") { DiagnosticsView() }
                }
                Section {
                    NavigationLink("Schimbă consimțământul") { ConsentEditorView() }
                    Button("Deconectează dispozitivul", role: .destructive) { showDisconnect = true }
                }
            }
            .navigationTitle("Custos")
            .refreshable { await model.sync() }
            .confirmationDialog("Deconectezi dispozitivul?", isPresented: $showDisconnect, titleVisibility: .visible) {
                Button("Deconectează", role: .destructive) { Task { await model.disconnect() } }
            } message: {
                Text("Colectarea se oprește imediat, tokenul și datele locale sunt șterse, iar restricțiile Screen Time sunt eliminate. Administratorul este notificat.")
            }
        }
    }

    private var statusSection: some View {
        Section("Stare") {
            LabeledContent("Conectat la", value: model.serverHost ?? "—")
            LabeledContent("Ultima sincronizare", value: format(model.localState?.lastSyncAt))
            LabeledContent("În așteptare (offline)", value: "\(model.queueCount)")
            if let t = model.lastOutcomeText { Text(t).font(.caption).foregroundStyle(.secondary) }
            Button {
                Task { await model.sync() }
            } label: {
                HStack { Text("Sincronizează acum"); if model.isSyncing { Spacer(); ProgressView() } }
            }
            .disabled(model.isSyncing)
        }
    }

    private var monitoredSection: some View {
        Section("Ce este monitorizat") {
            ForEach(ConsentScope.allCases.filter { model.consentGate.allows(scope: $0) }, id: \.self) { s in
                Label {
                    VStack(alignment: .leading) {
                        Text(ScopeInfo.title(s))
                        Text(ScopeInfo.iosDescription(s)).font(.caption).foregroundStyle(.secondary)
                    }
                } icon: {
                    Image(systemName: icon(s))
                }
            }
            Text("Nu se colectează: mesaje, apeluri, conținutul aplicațiilor, istoric web, capturi de ecran, timpul pe aplicații.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }

    private var parentalSection: some View {
        Section {
            if model.screenTimeAuth.isApproved {
                NavigationLink("Aplicații limitate / blocate") { AppSelectionView() }
                NavigationLink("Timp de utilizare (doar local)") { UsageReportView() }
                if let p = model.policy, let dt = p.downtime, dt.enabled {
                    LabeledContent("Program de odihnă", value: "\(dt.start)–\(dt.end) (\(dt.timezone))")
                }
            } else {
                NavigationLink("Activează Screen Time") { ScreenTimeSetupView() }
            }
        } header: {
            Text("Control parental")
        } footer: {
            if let p = model.policy {
                let missing = model.screenTime.unmappedLimits(in: p).count + model.screenTime.unmappedBlocked(in: p).count
                if missing > 0 {
                    Text("\(missing) reguli ale administratorului așteaptă să alegi aplicația corespunzătoare.")
                }
            }
        }
    }

    private var locationSection: some View {
        Section("Localizare") {
            switch model.location.authorization {
            case .authorizedAlways:
                Text("Permisiune „Întotdeauna” acordată. Indicatorul albastru apare când se folosește localizarea în fundal.")
                    .font(.caption)
            case .authorizedWhenInUse:
                Button("Permite localizarea și în fundal") { model.location.requestAlways() }
                Text("Fără „Întotdeauna”, zonele (geofence) și cererile administratorului funcționează doar cu aplicația deschisă.")
                    .font(.caption).foregroundStyle(.secondary)
            case .notDetermined:
                Button("Permite localizarea") { model.location.requestWhenInUse() }
            default:
                Text("Localizarea este refuzată în Configurări. Administratorul vede această stare.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private func format(_ d: Date?) -> String {
        guard let d else { return "niciodată" }
        return d.formatted(date: .abbreviated, time: .shortened)
    }

    private func icon(_ s: ConsentScope) -> String {
        switch s {
        case .deviceInfo: return "iphone"
        case .location: return "location"
        case .parentalControls: return "hourglass"
        default: return "circle"
        }
    }
}

struct PolicyTextLoader: View {
    @EnvironmentObject private var model: AppModel
    @State private var text: PolicyText?
    @State private var error: String?

    var body: some View {
        Group {
            if let text { PolicyTextView(text: text) }
            else if let error { Text(error).padding() }
            else { ProgressView() }
        }
        .task {
            do { text = try await model.currentPolicyText() } catch {
                self.error = (error as? LocalizedError)?.errorDescription ?? "\(error)"
            }
        }
    }
}

struct LimitationsView: View {
    var body: some View {
        List {
            Section {
                Text("Custos folosește doar API-uri publice Apple și respectă regulile App Store. Următoarele NU sunt posibile pe un iPhone obișnuit și Custos nu le încearcă:")
                    .font(.callout)
            }
            Section {
                ForEach(Self.items, id: \.self) { Text($0) }
            }
        }
        .navigationTitle("Limitări iOS")
    }

    static let items = [
        "Citirea SMS/iMessage, WhatsApp, Messenger sau a altor conversații",
        "Istoricul sau înregistrarea apelurilor",
        "Înregistrarea ambientală sau pornirea ascunsă a microfonului / camerei",
        "Keylogging (înregistrarea tastelor)",
        "Capturi de ecran ale altor aplicații",
        "Istoricul Safari / al altor browsere",
        "Lista aplicațiilor instalate și timpul exact pe fiecare aplicație trimis la server",
        "Ascunderea aplicației sau funcționarea fără știrea utilizatorului",
        "Împiedicarea dezinstalării (posibil doar cu Partajare familială, aprobat de părinte)",
    ]
}
