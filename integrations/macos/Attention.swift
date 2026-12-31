import Foundation

struct WaitingDesk: Decodable {
    let key: String
    let agent: String
    let openable: Bool

    // Only fixed labels may appear on the lock screen.
    var name: String {
        switch agent {
        case "codex": "Codex"
        case "antigravity": "Antigravity"
        case "claude": "Claude"
        case "cursor": "Cursor"
        case "gemini": "Gemini"
        case "grok": "Grok"
        case "kimi": "Kimi"
        default: "An agent"
        }
    }
}

// The first snapshot is a silent baseline. Keep it through network interruptions,
// but start fresh if the server (and therefore its opaque keys) changes.
struct Attention {
    private(set) var server: URL?
    private var waiting = [String: WaitingDesk]()
    var count: Int { waiting.count }

    struct Changes {
        let arrivals: [WaitingDesk]
        let resolved: [String]
    }

    mutating func receive(_ line: String, from url: URL) throws -> Changes? {
        guard line.hasPrefix("data:") else { return nil }
        let desks = try JSONDecoder().decode([WaitingDesk].self, from: Data(line.dropFirst(5).utf8))
        var current = [String: WaitingDesk]()
        var arrivals = [WaitingDesk]()
        for desk in desks where current[desk.key] == nil {
            current[desk.key] = desk
            if server == url && waiting[desk.key] == nil { arrivals.append(desk) }
        }
        let resolved = waiting.keys.filter { server != url || current[$0] == nil }
        waiting = current
        server = url
        return Changes(arrivals: arrivals, resolved: resolved)
    }

    func conversation(_ key: String) -> URLRequest? {
        guard waiting[key]?.openable == true, let server, let port = server.port else { return nil }
        var request = URLRequest(url: server.appendingPathComponent("conversation"), timeoutInterval: 8)
        request.httpMethod = "POST"
        request.setValue("http://127.0.0.1:\(port)", forHTTPHeaderField: "Origin")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONEncoder().encode(["key": key])
        return request
    }
}
