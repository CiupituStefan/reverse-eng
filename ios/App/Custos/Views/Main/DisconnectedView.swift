import SwiftUI

/// Shown after 410 (revoked by admin) or after the user disconnected (contract rule 6.6).
struct DisconnectedView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "link.badge.plus")
                .font(.system(size: 56))
                .foregroundStyle(.secondary)
            Text("Dispozitiv deconectat").font(.title2.bold())
            Text("Colectarea datelor s-a oprit. Tokenul, datele locale și restricțiile Screen Time au fost șterse. Poți dezinstala aplicația sau te poți conecta din nou cu un cod nou.")
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
            Button("Conectează din nou") { Task { await model.startOver() } }
                .buttonStyle(.borderedProminent)
        }
        .padding(32)
    }
}
