import AppKit

private struct SubscriptionDate: Decodable, Equatable {
    let event: String
    let date: String
    let synced_at: Double?
    let stale: Bool?
}

private struct MenuState: Decodable, Equatable {
    let enabled: Bool
    let mode: String
    let poll_seconds: Int
    let brightness: Int?
    let blank_on_stop: Bool
    let chatgpt_subscription: SubscriptionDate?
    let claude_subscription: SubscriptionDate?
}

private struct Service {
    let python: URL
    let resources: URL
    let dashboardRoot: String
    let dashboardPython: String

    func run(_ arguments: [String], input: Data? = nil) throws -> Data {
        let process = Process()
        process.executableURL = python
        process.arguments = [
            "-B", resources.appendingPathComponent("service.py").path,
            "--dashboard-root", dashboardRoot, "--dashboard-python", dashboardPython,
        ] + arguments
        process.currentDirectoryURL = resources
        let output = Pipe()
        process.standardOutput = output
        process.standardError = output
        let inputPipe = input.map { _ in Pipe() }
        process.standardInput = inputPipe
        try process.run()
        if let input, let inputPipe {
            try inputPipe.fileHandleForWriting.write(contentsOf: input)
            try inputPipe.fileHandleForWriting.close()
        }
        let data = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        if process.terminationStatus != 0 {
            let details = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            throw NSError(domain: "SmartScreen", code: Int(process.terminationStatus), userInfo: [
                NSLocalizedDescriptionKey: details.isEmpty ? "背景服務指令執行失敗。" : details
            ])
        }
        return data
    }
}

