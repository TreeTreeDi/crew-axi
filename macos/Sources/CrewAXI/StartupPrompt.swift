import AppKit
import SwiftUI

struct StartupPrompt: Equatable {
    var title: String
    var detail: String
    var commands: [String]
    var diagnostics: String?

    static let nodeInstallCommand = "brew install node"
    static let nodeUpgradeCommand = "brew upgrade node"
    static let crewAxiInstallCommand = "npm install -g crew-axi"
    static let minNodeMajor = 20

    static func missingNode(alsoMissingCrewAxi: Bool) -> StartupPrompt {
        var commands = [nodeInstallCommand]
        if alsoMissingCrewAxi {
            commands.append(crewAxiInstallCommand)
        }
        let detail = alsoMissingCrewAxi
            ? "CrewAXI.app is a standalone wrapper. It needs Node.js \(minNodeMajor)+ and the crew-axi CLI on your PATH before it can start the local UI."
            : "CrewAXI.app launches the crew-axi CLI, which requires Node.js \(minNodeMajor) or newer. Install Node.js, then click Retry."
        return StartupPrompt(
            title: "Node.js is not installed",
            detail: detail,
            commands: commands,
            diagnostics: nil
        )
    }

    static func nodeTooOld(version: String, alsoMissingCrewAxi: Bool) -> StartupPrompt {
        var commands = [nodeUpgradeCommand]
        if alsoMissingCrewAxi {
            commands.append(crewAxiInstallCommand)
        }
        return StartupPrompt(
            title: "Node.js \(version) is too old",
            detail: "crew-axi requires Node.js \(minNodeMajor) or newer (found \(version)). Upgrade Node.js, then click Retry.",
            commands: commands,
            diagnostics: nil
        )
    }

    static func missingCrewAxi() -> StartupPrompt {
        StartupPrompt(
            title: "crew-axi CLI is not installed",
            detail: "CrewAXI.app does not bundle the CLI. Install crew-axi globally, then click Retry.",
            commands: [crewAxiInstallCommand],
            diagnostics: nil
        )
    }

    static func launchFailed(detail: String) -> StartupPrompt {
        if stderrIndicatesMissingNode(detail) {
            return missingNode(alsoMissingCrewAxi: false)
        }
        return StartupPrompt(
            title: "Unable to start crew-axi",
            detail: "The crew-axi CLI was found but exited before the UI server came up. Fix the error below, then click Retry.",
            commands: [],
            diagnostics: detail
        )
    }

    static func stderrIndicatesMissingNode(_ text: String) -> Bool {
        let lower = text.lowercased()
        return lower.contains("env: node")
            || lower.contains("node: command not found")
            || lower.contains("node: not found")
            || (lower.contains("no such file") && lower.contains("node"))
    }
}

struct StartupPromptView: View {
    let prompt: StartupPrompt
    let onRetry: () -> Void
    let onQuit: () -> Void
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.system(size: 28))
                    .foregroundStyle(.orange)
                    .symbolRenderingMode(.hierarchical)
                VStack(alignment: .leading, spacing: 6) {
                    Text(prompt.title)
                        .font(.title2.weight(.semibold))
                    Text(prompt.detail)
                        .font(.body)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            if !prompt.commands.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Install with Terminal")
                        .font(.subheadline.weight(.semibold))
                    ForEach(prompt.commands, id: \.self) { command in
                        Text(command)
                            .font(.system(.body, design: .monospaced))
                            .textSelection(.enabled)
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(.quaternary, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                }
            }

            if let diagnostics = prompt.diagnostics, !diagnostics.isEmpty {
                DisclosureGroup("Error details") {
                    ScrollView {
                        Text(diagnostics)
                            .font(.system(.caption, design: .monospaced))
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(maxHeight: 140)
                }
            }

            HStack(spacing: 8) {
                if !prompt.commands.isEmpty {
                    Button(copied ? "Copied" : "Copy command") {
                        let pasteboard = NSPasteboard.general
                        pasteboard.clearContents()
                        pasteboard.setString(prompt.commands.joined(separator: "\n"), forType: .string)
                        copied = true
                    }
                }
                Spacer()
                Button("Quit") { onQuit() }
                Button("Retry") { onRetry() }
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(28)
        .frame(maxWidth: 560)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
