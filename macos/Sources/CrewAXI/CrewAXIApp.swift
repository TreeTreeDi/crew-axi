import AppKit
import SwiftUI
import UserNotifications
import WebKit

struct JobsResponse: Decodable {
    struct Counts: Decodable {
        let running: Int
        let queued: Int
        let done: Int
        let failed: Int
        let killed: Int
    }
    struct JobItem: Decodable {
        let id: String
        let tier: String
        let status: String
        let promptPreview: String?
    }
    let daemonState: String
    let counts: Counts
    let jobs: [JobItem]
}

@MainActor
final class ServerManager: ObservableObject {
    static let shared = ServerManager()

    @Published var baseURL: URL?
    @Published var startupPrompt: StartupPrompt?
    @Published var runningCount: Int = 0
    @Published var queuedCount: Int = 0
    @Published var notificationsMuted: Bool = false

    private var process: Process?
    private var isStarting = false
    private var pollTask: Task<Void, Never>?
    private var stderrBuffer = ""
    private var lastStatuses: [String: String] = [:]
    private var hasPrimedStatuses = false

    private init() {}

    func startIfNeeded() {
        if process?.isRunning == true || isStarting { return }
        isStarting = true
        startupPrompt = nil
        stderrBuffer = ""

        requestNotificationPermissionIfBundled()

        let resolvedPath = Self.resolveLoginPath()
        let nodeBin = Self.findExecutable(named: "node", in: resolvedPath)
        let crewBin = Self.findExecutable(named: "crew-axi", in: resolvedPath)

        if nodeBin == nil {
            startupPrompt = .missingNode(alsoMissingCrewAxi: crewBin == nil)
            isStarting = false
            return
        }
        if let nodeBin, let version = Self.readNodeVersion(at: nodeBin),
           version.major < StartupPrompt.minNodeMajor {
            startupPrompt = .nodeTooOld(version: version.raw, alsoMissingCrewAxi: crewBin == nil)
            isStarting = false
            return
        }
        guard let crewBin else {
            startupPrompt = .missingCrewAxi()
            isStarting = false
            return
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: crewBin)
        proc.arguments = ["config", "ui", "--port", "0", "--no-open"]

        var env = ProcessInfo.processInfo.environment
        env["PATH"] = resolvedPath
        proc.environment = env

        let stderrPipe = Pipe()
        proc.standardError = stderrPipe
        proc.standardOutput = FileHandle.nullDevice

        stderrPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let chunk = String(data: data, encoding: .utf8) else { return }
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.stderrBuffer += chunk
                if self.baseURL == nil, let url = Self.parseServerURL(from: self.stderrBuffer) {
                    self.baseURL = url
                    self.startPolling()
                }
            }
        }

        proc.terminationHandler = { [weak self] finishedProc in
            Task { @MainActor [weak self] in
                guard let self else { return }
                stderrPipe.fileHandleForReading.readabilityHandler = nil
                if self.process === finishedProc {
                    self.process = nil
                    if self.baseURL == nil {
                        let detail = self.stderrBuffer.trimmingCharacters(in: .whitespacesAndNewlines)
                        let fallback = "crew-axi config ui exited (\(finishedProc.terminationStatus))"
                        self.startupPrompt = .launchFailed(detail: detail.isEmpty ? fallback : detail)
                    }
                }
            }
        }

        do {
            try proc.run()
            self.process = proc
            self.isStarting = false
        } catch {
            self.startupPrompt = .launchFailed(detail: error.localizedDescription)
            self.isStarting = false
        }
    }

    func stop() {
        pollTask?.cancel()
        pollTask = nil
        if let proc = process, proc.isRunning {
            proc.terminate()
        }
        process = nil
    }

    private func startPolling() {
        pollTask?.cancel()
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                await self.pollJobs()
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    private func pollJobs() async {
        guard let baseURL else { return }
        let jobsURL = baseURL.appendingPathComponent("api/jobs")
        do {
            let (data, response) = try await URLSession.shared.data(from: jobsURL)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { return }
            let decoded = try JSONDecoder().decode(JobsResponse.self, from: data)
            self.runningCount = decoded.counts.running
            self.queuedCount = decoded.counts.queued
            NSApp.dockTile.badgeLabel = self.runningCount > 0 ? "\(self.runningCount)" : nil

            var nextMap: [String: String] = [:]
            for job in decoded.jobs {
                nextMap[job.id] = job.status
                if hasPrimedStatuses,
                   let prev = lastStatuses[job.id],
                   (prev == "running" || prev == "queued"),
                   (job.status == "done" || job.status == "failed"),
                   !notificationsMuted {
                    postCompletionNotification(job: job)
                }
            }
            lastStatuses = nextMap
            hasPrimedStatuses = true
        } catch {
            // Transient poll errors are ignored
        }
    }

    private func requestNotificationPermissionIfBundled() {
        guard Bundle.main.bundleIdentifier != nil else { return }
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    private func postCompletionNotification(job: JobsResponse.JobItem) {
        guard Bundle.main.bundleIdentifier != nil else { return }
        let content = UNMutableNotificationContent()
        content.title = job.status == "done"
            ? "crew-axi · \(job.id) done"
            : "crew-axi · \(job.id) failed"
        content.body = "[\(job.tier)] \(job.promptPreview ?? "")"
        content.sound = job.status == "failed" ? .default : nil
        let request = UNNotificationRequest(
            identifier: "crew-axi-\(job.id)-\(job.status)",
            content: content,
            trigger: nil
        )
        UNUserNotificationCenter.current().add(request) { _ in }
    }

    private static func parseServerURL(from text: String) -> URL? {
        let pattern = #"http://127\.0\.0\.1:\d+"#
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return nil }
        let range = NSRange(text.startIndex..., in: text)
        guard let match = regex.firstMatch(in: text, range: range),
              let swiftRange = Range(match.range, in: text) else {
            return nil
        }
        return URL(string: String(text[swiftRange]))
    }

    private static func resolveLoginPath() -> String {
        let fallback = [
            "\(NSHomeDirectory())/.local/bin",
            "\(NSHomeDirectory())/.volta/bin",
            "\(NSHomeDirectory())/.local/share/fnm/aliases/default/bin",
            "/opt/homebrew/bin",
            "/opt/homebrew/opt/node/bin",
            "/opt/homebrew/opt/node@22/bin",
            "/opt/homebrew/opt/node@20/bin",
            "/usr/local/bin",
            "/usr/bin",
            "/bin",
            "/usr/sbin",
            "/sbin",
        ].joined(separator: ":")

        let shell = Process()
        shell.executableURL = URL(fileURLWithPath: "/bin/zsh")
        shell.arguments = ["-lc", "echo \"$PATH\""]
        let pipe = Pipe()
        shell.standardOutput = pipe
        shell.standardError = FileHandle.nullDevice

        do {
            try shell.run()
            shell.waitUntilExit()
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            let out = String(data: data, encoding: .utf8)?
                .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !out.isEmpty {
                return "\(out):\(fallback)"
            }
        } catch {
            // Fall through to fallback PATH
        }
        return fallback
    }

    private static func findExecutable(named name: String, in pathEnv: String) -> String? {
        let fm = FileManager.default
        for dir in pathEnv.split(separator: ":") {
            let candidate = "\(dir)/\(name)"
            if fm.isExecutableFile(atPath: candidate) {
                return candidate
            }
        }
        return nil
    }

    private static func readNodeVersion(at path: String) -> (major: Int, raw: String)? {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: path)
        proc.arguments = ["-p", "process.versions.node"]
        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = FileHandle.nullDevice
        do {
            try proc.run()
            proc.waitUntilExit()
            guard proc.terminationStatus == 0 else { return nil }
            let raw = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
                .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            guard let majorToken = raw.split(separator: ".").first, let major = Int(majorToken) else {
                return nil
            }
            return (major, raw)
        } catch {
            return nil
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        Task { @MainActor in
            ServerManager.shared.startIfNeeded()
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            sender.windows.first?.makeKeyAndOrderFront(nil)
        }
        sender.activate(ignoringOtherApps: true)
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        Task { @MainActor in
            ServerManager.shared.stop()
        }
    }
}

