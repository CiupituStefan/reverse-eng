import UIKit
import ManagedSettings
import ManagedSettingsUI

/// Custom shield shown over blocked apps — states plainly WHO restricts the app and why,
/// so the restriction is never hidden or disguised as a system error.
final class CustosShieldConfiguration: ShieldConfigurationDataSource {
    private func make(_ subtitle: String) -> ShieldConfiguration {
        ShieldConfiguration(
            backgroundBlurStyle: .systemMaterial,
            backgroundColor: nil,
            icon: UIImage(systemName: "hourglass"),
            title: ShieldConfiguration.Label(text: "Restricționat de Custos", color: .label),
            subtitle: ShieldConfiguration.Label(text: subtitle, color: .secondaryLabel),
            primaryButtonLabel: ShieldConfiguration.Label(text: "OK", color: .white),
            primaryButtonBackgroundColor: .systemBlue,
            secondaryButtonLabel: nil)
    }

    private let generic = "Această aplicație este limitată conform regulilor stabilite de administrator, cu acordul tău. Vezi detaliile în aplicația Custos."

    override func configuration(shielding application: Application) -> ShieldConfiguration {
        make(generic)
    }

    override func configuration(shielding application: Application, in category: ActivityCategory) -> ShieldConfiguration {
        make(generic)
    }

    override func configuration(shielding webDomain: WebDomain) -> ShieldConfiguration {
        make("Acest site este limitat de regulile Custos.")
    }

    override func configuration(shielding webDomain: WebDomain, in category: ActivityCategory) -> ShieldConfiguration {
        make("Acest site este limitat de regulile Custos.")
    }
}
