// swift-tools-version:5.10
// CustosKit — platform-neutral core of the Custos iOS agent.
// Builds and tests on Linux (swift build / swift test) as well as iOS 16+ / macOS 13+.
import PackageDescription

let package = Package(
    name: "CustosKit",
    platforms: [
        .iOS(.v16),
        .macOS(.v13),
    ],
    products: [
        .library(name: "CustosKit", targets: ["CustosKit"]),
    ],
    targets: [
        .target(
            name: "CustosKit",
            path: "Sources/CustosKit"
        ),
        .testTarget(
            name: "CustosKitTests",
            dependencies: ["CustosKit"],
            path: "Tests/CustosKitTests"
        ),
    ]
)
