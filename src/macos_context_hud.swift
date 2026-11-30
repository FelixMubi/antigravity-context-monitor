import Cocoa
import CoreGraphics
import Darwin

struct LayoutPayload: Decodable {
    let theme: String?
    let surfaceColor: String?
    let sidebarWidthPx: Double?
    let auxPaneOpen: Bool?
    let auxPaneWidthPct: Double?
    let overviewOpen: Bool?
}

struct MetricsPayload: Decodable {
    let ok: Bool?
    let hudVisible: Bool?
    let hudLocked: Bool?
    let alwaysOnTop: Bool?
    let positionPreset: String?
    let offsetX: Double?
    let offsetY: Double?
    let opacity: Double?
    let compactMode: Bool?
    let layout: LayoutPayload?
    let activeConversation: ActiveConvMetrics?
}

struct ActiveConvMetrics: Decodable {
    let id: String
    let title: String
    let model: String
    let modelLabel: String
    let runState: String
    let contextTokens: Int
    let contextLimit: Int
    let contextPercent: Double
    let cacheReadTokens: Int
    let uncachedInputTokens: Int
    let outputTokens: Int
    let cacheHitRate: Double
    let cumulativeCacheHitRate: Double
    let totalTurns: Int
    let updatedAt: Double?
}

/// Custom vector-drawn pill container that avoids NSVisualEffectView's rectangular backing box artifact
/// and adapts cleanly to both Light and Dark Antigravity themes.
final class CapsulePillView: NSView {
    var isLocked: Bool = false {
        didSet { needsDisplay = true }
    }
    var isLightTheme: Bool = true {
        didSet { needsDisplay = true }
    }
    var onDragDelta: ((CGFloat, CGFloat) -> Void)?
    var onDragEnd: (() -> Void)?
    var onDoubleClickReset: (() -> Void)?

    private var initialMouseLocation: NSPoint = .zero
    private var didDrag = false

    override var isOpaque: Bool { false }
    override var mouseDownCanMoveWindow: Bool { false }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.clear.setFill()
        dirtyRect.fill()

        let insetRect = bounds.insetBy(dx: 1.0, dy: 1.0)
        let radius = insetRect.height / 2.0
        let path = NSBezierPath(roundedRect: insetRect, xRadius: radius, yRadius: radius)

        if isLightTheme {
            // Soft clean light capsule matching Antigravity light composer surface
            NSColor(calibratedRed: 0.965, green: 0.973, blue: 0.985, alpha: 0.96).setFill()
            path.fill()

            let borderColor = isLocked
                ? NSColor(calibratedRed: 0.80, green: 0.84, blue: 0.90, alpha: 0.9)
                : NSColor(calibratedRed: 0.72, green: 0.78, blue: 0.86, alpha: 0.95)
            borderColor.setStroke()
            path.lineWidth = 1.0
            path.stroke()
        } else {
            // Deep slate translucent background for Dark mode
            NSColor(calibratedRed: 0.11, green: 0.14, blue: 0.20, alpha: 0.94).setFill()
            path.fill()

            let borderColor = isLocked
                ? NSColor(calibratedRed: 0.35, green: 0.45, blue: 0.60, alpha: 0.38)
                : NSColor(calibratedRed: 0.52, green: 0.64, blue: 0.82, alpha: 0.45)
            borderColor.setStroke()
            path.lineWidth = 1.0
            path.stroke()
        }
    }

    override func mouseDown(with event: NSEvent) {
        initialMouseLocation = NSEvent.mouseLocation
        didDrag = false
    }

    override func mouseDragged(with event: NSEvent) {
        guard !isLocked else { return }
        let current = NSEvent.mouseLocation
        let dx = current.x - initialMouseLocation.x
        let dy = current.y - initialMouseLocation.y
        if abs(dx) > 2 || abs(dy) > 2 {
            didDrag = true
            initialMouseLocation = current
            onDragDelta?(dx, dy)
        }
    }

    override func mouseUp(with event: NSEvent) {
        if didDrag {
            onDragEnd?()
        } else if event.clickCount == 2 && !isLocked {
            onDoubleClickReset?()
        }
    }
}

