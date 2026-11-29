import SwiftUI
import CustosKit

/// Onboarding: server + pairing code (typed, or from the dashboard QR via custos:// deep link)
/// → transparency notice (GET /device/policy-text) → explicit per-scope consent → enrol.
/// Nothing is collected before the last step succeeds (contract rule 6.1).
struct OnboardingView: View {
    @EnvironmentObject private var model: AppModel

    enum Step { case server, notice, consent }

    @State private var step: Step = .server
    @State private var server = ""
    @State private var code = ""
    @State private var serverURL: URL?
    @State private var policyText: PolicyText?
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Group {
                switch step {
                case .server:
                    ServerStepView(server: $server, code: $code, busy: busy, error: error) { await loadNotice() }
                case .notice:
                    if let policyText {
                        TransparencyStepView(text: policyText,
                                             onBack: { step = .server },
                                             onContinue: { step = .consent })
                    }
                case .consent:
                    if let policyText, let serverURL {
                        ConsentStepView(text: policyText, serverURL: serverURL, code: code,
                                        onBack: { step = .notice })
                    }
                }
            }
            .navigationTitle("Custos")
        }
        .onChange(of: model.pendingDeepLink) { link in
            guard let link else { return }
            server = link.serverURL.absoluteString
            code = PairingCode.display(link.pairingCode)
            model.pendingDeepLink = nil
            Task { await loadNotice() }
        }
        .onAppear {
            if let link = model.pendingDeepLink {
                server = link.serverURL.absoluteString
                code = PairingCode.display(link.pairingCode)
                model.pendingDeepLink = nil
            }
        }
    }

    private func loadNotice() async {
        error = nil
        guard PairingCode.isValid(code) else {
            error = "Codul de asociere are 8 caractere (litere A–Z și cifre 2–9), de ex. K7Q2-9MZX."
            return
        }
        busy = true
        defer { busy = false }
        do {
            let (url, text) = try await model.fetchPolicyText(server: server)
            serverURL = url
            policyText = text
            step = .notice
        } catch ServerURLError.insecureScheme {
            error = "Serverul trebuie să folosească HTTPS."
        } catch ServerURLError.invalid {
            error = "Adresa serverului nu este validă."
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription ?? "\(error)"
        }
    }
}

struct ServerStepView: View {
    @Binding var server: String
    @Binding var code: String
    let busy: Bool
    let error: String?
    let onNext: () async -> Void

    var body: some View {
        Form {
            Section {
                Text("Custos este o aplicație transparentă de administrare a dispozitivului. Ea funcționează doar cu acordul tău explicit și o poți deconecta oricând.")
                    .font(.callout)
            }
            Section("Server") {
                TextField("https://custos.exemplu.ro", text: $server)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }
            Section {
                TextField("K7Q2-9MZX", text: $code)
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .font(.system(.title3, design: .monospaced))
                    .onChange(of: code) { new in
                        let formatted = PairingCode.display(new)
                        if formatted != new { code = formatted }
                    }
            } header: {
                Text("Cod de asociere")
            } footer: {
                Text("Primești codul de la administrator. Poți scana și codul QR din panoul de administrare cu aplicația Cameră — se deschide automat Custos.")
            }
            if let error {
                Section { Text(error).foregroundStyle(.red) }
            }
            Section {
                Button {
                    Task { await onNext() }
                } label: {
                    HStack {
                        Text("Continuă")
                        if busy { Spacer(); ProgressView() }
                    }
                }
                .disabled(busy || server.isEmpty || code.isEmpty)
            }
        }
    }
}

struct TransparencyStepView: View {
    let text: PolicyText
    let onBack: () -> Void
    let onContinue: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            PolicyTextView(text: text)
            HStack {
                Button("Înapoi", action: onBack)
                Spacer()
                Button("Am citit, continuă", action: onContinue)
                    .buttonStyle(.borderedProminent)
            }
            .padding()
        }
    }
}

struct ConsentStepView: View {
    @EnvironmentObject private var model: AppModel
    let text: PolicyText
    let serverURL: URL
    let code: String
    let onBack: () -> Void

    @State private var acceptedBy = ""
    @State private var deviceName = DeviceInfoProvider.shared.suggestedDeviceName
    @State private var selected: Set<ConsentScope> = [.deviceInfo]
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        Form {
            Section {
                Text("Alege ce date accepți să fie colectate. „Informații dispozitiv” este obligatoriu. Poți schimba oricând alegerea din ecranul principal.")
                    .font(.callout)
            }
            ScopePicker(text: text, selected: $selected)
            Section("Cine acceptă") {
                TextField("Numele tău complet", text: $acceptedBy)
                    .textContentType(.name)
                TextField("Numele dispozitivului", text: $deviceName)
            }
            if let error { Section { Text(error).foregroundStyle(.red) } }
            Section {
                Button {
                    Task { await enroll() }
                } label: {
                    HStack {
                        Text("Accept și conectez dispozitivul")
                        if busy { Spacer(); ProgressView() }
                    }
                }
                .disabled(busy || acceptedBy.trimmingCharacters(in: .whitespaces).isEmpty || deviceName.isEmpty)
                Button("Înapoi", action: onBack).disabled(busy)
            }
        }
    }

    private func enroll() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await model.enroll(serverURL: serverURL, code: code, deviceName: deviceName,
                                   acceptedBy: acceptedBy.trimmingCharacters(in: .whitespaces),
                                   policyText: text, scopes: selected)
        } catch APIError.policyVersionMismatch {
            error = "Nota de transparență a fost actualizată între timp. Revino la pasul anterior pentru a o citi din nou."
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription ?? "\(error)"
        }
    }
}
