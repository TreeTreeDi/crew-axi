// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "CrewAXI",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .executable(name: "CrewAXI", targets: ["CrewAXI"])
    ],
    targets: [
        .executableTarget(
            name: "CrewAXI",
            path: "Sources/CrewAXI"
        )
    ]
)
