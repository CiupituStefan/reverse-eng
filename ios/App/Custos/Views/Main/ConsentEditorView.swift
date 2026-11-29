import SwiftUI
import CustosKit

/// "Schimbă consimțământul" — PUT /device/consent. Withdrawn scopes stop immediately on device.
struct ConsentEditorView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var selected: Set<ConsentScope> = []
    @State private var busy = false

    var body: some View {
        Form {
            Section {
                Text("Debifarea unei categorii oprește imediat colectarea ei și șterge datele încă netrimise din acea categorie. Administratorul este notificat.")
                    .font(.callout)
            }
            ScopePicker(text: nil, selected: $selected)
            Section {
                Button {
                    busy = true
                    Task {
                        await model.changeConsent(selected)
                        busy = false
                        dismiss()
                    }
                } label: {
                    HStack { Text("Salvează"); if busy { Spacer(); ProgressView() } }
                }
                .disabled(busy || Set(model.localState?.consentedScopes ?? []) == selected)
            }
        }
        .navigationTitle("Consimțământ")
        .onAppear { selected = Set(model.localState?.consentedScopes ?? [.deviceInfo]) }
    }
}
