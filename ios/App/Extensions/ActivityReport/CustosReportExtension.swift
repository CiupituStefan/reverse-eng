import SwiftUI
import DeviceActivity
import FamilyControls
import ManagedSettings

/// DeviceActivityReport extension. Runs in a sandbox without network access; its view is
/// composited into the Custos app. Apple's privacy design: usage data and app identities are
/// visible to the person looking at the screen, never to the host app or a server.
@main
struct CustosReportExtension: DeviceActivityReportExtension {
    var body: some DeviceActivityReportScene {
        TotalActivityReport { summary in
            TotalActivityView(summary: summary)
        }
    }
}

extension DeviceActivityReport.Context {
    static let totalActivity = Self("Total Activity")
}

struct AppUsageRow: Identifiable {
    let id = UUID()
    let name: String
    let token: ApplicationToken?
    let duration: TimeInterval
}

struct ActivitySummary {
    var total: TimeInterval = 0
    var apps: [AppUsageRow] = []
}

struct TotalActivityReport: DeviceActivityReportScene {
    let context: DeviceActivityReport.Context = .totalActivity
    let content: (ActivitySummary) -> TotalActivityView

    func makeConfiguration(representing data: DeviceActivityResults<DeviceActivityData>) async -> ActivitySummary {
        var summary = ActivitySummary()
        var perApp: [String: (ApplicationToken?, TimeInterval)] = [:]
        for await d in data {
            for await segment in d.activitySegments {
                summary.total += segment.totalActivityDuration
                for await category in segment.categories {
                    for await app in category.applications {
                        let name = app.application.localizedDisplayName ?? app.application.bundleIdentifier ?? "Aplicație"
                        let prev = perApp[name]?.1 ?? 0
                        perApp[name] = (app.application.token, prev + app.totalActivityDuration)
                    }
                }
            }
        }
        summary.apps = perApp.map { AppUsageRow(name: $0.key, token: $0.value.0, duration: $0.value.1) }
            .sorted { $0.duration > $1.duration }
        return summary
    }
}

struct TotalActivityView: View {
    let summary: ActivitySummary

    var body: some View {
        List {
            Section {
                HStack {
                    Text("Total azi")
                    Spacer()
                    Text(format(summary.total)).bold()
                }
            }
            Section("Aplicații") {
                ForEach(summary.apps.prefix(30)) { row in
                    HStack {
                        if let token = row.token { Label(token).labelStyle(.iconOnly) }
                        Text(row.name)
                        Spacer()
                        Text(format(row.duration)).foregroundStyle(.secondary)
                    }
                }
            }
        }
    }

    private func format(_ t: TimeInterval) -> String {
        let f = DateComponentsFormatter()
        f.allowedUnits = [.hour, .minute]
        f.unitsStyle = .abbreviated
        f.zeroFormattingBehavior = .dropAll
        return f.string(from: t) ?? "0m"
    }
}
