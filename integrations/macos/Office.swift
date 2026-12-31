import AppKit
import UserNotifications
import WebKit

// Read the launcher’s private URL from a pipe. Never put its token in argv, logs or a browser profile.
private func dashboardURL() -> URL? {
    guard let node = Bundle.main.object(forInfoDictionaryKey: "OfficeNode") as? String,
          let script = Bundle.main.object(forInfoDictionaryKey: "OfficeDashboard") as? String else { return nil }
    let launcher = Process(), output = Pipe()
    launcher.executableURL = URL(fileURLWithPath: node)
    // Installed copies include the dashboard in Resources. Development builds
    // keep the absolute script path so changes in the checkout are live.
    guard let dashboard = script.hasPrefix("/") ? script : Bundle.main.resourceURL?.appendingPathComponent(script).path else { return nil }
    launcher.arguments = [dashboard, "--reuse", "--detach"]
    launcher.standardOutput = output
    launcher.standardError = FileHandle.nullDevice
    do { try launcher.run() } catch { return nil }
    let data = output.fileHandleForReading.readDataToEndOfFile()
    launcher.waitUntilExit()
    guard launcher.terminationStatus == 0,
          let line = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
          line.range(of: #"^http://127\.0\.0\.1:[0-9]{1,5}/\?token=[A-Za-z0-9_-]{32}$"#, options: .regularExpression) != nil
    else { return nil }
    return URL(string: line)
}

@main @MainActor
final class Office: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate {
    static func main() {
        let app = NSApplication.shared
        let office = Office()
        app.delegate = office
        withExtendedLifetime(office) { app.run() }
    }

    private let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private lazy var character = MenuCharacter(button: status.button)
    // A menu-only launch can stay windowless for the entire login session.
    private var window: NSWindow?
    private var opening = false
    private var wantsConversations = false
    private weak var loadedPage: WKWebView?
    private var port: Int?
    private var dashboard: Task<URL?, Never>?
    private var monitor: Task<Void, Never>?
    private var authorization: Task<Void, Never>?
    private var alertsEnabled = false
    private var stream: URLSessionTask?
    private var attention = Attention()
    private lazy var session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)
    private let center = UNUserNotificationCenter.current()
    private let notifyPreference = "notifyOnAttention"
    private let pendingPermission = "pendingNotificationPermission"

    func applicationDidFinishLaunching(_ notification: Notification) {
        center.delegate = self
        character.show(.connecting)
        let menu = NSMenu()
        menu.delegate = self
        menu.addItem(withTitle: "Show Office", action: #selector(show), keyEquivalent: "")
        menu.addItem(withTitle: "Show Conversations", action: #selector(showConversations), keyEquivalent: "")
        menu.addItem(withTitle: "Hide Office", action: #selector(hide), keyEquivalent: "w")
        menu.addItem(withTitle: "Reload Office", action: #selector(reload), keyEquivalent: "r")
        menu.addItem(.separator())
        menu.addItem(withTitle: "Notify When Agents Need Me", action: #selector(toggleAlerts), keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit The Office", action: #selector(quit), keyEquivalent: "q")
        for item in menu.items where !item.isSeparatorItem { item.target = self }
        status.menu = menu
        monitor = Task { await listenForAttention() }
        if !CommandLine.arguments.contains("--menu-only") { show() }
        if CommandLine.arguments.contains("--enable-notifications") {
            startAlerts(request: true)
        } else if UserDefaults.standard.bool(forKey: notifyPreference) || UserDefaults.standard.bool(forKey: pendingPermission) {
            startAlerts(request: false)
        }
    }

    private func makeWindow() -> NSWindow {
        let main = NSMenu()
        main.addItem(withTitle: "The Office", action: nil, keyEquivalent: "").submenu = status.menu?.copy() as? NSMenu
        NSApp.mainMenu = main
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 740, height: 720),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: true)
        window.title = "The Office"
        window.delegate = self
        window.contentMinSize = NSSize(width: 360, height: 300)
        window.center()
        return window
    }

    @objc private func show() {
        let window = self.window ?? makeWindow()
        self.window = window
        if #available(macOS 14, *) { NSApp.activate() } else { NSApp.activate(ignoringOtherApps: true) }
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        openIfNeeded()
    }

    @objc private func showConversations() {
        wantsConversations = true
        show()
        if let web = loadedPage { openConversations(in: web) }
    }

    private func openConversations(in web: WKWebView) {
        guard wantsConversations, web === window?.contentView else { return }
        wantsConversations = false
        web.evaluateJavaScript("window.showOfficeConversations?.()")
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === window?.contentView else { return }
        loadedPage = webView
        openConversations(in: webView)
    }

    @objc private func hide() { wantsConversations = false; window?.orderOut(nil); unload() }
    @objc private func reload() {
        if stream == nil { dashboard = nil }
        unload()
        show()
    }
    @objc private func quit() { NSApp.terminate(nil) }

    // Hiding the page releases WebKit. The menu bar keeps the single attention feed.
    private func unload() {
        guard let window else { return }
        loadedPage = nil
        (window.contentView as? WKWebView)?.stopLoading()
        window.contentView = nil
        port = nil
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool { hide(); return false }
    func windowDidMiniaturize(_ notification: Notification) { unload() }
    func windowDidDeminiaturize(_ notification: Notification) { openIfNeeded() }
    func applicationDidHide(_ notification: Notification) { unload() }
    func applicationDidUnhide(_ notification: Notification) { openIfNeeded() }
    func applicationWillTerminate(_ notification: Notification) {
        monitor?.cancel()
        stream?.cancel()
        if alertsEnabled || authorization != nil { stopAlerts() }
        unload()
    }

    // One in-flight launch and one dashboard for both clients.
    private func address() async -> URL? {
        if let dashboard { return await dashboard.value }
        let job = Task.detached { dashboardURL() }
        dashboard = job
        let url = await job.value
        if url == nil { dashboard = nil }
        return url
    }

    private var shown: Bool {
        guard let window else { return false }
        return window.isVisible && !window.isMiniaturized && !NSApp.isHidden
    }

    private func message(_ text: String) {
        let label = NSTextField(wrappingLabelWithString: text)
        label.alignment = .center
        window?.contentView = label
    }

    private func openIfNeeded() {
        guard let window, shown, !opening, !(window.contentView is WKWebView) else { return }
        opening = true
        message("Opening The Office…")
        Task {
            let url = await address()
            opening = false
            guard shown else { return }
            guard let url, let number = url.port, (1...65535).contains(number) else {
                message("Could not start the dashboard. Choose Reload Office to try again.")
                return
            }
            port = number
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            // The dashboard may be shared with other tools. Keep its shutdown action out of this window.
            config.userContentController.addUserScript(WKUserScript(
                source: "document.getElementById('stop')?.remove()", injectionTime: .atDocumentEnd, forMainFrameOnly: true))
            let web = WKWebView(frame: .zero, configuration: config)
            web.navigationDelegate = self
            window.contentView = web
            web.load(URLRequest(url: url))
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url, let port, url.scheme == "http",
              url.host == "127.0.0.1", url.port == port, action.targetFrame != nil
        else { return .cancel }
        return .allow
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard webView === window?.contentView, (error as NSError).code != NSURLErrorCancelled else { return }
        message("Could not reach the dashboard. Choose Reload Office to reconnect.")
    }
}

extension Office: NSMenuDelegate, NSMenuItemValidation, UNUserNotificationCenterDelegate, URLSessionTaskDelegate {
    func menuWillOpen(_ menu: NSMenu) {
        character.wave()
        if UserDefaults.standard.bool(forKey: pendingPermission) { startAlerts(request: false) }
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        if item.action == #selector(toggleAlerts) {
            item.state = alertsEnabled ? .on : .off
            return authorization == nil
        }
        return true
    }

    @objc private func toggleAlerts() {
        if !alertsEnabled { startAlerts(request: true, explainDenial: true) }
        else {
            UserDefaults.standard.set(false, forKey: notifyPreference)
            UserDefaults.standard.removeObject(forKey: pendingPermission)
            stopAlerts()
        }
    }

    private func stopAlerts() {
        authorization?.cancel()
        authorization = nil
        alertsEnabled = false
        center.removeAllDeliveredNotifications()
    }

    private func startAlerts(request: Bool, explainDenial: Bool = false) {
        guard authorization == nil else { return }
        // macOS may still be presenting the first prompt when the app exits.
        // Recheck that decision on next launch without requesting permission again.
        if request { UserDefaults.standard.set(true, forKey: pendingPermission) }
        authorization = Task {
            // Restoring a preference must never trigger a permission prompt.
            if request { _ = try? await center.requestAuthorization(options: [.alert]) }
            let settings = await center.notificationSettings()
            guard !Task.isCancelled else { return }
            if settings.authorizationStatus == .notDetermined {
                authorization = nil
                return
            }
            UserDefaults.standard.removeObject(forKey: pendingPermission)
            guard settings.authorizationStatus == .authorized else {
                UserDefaults.standard.set(false, forKey: notifyPreference)
                stopAlerts()
                if explainDenial {
                    let alert = NSAlert()
                    alert.messageText = "The Office can’t send notifications"
                    alert.informativeText = "Allow notifications for The Office in System Settings → Notifications, then try again."
                    alert.runModal()
                }
                return
            }
            UserDefaults.standard.set(true, forKey: notifyPreference)
            center.removeAllDeliveredNotifications()
            alertsEnabled = true
            authorization = nil
        }
    }

    // No WebKit page or refresh timer is needed while hidden. Reconnect only after a
    // lost stream, letting the launcher reuse or replace the server with capped backoff.
    private func listenForAttention() async {
        var delay: UInt64 = 2
        while !Task.isCancelled {
            if let url = await address(), !Task.isCancelled {
                do {
                    let (bytes, response) = try await session.bytes(from: url.appendingPathComponent("attention"))
                    defer { bytes.task.cancel() }
                    try Task.checkCancellation()
                    guard (response as? HTTPURLResponse)?.statusCode == 200,
                          response.mimeType == "text/event-stream" else { throw URLError(.badServerResponse) }
                    stream = bytes.task
                    if let window, shown && !opening && (port != url.port || !(window.contentView is WKWebView)) {
                        unload()
                        openIfNeeded()
                    }
                    for try await line in bytes.lines {
                        try Task.checkCancellation()
                        guard let changes = try attention.receive(line, from: url) else { continue }
                        delay = 2
                        character.show(.live(attention.count))
                        if alertsEnabled { await notify(changes) }
                    }
                } catch { /* closed or interrupted */ }
            }
            guard !Task.isCancelled else { return }
            character.show(.offline)
            stream = nil
            dashboard = nil
            try? await Task.sleep(nanoseconds: delay * 1_000_000_000)
            delay = min(60, delay * 2)
        }
    }

    private func notify(_ changes: Attention.Changes) async {
        if !changes.resolved.isEmpty {
            center.removeDeliveredNotifications(withIdentifiers: changes.resolved)
        }
        guard !changes.arrivals.isEmpty else { return }
        let settings = await center.notificationSettings()
        guard !Task.isCancelled, alertsEnabled else { return }
        if settings.authorizationStatus != .authorized {
            UserDefaults.standard.set(false, forKey: notifyPreference)
            stopAlerts()
            return
        }
        for desk in changes.arrivals {
            guard !Task.isCancelled, alertsEnabled else { return }
            let content = UNMutableNotificationContent()
            content.title = "\(desk.name) needs your input"
            content.body = desk.openable ? "Click to open the conversation." : "Click to show The Office."
            try? await center.add(UNNotificationRequest(identifier: desk.key, content: content, trigger: nil))
        }
    }

    // Never follow a redirect with the dashboard credential or a conversation request.
    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask,
                               willPerformHTTPRedirection response: HTTPURLResponse,
                               newRequest request: URLRequest) async -> URLRequest? { nil }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            didReceive response: UNNotificationResponse) async {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
        await openConversation(response.notification.request.identifier)
    }

    private func openConversation(_ key: String) async {
        if let request = attention.conversation(key),
           let (_, response) = try? await session.data(for: request),
           (response as? HTTPURLResponse)?.statusCode == 204 { return }
        showConversations()
    }
}