final class ProgressBarView: NSView {
    var fraction: Double = 0 {
        didSet { needsDisplay = true }
    }
    var barColor: NSColor = NSColor.systemBlue {
        didSet { needsDisplay = true }
    }
    var isLightTheme: Bool = true {
        didSet { needsDisplay = true }
    }

    override var isOpaque: Bool { false }

    override func draw(_ dirtyRect: NSRect) {
        let bgPath = NSBezierPath(roundedRect: bounds, xRadius: bounds.height / 2, yRadius: bounds.height / 2)
        if isLightTheme {
            NSColor(calibratedRed: 0.82, green: 0.86, blue: 0.92, alpha: 0.75).setFill()
        } else {
            NSColor.white.withAlphaComponent(0.15).setFill()
        }
        bgPath.fill()

        let clamped = max(0.0, min(1.0, fraction))
        if clamped > 0 {
            let fillWidth = max(bounds.height, bounds.width * CGFloat(clamped))
            let fillRect = NSRect(x: 0, y: 0, width: min(bounds.width, fillWidth), height: bounds.height)
            let fillPath = NSBezierPath(roundedRect: fillRect, xRadius: bounds.height / 2, yRadius: bounds.height / 2)
            barColor.setFill()
            fillPath.fill()
        }
    }
}

final class HUDController: NSObject {
    let apiUrl: URL
    let parentPid: Int32

    private var panel: NSPanel!
    private var containerView: CapsulePillView!
    private var statusDot: NSView!
    private var contextTitleLabel: NSTextField!
    private var contextValueLabel: NSTextField!
    private var contextProgress: ProgressBarView!
    private var sep1Label: NSTextField!
    private var cacheTitleLabel: NSTextField!
    private var cacheValueLabel: NSTextField!
    private var cacheProgress: ProgressBarView!
    private var sep2Label: NSTextField!
    private var extraInfoLabel: NSTextField!
    private var lockButton: NSButton!

    private var pollTimer: Timer?
    private var windowTrackTimer: Timer?
    private var isFetching = false

    private var userOffsetX: CGFloat = 0
    private var userOffsetY: CGFloat = 0
    private var isDragging = false
    private var lastSyncedOffsetX: Double = 0
    private var lastSyncedOffsetY: Double = 0
    private var currentPreset: String = "bottom-input"
    private var hudEnabled: Bool = true
    private var hudLocked: Bool = false
    private var alwaysOnTop: Bool = false
    private var compactMode: Bool = false

    // Live Antigravity layout state
    private var isLightTheme: Bool = true
    private var sidebarWidthPx: CGFloat = 256
    private var auxPaneOpen: Bool = false
    private var auxPaneWidthPct: CGFloat = 43.0

    init(apiUrl: URL, parentPid: Int32) {
        self.apiUrl = apiUrl
        self.parentPid = parentPid
        super.init()
    }

    func start() {
        setupPanel()
        applyThemeColors()
        updateWindowPosition()

        pollTimer = Timer.scheduledTimer(withTimeInterval: 0.65, repeats: true) { [weak self] _ in
            self?.checkParentAlive()
            self?.fetchMetrics()
        }
        windowTrackTimer = Timer.scheduledTimer(withTimeInterval: 0.12, repeats: true) { [weak self] _ in
            self?.updateWindowPosition()
        }
        fetchMetrics()
    }

    private func checkParentAlive() {
        if parentPid > 0 {
            if kill(parentPid, 0) != 0 && errno == ESRCH {
                exit(0)
            }
        }
    }

