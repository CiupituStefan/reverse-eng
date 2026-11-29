import SwiftUI
import CustosKit

/// Renders the server's transparency notice (markdown) and the per-scope descriptions.
struct PolicyTextView: View {
    let text: PolicyText

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(text.title).font(.title2.bold())
                Text("Versiune: \(text.policyVersion)").font(.caption).foregroundStyle(.secondary)
                Text(markdown(text.body))
                Divider()
                Text("Categorii de date").font(.headline)
                ForEach(text.scopes, id: \.scope) { s in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(s.title).font(.subheadline.bold())
                            if !CustosKitInfo.supportedScopes.contains(s.scope) {
                                Text("nu se aplică pe iOS")
                                    .font(.caption2)
                                    .padding(.horizontal, 6).padding(.vertical, 2)
                                    .background(Color.secondary.opacity(0.15), in: Capsule())
                            }
                        }
                        Text(s.description).font(.callout).foregroundStyle(.secondary)
                    }
                }
            }
            .padding()
        }
    }

    private func markdown(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
            ?? AttributedString(s)
    }
}

/// Per-scope toggles. Only scopes iOS can actually honour are selectable; the others are
/// listed as unavailable so the user sees exactly what is (and is not) possible.
struct ScopePicker: View {
    let text: PolicyText?
    @Binding var selected: Set<ConsentScope>

    var body: some View {
        Section("Date colectate pe acest iPhone") {
            ForEach(CustosKitInfo.supportedScopes, id: \.self) { scope in
                Toggle(isOn: binding(scope)) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title(scope))
                        Text(description(scope)).font(.caption).foregroundStyle(.secondary)
                    }
                }
                .disabled(scope == .deviceInfo)
            }
        }
        Section {
            ForEach(ScopeInfo.unavailableOnIOS, id: \.0) { scope, reason in
                VStack(alignment: .leading, spacing: 2) {
                    Text(title(scope)).foregroundStyle(.secondary)
                    Text(reason).font(.caption).foregroundStyle(.secondary)
                }
            }
        } header: {
            Text("Nu pot fi colectate pe iOS")
        }
    }

    private func binding(_ scope: ConsentScope) -> Binding<Bool> {
        Binding(get: { selected.contains(scope) || scope == .deviceInfo },
                set: { on in if on { selected.insert(scope) } else if scope != .deviceInfo { selected.remove(scope) } })
    }

    private func title(_ s: ConsentScope) -> String {
        text?.scopes.first(where: { $0.scope == s })?.title ?? ScopeInfo.title(s)
    }

    private func description(_ s: ConsentScope) -> String {
        text?.scopes.first(where: { $0.scope == s })?.description ?? ScopeInfo.iosDescription(s)
    }
}

enum ScopeInfo {
    static func title(_ s: ConsentScope) -> String {
        switch s {
        case .deviceInfo: return "Informații dispozitiv"
        case .appUsage: return "Utilizarea aplicațiilor"
        case .appInventory: return "Lista aplicațiilor instalate"
        case .location: return "Localizare"
        case .webHistory: return "Istoric web"
        case .sessions: return "Sesiuni"
        case .usb: return "USB"
        case .print: return "Imprimare"
        case .files: return "Fișiere"
        case .network: return "Rețea"
        case .screenshots: return "Capturi de ecran"
        case .parentalControls: return "Control parental"
        }
    }

    static func iosDescription(_ s: ConsentScope) -> String {
        switch s {
        case .deviceInfo: return "Model, versiune iOS, baterie, tip conexiune, starea permisiunilor."
        case .location: return "Poziții aproximative la deplasări semnificative, la cererea administratorului și intrare/ieșire din zone (geofence)."
        case .parentalControls: return "Limite de timp, blocare aplicații și program de odihnă prin Screen Time. Se trimite doar „limită atinsă”, fără numele aplicației."
        default: return ""
        }
    }

    static let unavailableOnIOS: [(ConsentScope, String)] = [
        (.appUsage, "iOS nu permite exportul timpului petrecut pe aplicații; îl poți vedea doar local, în Custos."),
        (.appInventory, "iOS nu oferă lista aplicațiilor instalate altor aplicații."),
        (.webHistory, "Istoricul Safari nu este accesibil altor aplicații."),
        (.screenshots, "Aplicațiile iOS nu pot captura ecranul altor aplicații."),
        (.sessions, "Specific Windows."), (.usb, "Specific Windows."), (.print, "Specific Windows."),
        (.files, "Specific Windows."), (.network, "Specific Windows."),
    ]
}
