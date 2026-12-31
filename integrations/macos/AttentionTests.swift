import AppKit

// Synthetic SSE only. No app, notification prompts, network requests or activity files.
@main
enum AttentionTests {
    @MainActor static func main() throws {
        let url = URL(string: "http://127.0.0.1:3000/?token=test")!
        let first = #"data: [{"agent":"codex","key":"one","openable":true}]"#
        let both = #"data:[{"agent":"codex","key":"one","openable":true},{"agent":"antigravity","key":"two","openable":true}]"#
        var attention = Attention()
        let ping = try attention.receive(": ping", from: url)
        precondition(ping == nil)
        let baseline = try attention.receive(first, from: url)!
        precondition(attention.count == 1)
        precondition(baseline.arrivals.isEmpty && baseline.resolved.isEmpty)
        let addition = try attention.receive(both, from: url)!
        precondition(attention.count == 2)
        precondition(addition.arrivals.map(\.name) == ["Antigravity"])
        let repeatEvent = try attention.receive(both, from: url)!
        precondition(repeatEvent.arrivals.isEmpty && repeatEvent.resolved.isEmpty)
        let request = attention.conversation("two")!
        precondition(request.httpMethod == "POST")
        precondition(request.url?.absoluteString == "http://127.0.0.1:3000/conversation?token=test")
        precondition(request.value(forHTTPHeaderField: "Origin") == "http://127.0.0.1:3000")
        let body = try JSONDecoder().decode([String: String].self, from: request.httpBody!)
        precondition(body == ["key": "two"])
        let resolved = try attention.receive(first, from: url)!
        precondition(resolved.resolved == ["two"] && attention.conversation("two") == nil)
        let again = try attention.receive(both, from: url)!
        precondition(again.arrivals.map(\.key) == ["two"])
        let changed = try attention.receive(first, from: URL(string: "http://127.0.0.1:4000/?token=new")!)!
        precondition(changed.arrivals.isEmpty && changed.resolved.sorted() == ["one", "two"])
        let empty = try attention.receive("data: []", from: url)!
        precondition(attention.count == 0)
        precondition(empty.resolved == ["one"])
        let unknown = try attention.receive(#"data: [{"agent":"private","key":"three","openable":false}]"#, from: url)!
        precondition(unknown.arrivals.map(\.name) == ["An agent"] && attention.conversation("three") == nil)
        let duplicate = try attention.receive(#"data: [{"agent":"private","key":"three","openable":false},{"agent":"private","key":"three","openable":false}]"#, from: url)!
        precondition(duplicate.arrivals.isEmpty && attention.count == 1)
        precondition(Headcount.connecting.title != Headcount.offline.title && Headcount.offline.title != "0")
        precondition(Headcount.live(0).title == "0" && Headcount.live(100).title == "100")
        precondition(Headcount.live(1).label.contains("1 agent needs") && Headcount.live(2).label.contains("2 agents need"))
        precondition(Headcount.live(0).pose == .rest && Headcount.live(2).pose == .raised)
        let raised = Headcount.live(2)
        let wave = raised.motion(from: .live(0), menuOpened: false, reducedMotion: false, lowPower: false)
        precondition(wave.contains(.wave) && wave.count <= 7)
        precondition(raised.motion(from: raised, menuOpened: false, reducedMotion: false, lowPower: false).isEmpty)
        precondition(raised.motion(from: raised, menuOpened: true, reducedMotion: false, lowPower: false).contains(.wave))
        precondition(raised.motion(from: .live(0), menuOpened: true, reducedMotion: true, lowPower: false).isEmpty)
        precondition(raised.motion(from: .live(0), menuOpened: true, reducedMotion: false, lowPower: true).isEmpty)
        precondition(Headcount.live(0).motion(from: raised, menuOpened: false, reducedMotion: false, lowPower: false).contains(.blink))
        precondition(Pose.frames.count == Pose.allCases.count)
        var masks = Set<[Bool]>()
        for (pose, frame) in Pose.frames {
            precondition(frame.isTemplate && frame.size == CGSize(width: 20, height: 16))
            precondition(frame === Pose.frames[pose])
            let bitmap = NSBitmapImageRep(data: frame.tiffRepresentation!)!
            var mask = [Bool]()
            for y in 0..<bitmap.pixelsHigh {
                for x in 0..<bitmap.pixelsWide {
                    mask.append(bitmap.colorAt(x: x, y: y)!.alphaComponent > 0.5)
                }
            }
            precondition(mask.contains(true) && mask.contains(false))
            masks.insert(mask)
        }
        precondition(masks.count == Pose.allCases.count)
        print("Live count, cached menu character frames and reduced motion checks passed")
        print("Native alert transitions and click request passed")
    }
}
