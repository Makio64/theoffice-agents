import AppKit

// Unknown states must not be mistaken for an all-clear.
enum Headcount: Equatable {
    case connecting, offline, live(Int)

    var title: String {
        switch self {
        case .connecting: "…"
        case .offline: "—"
        case .live(let n): String(n)
        }
    }

    var label: String {
        switch self {
        case .connecting: "The Office, connecting"
        case .offline: "The Office, reconnecting. Waiting count unavailable."
        case .live(0): "The Office, no agents need your input"
        case .live(1): "The Office, 1 agent needs your input"
        case .live(let n): "The Office, \(n) agents need your input"
        }
    }

    var pose: Pose {
        switch self {
        case .live(0): .rest
        case .live: .raised
        case .connecting, .offline: .blink
        }
    }

    func motion(from previous: Headcount?, menuOpened: Bool, reducedMotion: Bool, lowPower: Bool) -> [Pose] {
        guard case .live = self, !reducedMotion, !lowPower else { return [] }
        if !menuOpened {
            guard previous != self else { return [] }
            if case .live(0) = self { return previous?.pose == .raised ? [.reach, .blink] : [] }
        }
        return [.reach, .raised, .wave, .raised, .wave, .raised, .reach]
    }
}

// The 20 × 16 pixel robot holds its hand up for the entire wait. The antenna,
// feet and head stay on the same grid while its elbow and wrist move.
enum Pose: CaseIterable {
    case rest, blink, reach, raised, wave

    private var pixels: [CGRect] {
        var result = [CGRect]()
        func block(_ x: Int, _ y: Int, _ width: Int, _ height: Int) {
            result.append(CGRect(x: x, y: y, width: width, height: height))
        }
        block(7, 0, 3, 2)
        block(8, 2, 1, 1)
        block(3, 3, 10, 1)
        block(2, 4, 12, 1)
        if self == .blink { block(2, 5, 12, 1) }
        for x in [2, 7, 11] { block(x, 5, x == 7 ? 2 : 3, 2) }
        block(2, 7, 12, 1)
        block(3, 8, 10, 1)
        block(6, 9, 4, 1)
        block(4, 10, 8, 4)
        block(1, 10, 3, 2)
        block(1, 12, 2, 2)
        for x in [4, 9] { block(x, 14, 3, 1) }
        block(3, 15, 4, 1)
        block(9, 15, 4, 1)
        switch self {
        case .rest, .blink:
            block(12, 10, 3, 2)
            block(13, 12, 2, 2)
        case .reach:
            block(12, 10, 5, 2)
            block(16, 9, 2, 2)
            block(17, 7, 3, 3)
        case .raised, .wave:
            block(12, 10, 6, 2)
            block(16, 7, 2, 3)
            if self == .raised {
                block(15, 4, 4, 3)
            } else {
                block(17, 6, 2, 2)
                block(17, 3, 3, 3)
            }
        }
        return result
    }

    // One template per pose. AppKit handles light, dark and selected menu bars.
    @MainActor static let frames = Dictionary(uniqueKeysWithValues: allCases.map { pose in
        let pixels = pose.pixels
        let image = NSImage(size: NSSize(width: 20, height: 16), flipped: true) { _ in
            guard let context = NSGraphicsContext.current?.cgContext else { return false }
            context.setShouldAntialias(false)
            context.setFillColor(gray: 0, alpha: 1)
            context.fill(pixels)
            return true
        }
        image.isTemplate = true
        return (pose, image)
    })
}

@MainActor
final class MenuCharacter {
    private weak var button: NSStatusBarButton?
    private var count: Headcount?
    private var animation: Task<Void, Never>?

    init(button: NSStatusBarButton?) {
        self.button = button
        button?.imagePosition = .imageLeading
        button?.font = .monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .medium)
        show(.connecting)
    }

    func show(_ state: Headcount, menuOpened: Bool = false) {
        guard let button, state != count || menuOpened else { return }
        let sequence = state.motion(from: count, menuOpened: menuOpened,
                                    reducedMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
                                    lowPower: ProcessInfo.processInfo.isLowPowerModeEnabled)
        if state != count {
            count = state
            button.title = state.title
            button.toolTip = state.label
            button.setAccessibilityLabel(state.label)
        }
        animation?.cancel()
        button.image = Pose.frames[state.pose]
        guard !sequence.isEmpty else { animation = nil; return }
        // A burst of at most seven frames. Nothing wakes up between events.
        animation = Task {
            for pose in sequence {
                guard !Task.isCancelled else { return }
                button.image = Pose.frames[pose]
                do { try await Task.sleep(nanoseconds: 105_000_000) } catch { return }
            }
            button.image = Pose.frames[state.pose]
        }
    }

    func wave() {
        if let count { show(count, menuOpened: true) }
    }
}