    private func makeLabel(text: String, size: CGFloat, weight: NSFont.Weight = .regular, color: NSColor = .labelColor, monospaced: Bool = false) -> NSTextField {
        let lbl = NSTextField(labelWithString: text)
        if monospaced {
            lbl.font = NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight)
        } else {
            lbl.font = NSFont.systemFont(ofSize: size, weight: weight)
        }
        lbl.textColor = color
        lbl.lineBreakMode = .byTruncatingTail
        lbl.translatesAutoresizingMaskIntoConstraints = false
        return lbl
    }

    private func setupPanel() {
        let initialRect = NSRect(x: 300, y: 80, width: 620, height: 26)
        panel = NSPanel(
            contentRect: initialRect,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.level = .floating
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]

        containerView = CapsulePillView(frame: initialRect)

        containerView.onDragDelta = { [weak self] dx, dy in
            guard let self = self, !self.hudLocked else { return }
            self.isDragging = true
            self.userOffsetX += dx
            self.userOffsetY += dy
            self.updateWindowPosition()
        }
        containerView.onDragEnd = { [weak self] in
            guard let self = self else { return }
            self.isDragging = false
            self.saveStateToServer()
        }
        containerView.onDoubleClickReset = { [weak self] in
            guard let self = self, !self.hudLocked else { return }
            self.userOffsetX = 0
            self.userOffsetY = 0
            self.updateWindowPosition()
            self.saveStateToServer()
        }

        statusDot = NSView()
        statusDot.wantsLayer = true
        statusDot.layer?.cornerRadius = 3.5
        statusDot.layer?.backgroundColor = NSColor.systemGreen.cgColor
        statusDot.translatesAutoresizingMaskIntoConstraints = false

        contextTitleLabel = makeLabel(text: "上下文", size: 11, weight: .medium)
        contextProgress = ProgressBarView()
        contextProgress.translatesAutoresizingMaskIntoConstraints = false
        contextValueLabel = makeLabel(text: "-- / -- (0.0%)", size: 11, weight: .semibold, monospaced: true)

        sep1Label = makeLabel(text: "│", size: 10.5, weight: .regular)

        cacheTitleLabel = makeLabel(text: "缓存命中", size: 11, weight: .medium)
        cacheProgress = ProgressBarView()
        cacheProgress.translatesAutoresizingMaskIntoConstraints = false
        cacheValueLabel = makeLabel(text: "0.0% (0k)", size: 11, weight: .semibold, monospaced: true)

        sep2Label = makeLabel(text: "│", size: 10.5, weight: .regular)

        extraInfoLabel = makeLabel(text: "等待会话数据…", size: 11, weight: .regular, monospaced: true)
        extraInfoLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        lockButton = NSButton(title: "🔓", target: self, action: #selector(handleLockButtonClicked))
        lockButton.isBordered = false
        lockButton.font = NSFont.systemFont(ofSize: 10.5)
        lockButton.toolTip = "点击锁定/解锁悬浮条拖拽位置"
        lockButton.translatesAutoresizingMaskIntoConstraints = false

        let stack = NSStackView(views: [
            statusDot,
            contextTitleLabel,
            contextProgress,
            contextValueLabel,
            sep1Label,
            cacheTitleLabel,
            cacheProgress,
            cacheValueLabel,
            sep2Label,
            extraInfoLabel,
            lockButton
        ])
        stack.orientation = .horizontal
        stack.alignment = .centerY
        stack.spacing = 6
        stack.edgeInsets = NSEdgeInsets(top: 0, left: 12, bottom: 0, right: 10)
        stack.translatesAutoresizingMaskIntoConstraints = false

        containerView.addSubview(stack)

        NSLayoutConstraint.activate([
            statusDot.widthAnchor.constraint(equalToConstant: 7),
            statusDot.heightAnchor.constraint(equalToConstant: 7),
            contextProgress.widthAnchor.constraint(equalToConstant: 42),
            contextProgress.heightAnchor.constraint(equalToConstant: 5),
            cacheProgress.widthAnchor.constraint(equalToConstant: 38),
            cacheProgress.heightAnchor.constraint(equalToConstant: 5),
            lockButton.widthAnchor.constraint(equalToConstant: 18),
            lockButton.heightAnchor.constraint(equalToConstant: 18),
            stack.leadingAnchor.constraint(equalTo: containerView.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: containerView.trailingAnchor),
            stack.topAnchor.constraint(equalTo: containerView.topAnchor),
            stack.bottomAnchor.constraint(equalTo: containerView.bottomAnchor)
        ])

        panel.contentView = containerView
        updateLockButtonAppearance()
        panel.orderFrontRegardless()
    }

    private func applyThemeColors() {
        containerView.isLightTheme = isLightTheme
        contextProgress.isLightTheme = isLightTheme
        cacheProgress.isLightTheme = isLightTheme

        if isLightTheme {
            let labelMuted = NSColor(calibratedRed: 0.36, green: 0.43, blue: 0.52, alpha: 1.0)
            let sepColor = NSColor(calibratedRed: 0.78, green: 0.82, blue: 0.88, alpha: 1.0)
            contextTitleLabel.textColor = labelMuted
            cacheTitleLabel.textColor = labelMuted
            extraInfoLabel.textColor = labelMuted
            sep1Label.textColor = sepColor
            sep2Label.textColor = sepColor
        } else {
            let labelMuted = NSColor.white.withAlphaComponent(0.68)
            let sepColor = NSColor.white.withAlphaComponent(0.22)
            contextTitleLabel.textColor = labelMuted
            cacheTitleLabel.textColor = labelMuted
            extraInfoLabel.textColor = NSColor.white.withAlphaComponent(0.72)
            sep1Label.textColor = sepColor
            sep2Label.textColor = sepColor
        }
        updateLockButtonAppearance()
        containerView.needsDisplay = true
    }

    @objc private func handleLockButtonClicked() {
        hudLocked.toggle()
        containerView.isLocked = hudLocked
        updateLockButtonAppearance()
        saveStateToServer()
    }

    private func updateLockButtonAppearance() {
        if hudLocked {
            if let img = NSImage(systemSymbolName: "lock.fill", accessibilityDescription: "已锁定位置") {
                let cfg = NSImage.SymbolConfiguration(pointSize: 10, weight: .semibold)
                lockButton.image = img.withSymbolConfiguration(cfg)
                lockButton.title = ""
                lockButton.contentTintColor = isLightTheme
                    ? NSColor(calibratedRed: 0.85, green: 0.52, blue: 0.05, alpha: 1.0)
                    : NSColor(calibratedRed: 0.98, green: 0.75, blue: 0.25, alpha: 0.95)
            } else {
                lockButton.title = "🔒"
            }
            lockButton.toolTip = "位置已锁定（点击解锁拖拽）"
        } else {
            if let img = NSImage(systemSymbolName: "lock.open", accessibilityDescription: "可拖拽位置") {
                let cfg = NSImage.SymbolConfiguration(pointSize: 10, weight: .regular)
                lockButton.image = img.withSymbolConfiguration(cfg)
                lockButton.title = ""
                lockButton.contentTintColor = isLightTheme
                    ? NSColor(calibratedRed: 0.45, green: 0.52, blue: 0.62, alpha: 0.85)
                    : NSColor.white.withAlphaComponent(0.55)
            } else {
                lockButton.title = "🔓"
            }
            lockButton.toolTip = "位置可拖拽（点击固定锁定，双击胶囊复位）"
        }
    }

    private func findAntigravityWindow() -> (bounds: CGRect, isFrontmost: Bool)? {
        let frontApp = NSWorkspace.shared.frontmostApplication
        let isAgyFront = (frontApp?.localizedName?.lowercased().contains("antigravity") == true) ||
                         (frontApp?.bundleIdentifier?.lowercased().contains("antigravity") == true) ||
                         (frontApp?.processIdentifier == getpid())

        let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else {
            return nil
        }

        var bestBounds: CGRect? = nil
        var bestArea: CGFloat = 0

        for w in list {
            let owner = w[kCGWindowOwnerName as String] as? String ?? ""
            guard owner.lowercased().contains("antigravity") else { continue }
            let layer = w[kCGWindowLayer as String] as? Int ?? 0
            guard layer == 0 else { continue }
            let alpha = w[kCGWindowAlpha as String] as? Double ?? 1.0
            guard alpha > 0.1 else { continue }
            guard let b = w[kCGWindowBounds as String] as? [String: Any],
                  let x = b["X"] as? CGFloat,
                  let y = b["Y"] as? CGFloat,
                  let width = b["Width"] as? CGFloat,
                  let height = b["Height"] as? CGFloat else { continue }

            if width >= 400 && height >= 300 {
                let area = width * height
                if area > bestArea {
                    bestArea = area
                    bestBounds = CGRect(x: x, y: y, width: width, height: height)
                }
            }
        }

        if let bounds = bestBounds {
            return (bounds, isAgyFront)
        }
        return nil
    }

    private func updateWindowPosition() {
        guard hudEnabled else {
            if panel.isVisible { panel.orderOut(nil) }
            return
        }

        guard let winInfo = findAntigravityWindow() else {
            if panel.isVisible { panel.orderOut(nil) }
            return
        }

        if !alwaysOnTop && !winInfo.isFrontmost {
            if panel.isVisible { panel.orderOut(nil) }
            return
        }

        if !panel.isVisible {
            panel.orderFrontRegardless()
        }

        let primaryHeight = NSScreen.screens.first?.frame.height ?? 1117.0
        let cgBounds = winInfo.bounds
        let cocoaWinBottomY = primaryHeight - (cgBounds.origin.y + cgBounds.size.height)
        let cocoaWinLeftX = cgBounds.origin.x
        let winWidth = cgBounds.size.width

        // Replicate Antigravity's exact responsive layout math (LFd in main.js):
        // When Aux Pane is open and viewportWidth < 1280, Antigravity auto-collapses the left sidebar ($yc()).
        let isSidebarAutoHidden = auxPaneOpen && winWidth < 1280.0
        let effectiveSidebarWidth: CGFloat = isSidebarAutoHidden ? 0.0 : min(sidebarWidthPx, max(0.0, winWidth - 600.0))
        let remainingAfterSidebar = max(320.0, winWidth - effectiveSidebarWidth)
        let effectiveAuxPaneWidth: CGFloat = auxPaneOpen ? (remainingAfterSidebar * (auxPaneWidthPct / 100.0)) : 0.0

        // The actual conversation column (Chat Canvas + Input Box) spans from chatColumnLeftX with width chatColumnWidth
        let chatColumnLeftX = cocoaWinLeftX + effectiveSidebarWidth
        let chatColumnWidth = max(300.0, remainingAfterSidebar - effectiveAuxPaneWidth)

        // Automatically switch to compact mode if the chat column is narrow (e.g., wide side panel open)
        let autoCompact = compactMode || (chatColumnWidth < 680.0)
        if extraInfoLabel.isHidden != autoCompact {
            extraInfoLabel.isHidden = autoCompact
            sep2Label.isHidden = autoCompact
        }

        let fittingSize = containerView.fittingSize
        let maxAllowedWidth = max(320.0, chatColumnWidth - 32.0)
        let pillWidth = min(max(fittingSize.width, 320.0), maxAllowedWidth)
        let pillHeight: CGFloat = 26

        var baseX: CGFloat
        var baseY: CGFloat

        switch currentPreset {
        case "bottom-left":
            baseX = chatColumnLeftX + 20.0
            baseY = cocoaWinBottomY + 5
        case "bottom-right":
            baseX = chatColumnLeftX + chatColumnWidth - pillWidth - 20.0
            baseY = cocoaWinBottomY + 5
        case "top-center":
            baseX = chatColumnLeftX + (chatColumnWidth - pillWidth) / 2.0
            baseY = cocoaWinBottomY + cgBounds.size.height - pillHeight - 44
        default: // "bottom-input" — centered directly under the active chat column's input box
            baseX = chatColumnLeftX + (chatColumnWidth - pillWidth) / 2.0
            baseY = cocoaWinBottomY + 5
        }

        let targetX = round(baseX + userOffsetX)
        let targetY = round(baseY + userOffsetY)

        let newFrame = NSRect(x: targetX, y: targetY, width: round(pillWidth), height: pillHeight)
        if panel.frame != newFrame {
            panel.setFrame(newFrame, display: true)
            containerView.needsDisplay = true
        }
    }

    private func formatTokenCount(_ count: Int) -> String {
        if count >= 1_000_000 {
            let val = Double(count) / 1_000_000.0
            return val.truncatingRemainder(dividingBy: 1.0) == 0
                ? String(format: "%.0fM", val)
                : String(format: "%.2fM", val)
        } else if count >= 1_000 {
            let val = Double(count) / 1_000.0
            return val >= 100
                ? String(format: "%.0fk", val)
                : String(format: "%.1fk", val)
        }
        return "\(count)"
    }

    private func fetchMetrics() {
        guard !isFetching else { return }
        isFetching = true

        var req = URLRequest(url: apiUrl)
        req.httpMethod = "GET"
        req.timeoutInterval = 1.5

        URLSession.shared.dataTask(with: req) { [weak self] data, _, error in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.isFetching = false
                guard error == nil, let data = data,
                      let payload = try? JSONDecoder().decode(MetricsPayload.self, from: data) else {
                    return
                }
                self.applyPayload(payload)
            }
        }.resume()
    }

    private func applyPayload(_ payload: MetricsPayload) {
        if let visible = payload.hudVisible {
            hudEnabled = visible
        }
        if let locked = payload.hudLocked, locked != hudLocked {
            hudLocked = locked
            containerView.isLocked = locked
            updateLockButtonAppearance()
        }
        if let top = payload.alwaysOnTop {
            alwaysOnTop = top
        }
        if let preset = payload.positionPreset, !preset.isEmpty {
            currentPreset = preset
        }
        if let compact = payload.compactMode {
            compactMode = compact
        }
        if let opacity = payload.opacity {
            panel.alphaValue = CGFloat(max(0.35, min(1.0, opacity)))
        }
        if let layout = payload.layout {
            let nextLight = (layout.theme != "dark")
            if nextLight != isLightTheme {
                isLightTheme = nextLight
                applyThemeColors()
            }
            if let sw = layout.sidebarWidthPx {
                sidebarWidthPx = CGFloat(sw)
            }
            if let ao = layout.auxPaneOpen {
                auxPaneOpen = ao
            }
            if let aw = layout.auxPaneWidthPct {
                auxPaneWidthPct = CGFloat(aw)
            }
        }
        if !isDragging {
            if let ox = payload.offsetX, let oy = payload.offsetY {
                if abs(ox - lastSyncedOffsetX) > 0.5 || abs(oy - lastSyncedOffsetY) > 0.5 {
                    userOffsetX = CGFloat(ox)
                    userOffsetY = CGFloat(oy)
                    lastSyncedOffsetX = ox
                    lastSyncedOffsetY = oy
                }
            }
        }

        guard let conv = payload.activeConversation else {
            contextValueLabel.stringValue = "暂无活跃对话"
            cacheValueLabel.stringValue = "--"
            extraInfoLabel.stringValue = ""
            updateWindowPosition()
            return
        }

        if conv.runState == "RUN_STATE_RUNNING" {
            statusDot.layer?.backgroundColor = NSColor.systemBlue.cgColor
        } else {
            statusDot.layer?.backgroundColor = NSColor(calibratedRed: 0.10, green: 0.72, blue: 0.48, alpha: 1.0).cgColor
        }

        let ctxPct = max(0.0, conv.contextPercent)
        let ctxUsedStr = formatTokenCount(conv.contextTokens)
        let ctxLimStr = formatTokenCount(conv.contextLimit)
        contextValueLabel.stringValue = String(format: "%@ / %@ (%.1f%%)", ctxUsedStr, ctxLimStr, ctxPct)
        contextProgress.fraction = ctxPct / 100.0

        if ctxPct >= 80.0 {
            let redCol = isLightTheme
                ? NSColor(calibratedRed: 0.86, green: 0.15, blue: 0.15, alpha: 1.0)
                : NSColor(calibratedRed: 1.0, green: 0.45, blue: 0.45, alpha: 1.0)
            contextProgress.barColor = redCol
            contextValueLabel.textColor = redCol
        } else if ctxPct >= 50.0 {
            let orangeCol = isLightTheme
                ? NSColor(calibratedRed: 0.85, green: 0.46, blue: 0.02, alpha: 1.0)
                : NSColor(calibratedRed: 1.0, green: 0.82, blue: 0.38, alpha: 1.0)
            contextProgress.barColor = orangeCol
            contextValueLabel.textColor = orangeCol
        } else {
            let blueBar = isLightTheme
                ? NSColor(calibratedRed: 0.15, green: 0.48, blue: 0.92, alpha: 1.0)
                : NSColor(calibratedRed: 0.38, green: 0.68, blue: 1.0, alpha: 1.0)
            contextProgress.barColor = blueBar
            contextValueLabel.textColor = isLightTheme
                ? NSColor(calibratedRed: 0.12, green: 0.16, blue: 0.23, alpha: 1.0)
                : .white
        }

        let hitPct = max(0.0, min(100.0, conv.cacheHitRate))
        let cacheReadStr = formatTokenCount(conv.cacheReadTokens)
        cacheValueLabel.stringValue = String(format: "%.1f%% (%@)", hitPct, cacheReadStr)
        cacheProgress.fraction = hitPct / 100.0

        if hitPct >= 70.0 {
            let emerald = isLightTheme
                ? NSColor(calibratedRed: 0.04, green: 0.58, blue: 0.40, alpha: 1.0)
                : NSColor(calibratedRed: 0.32, green: 0.92, blue: 0.66, alpha: 1.0)
            cacheProgress.barColor = emerald
            cacheValueLabel.textColor = emerald
        } else if hitPct >= 35.0 {
            let sky = isLightTheme
                ? NSColor(calibratedRed: 0.02, green: 0.52, blue: 0.78, alpha: 1.0)
                : NSColor(calibratedRed: 0.45, green: 0.82, blue: 1.0, alpha: 1.0)
            cacheProgress.barColor = sky
            cacheValueLabel.textColor = sky
        } else {
            let muted = isLightTheme
                ? NSColor(calibratedRed: 0.38, green: 0.45, blue: 0.55, alpha: 1.0)
                : NSColor.white.withAlphaComponent(0.78)
            cacheProgress.barColor = muted
            cacheValueLabel.textColor = muted
        }

        let newInStr = formatTokenCount(conv.uncachedInputTokens)
        let outStr = formatTokenCount(conv.outputTokens)
        let cumPctStr = String(format: "%.0f%%", conv.cumulativeCacheHitRate)
        extraInfoLabel.stringValue = "新增 \(newInStr) · 输出 \(outStr) · 累计 \(cumPctStr) · \(conv.modelLabel)"

        updateWindowPosition()
    }

    private func saveStateToServer() {
        lastSyncedOffsetX = Double(userOffsetX)
        lastSyncedOffsetY = Double(userOffsetY)
        guard var comps = URLComponents(url: apiUrl, resolvingAgainstBaseURL: false) else { return }
        comps.path = "/api/hud-offset"
        guard let postUrl = comps.url else { return }

        var req = URLRequest(url: postUrl)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: Any] = [
            "offsetX": Double(userOffsetX),
            "offsetY": Double(userOffsetY),
            "hudLocked": hudLocked
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body, options: [])
        URLSession.shared.dataTask(with: req).resume()
    }
}

let args = CommandLine.arguments
var apiUrlString = "http://127.0.0.1:19845/api/hud-metrics"
var parentPid: Int32 = 0

var idx = 1
while idx < args.count {
    switch args[idx] {
    case "--api-url":
        if idx + 1 < args.count { apiUrlString = args[idx + 1] }
        idx += 2
    case "--parent-pid":
        if idx + 1 < args.count, let p = Int32(args[idx + 1]) { parentPid = p }
        idx += 2
    default:
        idx += 1
    }
}

guard let apiUrl = URL(string: apiUrlString) else {
    exit(1)
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let controller = HUDController(apiUrl: apiUrl, parentPid: parentPid)
controller.start()
app.run()
