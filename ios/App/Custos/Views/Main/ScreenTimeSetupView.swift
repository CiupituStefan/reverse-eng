import SwiftUI
import FamilyControls

/// Explains and requests FamilyControls authorisation (.individual vs .child).
struct ScreenTimeSetupView: View {
    @EnvironmentObject private var model: AppModel
    @State private var mode: ScreenTimeMode = .individual

    var body: some View {
        Form {
            Section {
                Text("Pentru limite de timp, blocarea aplicațiilor și programul de odihnă, iOS cere autorizarea Screen Time. Va apărea o fereastră de sistem Apple.")
                    .font(.callout)
            }
            Section("Tip de dispozitiv") {
                Picker("Mod", selection: $mode) {
                    ForEach(ScreenTimeMode.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.inline)
                .labelsHidden()
                Text(mode.explanation).font(.caption).foregroundStyle(.secondary)
            }
            if let e = model.screenTimeAuth.lastError {
                Section { Text(e).foregroundStyle(.red) }
            }
            Section {
                Button("Autorizează Screen Time") {
                    Task {
                        await model.screenTimeAuth.request(mode)
                        if let p = model.policy { model.apply(policy: p) }
                    }
                }
                LabeledContent("Stare", value: statusText)
            }
        }
        .navigationTitle("Screen Time")
    }

    private var statusText: String {
        switch model.screenTimeAuth.status {
        case .approved: return "aprobat"
        case .denied: return "refuzat"
        case .notDetermined: return "necerut"
        @unknown default: return "necunoscut"
        }
    }
}