private final class MenuController: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private let menu = NSMenu()
    private let service: Service
    private var busy = false
    private var reading = false
    private var state: MenuState?

    init(service: Service) {
        self.service = service
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let icon = NSImage(systemSymbolName: "display", accessibilityDescription: "SmartScreen 小螢幕")
        icon?.isTemplate = true
        statusItem.button?.image = icon
        if icon == nil {
            statusItem.button?.title = "▣"
        }
        statusItem.autosaveName = "SmartScreen"
        statusItem.button?.setAccessibilityLabel("SmartScreen 小螢幕")
        statusItem.button?.toolTip = "SmartScreen 小螢幕"
        menu.autoenablesItems = false
        menu.delegate = self
        statusItem.menu = menu
        refreshState()
    }

    func menuWillOpen(_ menu: NSMenu) {
        refreshState()
        buildMenu()
    }

    private func refreshState() {
        guard !busy, !reading else { return }
        reading = true
        let service = service
        DispatchQueue.global(qos: .userInitiated).async {
            let updated = try? JSONDecoder().decode(MenuState.self, from: service.run(["menu-status"]))
            DispatchQueue.main.async {
                self.reading = false
                if self.state != updated || self.menu.items.isEmpty {
                    self.state = updated
                    self.buildMenu()
                    let hasIcon = self.statusItem.button?.image != nil || self.statusItem.button?.title == "▣"
                    let message = "SmartScreen menu (visible=\(self.statusItem.isVisible), icon=\(hasIcon), items=\(self.menu.items.count))\n"
                    FileHandle.standardError.write(Data(message.utf8))
                }
            }
        }
    }

    private func buildMenu() {
        menu.removeAllItems()
        if busy {
            menu.addItem(item("正在套用設定…"))
            return
        }

        if let state {
            buildControls(state)
        } else {
            menu.addItem(item(reading ? "正在讀取面板狀態…" : "無法讀取面板狀態"))
        }
        menu.addItem(.separator())
        menu.addItem(item("開啟診斷記錄", action: #selector(openLog)))
        menu.addItem(item("結束選單列工具", action: #selector(quit)))
    }

    private func buildControls(_ state: MenuState) {
        menu.addItem(item(state.enabled ? "SmartScreen · 面板已啟用" : "SmartScreen · 面板已停止"))
        let toggleTitle = state.enabled ? "停止面板（取消登入啟動）" : "啟動面板（登入自動啟動）"
        menu.addItem(command(toggleTitle, [state.enabled ? "uninstall" : "install"]))
        let refresh = command("立即同步 ChatGPT", ["refresh"])
        refresh.isEnabled = state.enabled && state.mode != "claude"
        menu.addItem(refresh)
        menu.addItem(item("匯入 Claude App 用量…", action: #selector(importClaude)))
        menu.addItem(subscriptionMenu(state))
        menu.addItem(.separator())

        menu.addItem(choices("顯示內容", key: "mode", selected: state.mode, options: [
            ("同頁顯示 ChatGPT 與 Claude", "combined"),
            ("只顯示 ChatGPT", "chatgpt"),
            ("只顯示 Claude", "claude"),
        ]))
        let polling = choices("ChatGPT 同步間隔", key: "poll_seconds", selected: String(state.poll_seconds),
                              options: seconds([15, 30, 60, 120]))
        polling.isEnabled = state.mode != "claude"
        menu.addItem(polling)

        let brightness = choices(state.brightness == nil ? "螢幕亮度（裝置預設）" : "螢幕亮度",
                                 key: "brightness", selected: state.brightness.map(String.init),
                                 options: [20, 40, 60, 80, 100].map { ("\($0)%", String($0)) })
        menu.addItem(brightness)

        let blank = command("停止面板時熄屏", ["set", "blank_on_stop", String(!state.blank_on_stop)])
        blank.state = state.blank_on_stop ? .on : .off
        menu.addItem(blank)
    }

    private func subscriptionMenu(_ state: MenuState) -> NSMenuItem {
        let parent = item("訂閱日期")
        parent.isEnabled = true
        let submenu = NSMenu(title: parent.title)
        submenu.autoenablesItems = false
        for (name, provider, date) in [
            ("ChatGPT", "chatgpt", state.chatgpt_subscription),
            ("Claude", "claude", state.claude_subscription),
        ] {
            let suffix = date.map { $0.event == "ends" ? "到期 \($0.date)" : "續訂 \($0.date)" }
            let automatic = date?.synced_at != nil
            let button = item(suffix.map { "\(name) · \($0)\(automatic ? "（自動）" : "…")" } ?? "\(name)…",
                              action: automatic ? nil : #selector(editSubscription(_:)))
            button.isEnabled = !automatic
            button.representedObject = provider
            submenu.addItem(button)
        }
        parent.submenu = submenu
        return parent
    }

    @objc private func editSubscription(_ sender: NSMenuItem) {
        guard let provider = sender.representedObject as? String else { return }
        let isChatGPT = provider == "chatgpt"
        let current = isChatGPT ? state?.chatgpt_subscription : state?.claude_subscription
        let alert = NSAlert()
        alert.messageText = isChatGPT ? "ChatGPT 訂閱日期" : "Claude 訂閱日期"
        alert.informativeText = "請依帳單頁選擇自動續訂或到期，並輸入 YYYY-MM-DD。"
        alert.addButton(withTitle: "儲存")
        alert.addButton(withTitle: "取消")
        alert.addButton(withTitle: "清除日期")

        let stack = NSStackView(frame: NSRect(x: 0, y: 0, width: 340, height: 104))
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 6
        let event = NSPopUpButton()
        event.addItems(withTitles: ["自動續訂", "到期"])
        event.selectItem(at: current?.event == "ends" ? 1 : 0)
        event.setAccessibilityLabel("日期類型")
        stack.addArrangedSubview(NSTextField(labelWithString: "日期類型"))
        stack.addArrangedSubview(event)
        let day = importField("日期", "YYYY-MM-DD", into: stack)
        day.stringValue = current?.date ?? ""
        alert.accessoryView = stack
        alert.window.initialFirstResponder = day
        NSApp.activate(ignoringOtherApps: true)

        switch alert.runModal() {
        case .alertFirstButtonReturn:
            let value = day.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            let kind = event.indexOfSelectedItem == 1 ? "ends" : "renews"
            perform(["subscription", "--provider", provider, "--event", kind, "--date", value])
        case .alertThirdButtonReturn:
            perform(["subscription", "--provider", provider, "--event", "clear"])
        default:
            break
        }
    }

    private func item(_ title: String, action: Selector? = nil) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: "")
        item.target = self
        item.isEnabled = action != nil
        return item
    }

    private func command(_ title: String, _ arguments: [String]) -> NSMenuItem {
        let item = item(title, action: #selector(runCommand(_:)))
        item.representedObject = arguments
        return item
    }

    private func seconds(_ values: [Int]) -> [(String, String)] {
        values.map { ("\($0) 秒", String($0)) }
    }

    private func choices(_ title: String, key: String, selected: String?, options: [(String, String)]) -> NSMenuItem {
        let parent = item(title)
        parent.isEnabled = true
        let submenu = NSMenu(title: title)
        submenu.autoenablesItems = false
        for (label, value) in options {
            let option = command(label, ["set", key, value])
            option.state = value == selected ? .on : .off
            submenu.addItem(option)
        }
        parent.submenu = submenu
        return parent
    }

    @objc private func runCommand(_ sender: NSMenuItem) {
        guard !busy, let arguments = sender.representedObject as? [String] else { return }
        perform(arguments)
    }

    private func perform(_ arguments: [String], input: Data? = nil) {
        busy = true
        let service = service
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Result { try service.run(arguments, input: input) }
            DispatchQueue.main.async {
                self.busy = false
                self.refreshState()
                if case .failure(let error) = result {
                    self.showError(error.localizedDescription)
                }
            }
        }
    }


    @objc private func importClaude() {
        let alert = NSAlert()
        alert.messageText = "匯入 Claude App 用量"
        alert.informativeText = "從 Claude App 的「設定 → 使用量」填入已使用百分比。重設時間可留白，填寫時請用 Mac 的本地時間。"
        alert.addButton(withTitle: "匯入")
        alert.addButton(withTitle: "取消")

        let stack = NSStackView(frame: NSRect(x: 0, y: 0, width: 340, height: 170))
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 5

        let fields: [NSTextField] = [
            importField("目前工作階段已用（%）", "0–100", into: stack),
            importField("目前工作階段重設時間", "YYYY-MM-DD HH:mm（選填）", into: stack),
            importField("本週已用（%）", "0–100", into: stack),
            importField("本週重設時間", "YYYY-MM-DD HH:mm（選填）", into: stack),
        ]
        alert.accessoryView = stack
        alert.window.initialFirstResponder = fields[0]
        NSApp.activate(ignoringOtherApps: true)

        while alert.runModal() == .alertFirstButtonReturn {
            do {
                let payload = try makeClaudePayload(fields)
                perform(["import-claude"], input: payload)
                return
            } catch {
                showError(error.localizedDescription)
            }
        }
    }

    private func importField(_ name: String, _ placeholder: String, into stack: NSStackView) -> NSTextField {
        let label = NSTextField(labelWithString: name)
        let field = NSTextField(string: "")
        field.placeholderString = placeholder
        field.setAccessibilityLabel(name)
        field.widthAnchor.constraint(equalToConstant: 340).isActive = true
        stack.addArrangedSubview(label)
        stack.addArrangedSubview(field)
        return field
    }

    private func makeClaudePayload(_ fields: [NSTextField]) throws -> Data {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd HH:mm"
        formatter.isLenient = false
        var limits: [String: [String: Any]] = [:]
        for (name, index) in [("five_hour", 0), ("seven_day", 2)] {
            let used = fields[index].stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            let reset = fields[index + 1].stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            if used.isEmpty && reset.isEmpty { continue }
            guard let percent = Double(used), (0...100).contains(percent) else {
                throw importError("請填入介於 0 到 100 的已使用百分比。")
            }
            var window: [String: Any] = ["used_percentage": percent]
            if !reset.isEmpty {
                guard let date = formatter.date(from: reset), formatter.string(from: date) == reset else {
                    throw importError("重設時間請使用 YYYY-MM-DD HH:mm，或留白。")
                }
                window["resets_at"] = Int(date.timeIntervalSince1970)
            }
            limits[name] = window
        }
        guard !limits.isEmpty else {
            throw importError("請至少填入一項已使用百分比。")
        }
        return try JSONSerialization.data(withJSONObject: ["rate_limits": limits])
    }

    private func importError(_ message: String) -> NSError {
        NSError(domain: "SmartScreen", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }

    @objc private func openLog() {
        let log = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Logs/35inchSmartScreen/dashboard.log")
        if !NSWorkspace.shared.open(log) {
            showError("目前找不到面板記錄。")
        }
    }

    @objc private func quit() {
        NSApp.terminate(nil)
    }

    private func showError(_ details: String) {
        let alert = NSAlert()
        alert.messageText = "SmartScreen"
        alert.informativeText = details
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
    }
}

guard
    let python = Bundle.main.object(forInfoDictionaryKey: "SmartScreenPython") as? String,
    let root = Bundle.main.object(forInfoDictionaryKey: "SmartScreenRoot") as? String,
    let dashboardPython = Bundle.main.object(forInfoDictionaryKey: "SmartScreenDashboardPython") as? String,
    let resources = Bundle.main.resourceURL
else {
    fputs("Install SmartScreen with install_menu.py.\n", stderr)
    exit(1)
}
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
private let controller = MenuController(service: Service(
    python: URL(fileURLWithPath: python), resources: resources,
    dashboardRoot: root, dashboardPython: dashboardPython
))
app.delegate = controller
app.run()