struct CrewWebView: NSViewRepresentable {
    let url: URL
    let onOpenWindow: () -> Void
    let onToggleMute: () -> Void
    let onQuit: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onOpenWindow: onOpenWindow, onToggleMute: onToggleMute, onQuit: onQuit)
    }

    func makeNSView(context: Context) -> WKWebView {
        let controller = WKUserContentController()
        controller.add(context.coordinator, name: "crewAxi")

        let config = WKWebViewConfiguration()
        config.userContentController = controller

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isInspectable = true
        webView.setValue(false, forKey: "drawsBackground")
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {
        if nsView.url?.host != url.host || nsView.url?.port != url.port {
            nsView.load(URLRequest(url: url))
        }
    }

    final class Coordinator: NSObject, WKScriptMessageHandler {
        let onOpenWindow: () -> Void
        let onToggleMute: () -> Void
        let onQuit: () -> Void

        init(onOpenWindow: @escaping () -> Void, onToggleMute: @escaping () -> Void, onQuit: @escaping () -> Void) {
            self.onOpenWindow = onOpenWindow
            self.onToggleMute = onToggleMute
            self.onQuit = onQuit
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any],
                  let type = body["type"] as? String else { return }
            Task { @MainActor in
                switch type {
                case "openWindow":
                    self.onOpenWindow()
                case "toggleMute":
                    self.onToggleMute()
                case "quit":
                    self.onQuit()
                default:
                    break
                }
            }
        }
    }
}

struct CrewHostView: View {
    let mode: String
    @ObservedObject var serverManager: ServerManager
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        Group {
            if let baseURL = serverManager.baseURL,
               let targetURL = URL(string: "\(baseURL.absoluteString)/?mode=\(mode)") {
                CrewWebView(
                    url: targetURL,
                    onOpenWindow: {
                        openWindow(id: "main")
                        NSApp.activate(ignoringOtherApps: true)
                    },
                    onToggleMute: {
                        serverManager.notificationsMuted.toggle()
                    },
                    onQuit: {
                        serverManager.stop()
                        NSApp.terminate(nil)
                    }
                )
            } else if let prompt = serverManager.startupPrompt {
                StartupPromptView(
                    prompt: prompt,
                    onRetry: { serverManager.startIfNeeded() },
                    onQuit: {
                        serverManager.stop()
                        NSApp.terminate(nil)
                    }
                )
            } else {
                VStack(spacing: 10) {
                    ProgressView()
                    Text("Starting crew-axi…")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .onAppear {
            serverManager.startIfNeeded()
        }
    }
}

@main
struct CrewAXIApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var serverManager = ServerManager.shared

    var body: some Scene {
        Window("crew-axi", id: "main") {
            CrewHostView(mode: "window", serverManager: serverManager)
                .frame(minWidth: 720, minHeight: 480)
        }
        .defaultSize(width: 940, height: 640)
    }
}
