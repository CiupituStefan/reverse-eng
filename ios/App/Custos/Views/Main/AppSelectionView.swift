import SwiftUI
import FamilyControls
import CustosKit

/// Maps the admin's bundle-id rules to Screen Time selections.
///
/// iOS gives apps only opaque ApplicationTokens — Custos cannot find "com.zhiliaoapp.musically"
/// by itself. For each rule the user picks the matching app(s)/categories with Apple's
/// FamilyActivityPicker. The selection stays on the device; nothing about it is uploaded.
struct AppSelectionView: View {
    @EnvironmentObject private var model: AppModel
    @State private var editingLimit: String?
    @State private var editingBlocked = false
    @State private var editingAllowed = false
    @State private var draft = FamilyActivitySelection()

    var body: some View {
        List {
            Section {
                Text("Administratorul a definit reguli folosind identificatorul aplicației. iOS nu permite Custos să recunoască singur aplicațiile, așa că alege tu aplicația corespunzătoare fiecărei reguli.")
                    .font(.caption)
            }
            if let policy = model.policy {
                Section("Limite zilnice") {
                    if policy.appLimits.isEmpty { Text("Nicio limită").foregroundStyle(.secondary) }
                    ForEach(policy.appLimits, id: \.packageName) { limit in
                        Button {
                            draft = model.screenTime.selections.mapping(for: limit.packageName)?.selection ?? FamilyActivitySelection()
                            editingLimit = limit.packageName
                        } label: {
                            row(label: limit.packageName, detail: "\(limit.dailyMinutes) min/zi",
                                selection: model.screenTime.selections.mapping(for: limit.packageName)?.selection)
                        }
                    }
                }
                Section("Aplicații blocate") {
                    if policy.blockedApps.isEmpty { Text("Nicio aplicație blocată").foregroundStyle(.secondary) }
                    ForEach(policy.blockedApps, id: \.self) { Text($0).font(.callout.monospaced()) }
                    if !policy.blockedApps.isEmpty {
                        Button("Alege aplicațiile blocate") {
                            draft = model.screenTime.selections.blocked
                            editingBlocked = true
                        }
                        selectionSummary(model.screenTime.selections.blocked)
                    }
                }
                if policy.downtime?.enabled == true {
                    Section("Permise în programul de odihnă") {
                        Button("Alege aplicațiile permise") {
                            draft = model.screenTime.selections.downtimeAllowed
                            editingAllowed = true
                        }
                        selectionSummary(model.screenTime.selections.downtimeAllowed)
                    }
                }
            }
            if let e = model.screenTime.lastError { Section { Text(e).foregroundStyle(.red) } }
        }
        .navigationTitle("Aplicații")
        .familyActivityPicker(isPresented: Binding(get: { editingLimit != nil }, set: { if !$0 { commitLimit() } }),
                              selection: $draft)
        .familyActivityPicker(isPresented: Binding(get: { editingBlocked }, set: { if !$0 { commitBlocked() } }),
                              selection: $draft)
        .familyActivityPicker(isPresented: Binding(get: { editingAllowed }, set: { if !$0 { commitAllowed() } }),
                              selection: $draft)
    }

    private func commitLimit() {
        guard let pkg = editingLimit else { return }
        editingLimit = nil
        var s = model.screenTime.selections
        s.limits.removeAll { $0.packageName == pkg }
        if !draft.applicationTokens.isEmpty || !draft.categoryTokens.isEmpty || !draft.webDomainTokens.isEmpty {
            s.limits.append(AppLimitMapping(packageName: pkg, selection: draft))
        }
        model.screenTime.selections = s
        model.screenTime.saveSelections(policy: model.policy)
    }

    private func commitBlocked() {
        editingBlocked = false
        model.screenTime.selections.blocked = draft
        model.screenTime.selections.blockedLabels = model.policy?.blockedApps ?? []
        model.screenTime.saveSelections(policy: model.policy)
    }

    private func commitAllowed() {
        editingAllowed = false
        model.screenTime.selections.downtimeAllowed = draft
        model.screenTime.saveSelections(policy: model.policy)
    }

    @ViewBuilder
    private func row(label: String, detail: String, selection: FamilyActivitySelection?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(label).font(.callout.monospaced())
                Spacer()
                Text(detail).foregroundStyle(.secondary)
            }
            if let selection { selectionSummary(selection) } else {
                Text("Neasociată — atinge pentru a alege aplicația").font(.caption).foregroundStyle(.orange)
            }
        }
    }

    @ViewBuilder
    private func selectionSummary(_ s: FamilyActivitySelection) -> some View {
        // Label(token) renders the app's icon + name on device; the app itself never learns them.
        ForEach(Array(s.applicationTokens), id: \.self) { token in
            Label(token).font(.caption)
        }
        ForEach(Array(s.categoryTokens), id: \.self) { token in
            Label(token).font(.caption)
        }
        if s.applicationTokens.isEmpty && s.categoryTokens.isEmpty && s.webDomainTokens.isEmpty {
            Text("Nimic selectat").font(.caption).foregroundStyle(.secondary)
        }
    }
}
