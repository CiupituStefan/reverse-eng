import SwiftUI
import DeviceActivity

extension DeviceActivityReport.Context {
    /// Must match the context declared in the CustosActivityReport extension.
    static let totalActivity = Self("Total Activity")
}

/// Hosts the DeviceActivityReport extension's view. The usage numbers and app names are
/// rendered by the sandboxed extension process; the Custos app itself cannot read them and
/// the extension has no network access — so this data is LOCAL ONLY by Apple's design.
struct UsageReportView: View {
    @State private var filter = DeviceActivityFilter(
        segment: .daily(during: DateInterval(start: Calendar.current.startOfDay(for: Date()), end: Date())),
        users: .all,
        devices: .init([.iPhone, .iPad]))

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Afișat doar pe acest dispozitiv. iOS nu permite trimiterea acestor date către server.")
                .font(.caption)
                .foregroundStyle(.secondary)
                .padding()
            DeviceActivityReport(.totalActivity, filter: filter)
        }
        .navigationTitle("Timp de utilizare azi")
    }
}
