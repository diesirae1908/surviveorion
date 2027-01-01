// Offline checks for a guest whose session has ended in the iPhone app. scripts/test-native-guest.ts replaces each
// LIFT line with the real code from the app, then compiles this with the real APIClient.swift.
// Only the server, the Keychain's storage, StoreKit and the page's globals are stand-ins: every request is caught.
import Combine
import Foundation
import JavaScriptCore

// LIFT guest-pilot

enum AccountTier: String { case free, premium, admin }

/// The real accessors over a dictionary.
enum KeychainStore {
    nonisolated(unsafe) static var items: [String: String] = [:]
    static func set(_ value: String?, key: String) { items[key] = value }
    static func get(_ key: String) -> String? { items[key] }
    // LIFT keychain
}

/// The server's rules for a guest (`POST /api/auth/guest` and `getSessionUser`).
@MainActor enum Server {
    struct Call { let route: String, token: String?, body: [String: String] }
    enum Fault { case lost, cut, status(Int), newPilot }
    static var sessions: [String: String] = [:]
    static var keys: [String: String] = [:]
    static var registered: Set<String> = []
    /// For the next calls to a route, in order.
    static var faults: [String: [Fault]] = [:]
    static var calls: [Call] = []
    private static var held: String?
    private static var parked: [() -> Void] = []
    private static var minted = 0

    static func reset() {
        sessions = [:]; keys = [:]; registered = []; faults = [:]; calls = []; held = nil; parked = []
    }
    static func session(_ pilot: String) -> String {
        minted += 1
        let token = String(format: "%064d", minted) // as long as a real one
        sessions[token] = pilot
        return token
    }
    static var reopens: [Call] { calls.filter { $0.route == "POST /api/auth/guest" } }
    /// The server handles the next call to this route at once, and its answer waits.
    static func hold(_ route: String) { held = route }
    static func waitUntilHeld() async { await until("a held answer") { !parked.isEmpty } }
    static func release() { parked.removeFirst()() }

    static func handle(_ request: URLRequest, _ answer: @escaping (Int, String?) -> Void) {
        let route = "\(request.httpMethod ?? "GET") \(request.url!.path)"
        let token = request.value(forHTTPHeaderField: "Authorization").map { String($0.dropFirst("Bearer ".count)) }
        let body = (try? JSONDecoder().decode([String: String].self, from: request.allBody)) ?? [:]
        calls.append(Call(route: route, token: token, body: body))
        var (status, text): (Int, String?)
        var fault: Fault?
        if faults[route]?.isEmpty == false { fault = faults[route]!.removeFirst() }
        switch fault {
        case .lost: (status, text) = (0, nil)
        case .status(let code): (status, text) = (code, "{\"error\":\"no\"}")
        case .newPilot: (status, text) = (200, "{\"token\":\"new\",\"user\":{\"callsign\":\"Nova\",\"country\":\"\"},\"existing\":false}")
        case .cut: (status, text) = (rules(route, token, body).0, "{\"tok")
        case nil: (status, text) = rules(route, token, body)
        }
        if held == route {
            held = nil
            parked.append { answer(status, text) }
        } else {
            answer(status, text)
        }
    }
    private static func rules(_ route: String, _ token: String?, _ body: [String: String]) -> (Int, String) {
        let pilot = token.flatMap { sessions[$0] }
        func user(_ name: String) -> String { "\"user\":{\"callsign\":\"\(name)\",\"country\":\"\"}" }
        switch route {
        case "GET /api/leaderboard/daily":
            return (200, "{\"date\":\"2026-12-31\",\"entries\":[]\(pilot == nil ? "" : ",\"me\":{\"rank\":4,\"best\":900}")}")
        case "GET /api/me":
            guard let pilot else { return (401, "{\"error\":\"not signed in\"}") }
            return (200, "{\(user(pilot)),\"guest\":\(!registered.contains(pilot)),\"joinedAt\":1780000000000,\"tier\":\"free\"}")
        case "POST /api/auth/guest":
            guard let name = body["reopenCallsign"], body["callsign"] == nil else { return (500, "{\"error\":\"not a reopening\"}") }
            guard !registered.contains(name), let key = keys[name], key == body["guestSecret"] else { return (409, "{\"error\":\"no\"}") }
            return (200, "{\"token\":\"\(session(name))\",\(user(name)),\"existing\":true}")
        case "POST /api/auth/login":
            return (200, "{\"token\":\"\(session(body["callsign"]!))\",\(user(body["callsign"]!))}")
        case "POST /api/auth/logout", "DELETE /api/me":
            if let token { sessions[token] = nil }
            if route == "DELETE /api/me", let pilot { keys[pilot] = nil }
            return (200, "{\"ok\":true}")
        default:
            return (404, "{\"error\":\"\(route)\"}")
        }
    }
}

extension URLRequest {
    /// URLSession hands a body to a URLProtocol as a stream.
    var allBody: Data {
        guard let stream = httpBodyStream else { return httpBody ?? Data() }
        stream.open()
        defer { stream.close() }
        var data = Data(), buffer = [UInt8](repeating: 0, count: 4096)
        while case let n = stream.read(&buffer, maxLength: buffer.count), n > 0 { data.append(contentsOf: buffer[..<n]) }
        return data
    }
}

/// Catches every request the real client makes. Nothing leaves the machine.
final class Wire: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                Server.handle(self.request) { status, text in
                    guard let text else {
                        self.client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
                        return
                    }
                    let head = HTTPURLResponse(url: self.request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
                    self.client?.urlProtocol(self, didReceive: head, cacheStoragePolicy: .notAllowed)
                    self.client?.urlProtocol(self, didLoad: Data(text.utf8))
                    self.client?.urlProtocolDidFinishLoading(self)
                }
            }
        }
    }
}

@MainActor final class AppModel {
    struct Store { func refresh() async {} }
    let store = Store()
    var board: DailyBoard?, serverDaily: ServerDailyAttempts?, serverDailySince: Double?
    var callsign: String?, lastError: String?, premiumSource: String?, appAccountToken: UUID?, joinedAt: Date?
    var isSignedIn = false, online = true, clipInbox = false, qaPremium = false, pendingFriends = 0
    var serverTier = AccountTier.free
    var sessionEpoch = 0
    let sessionExpired = PassthroughSubject<String, Never>(), sessionReopened = PassthroughSubject<String, Never>()
    func syncAttempts() {}
    func refreshOverlayLabels() {}
    // LIFT session
}

/// The page's storage and the events it hears. It runs the scripts the app really sends.
@MainActor final class Page {
    private let js = JSContext()!
    init(_ token: String?) {
        js.evaluateScript("""
        var items = {}, log = [];
        var localStorage = {
          getItem: function(k) { return k in items ? items[k] : null; },
          setItem: function(k, v) { items[k] = String(v); },
          removeItem: function(k) { delete items[k]; }
        };
        function Event(type) { this.type = type; }
        function CustomEvent(type, o) { this.type = type; this.detail = o.detail; }
        var window = { dispatchEvent: function(e) { log.push(e.detail ? String(e.detail.signedIn) : e.type); } };
        """)
        token.map(save)
    }
    func evaluateJavaScript(_ script: String, completionHandler: Any?) { js.evaluateScript(script) }
    func save(_ token: String) { js.evaluateScript("localStorage.setItem('orion.session', '\(token)')") }
    /// The page drops a session the server refused, and tells the app (`signedOut`).
    func drop() { js.evaluateScript("localStorage.removeItem('orion.session')") }
    var token: String? { js.evaluateScript("localStorage.getItem('orion.session')").flatMap { $0.isNull ? nil : $0.toString() } }
    var events: [String] { js.evaluateScript("log").toArray() as? [String] ?? [] }
}

@MainActor final class PlayWebController {
    var webView: Page?
    var presentedViewController: AnyObject?
    var recovering = false
    var heldScripts: [String] = []
    // LIFT bridge
}

@MainActor
// LIFT channel

/// The app with its shell on screen. The TypeScript half pins the same wiring in RootView.
@MainActor final class Phone {
    let model = AppModel(), channel = ShellChannel(), controller = PlayWebController(), page: Page
    private(set) var expired = 0
    private var bag: [AnyCancellable] = []

    /// A launch with what the Keychain holds.
    init() {
        page = Page(KeychainStore.token)
        controller.webView = page
        channel.controller = controller
        bag = [
            model.sessionExpired.sink { [unowned self] in expired += 1; channel.expireSession($0) },
            model.sessionReopened.sink { [unowned self] in channel.resumeSession(after: $0) },
        ]
    }

    /// Nova, a guest who was signed in under this version.
    static func nova() async -> (Phone, String) {
        Server.reset()
        KeychainStore.items = [:]
        let token = Server.session("Nova")
        Server.keys["Nova"] = "key-Nova"
        KeychainStore.token = token
        KeychainStore.guestSecret = "key-Nova"
        let phone = Phone()
        await phone.model.refresh()
        return (phone, token)
    }
    /// The same, 30 days later: the server has ended the session.
    static func lapsed() async -> (Phone, String) {
        let (phone, token) = await nova()
        Server.sessions = [:]
        Server.calls = []
        return (phone, token)
    }
    /// Signed in as this guest in the app, on a session the server knows, and noted for the next time.
    func holds(_ pilot: String) -> Bool {
        guard let token = KeychainStore.token else { return false }
        return Server.sessions[token] == pilot && model.isSignedIn && model.callsign == pilot
            && KeychainStore.guestPilot?.callsign == pilot && KeychainStore.guestPilot?.names(token) == true
    }
    var signedOut: Bool { KeychainStore.token == nil && !model.isSignedIn && model.callsign == nil }
}

@MainActor func until(_ what: String, _ done: () -> Bool) async {
    let limit = Date().addingTimeInterval(10)
    while !done() {
        if Date() > limit {
            print("FAIL  swift: timed out waiting for \(what)")
            exit(1)
        }
        try? await Task.sleep(nanoseconds: 1_000_000)
    }
}

@main struct Tests {
    @MainActor static func main() async {
        URLProtocol.registerClass(Wire.self)
        setvbuf(stdout, nil, _IONBF, 0)
        var failures = 0
        func check(_ name: String, _ ok: Bool) {
            print("\(ok ? "PASS" : "FAIL")  swift: \(name)")
            if !ok { failures += 1 }
        }
        let guest = "POST /api/auth/guest", profile = "GET /api/me"

        // A phone from an earlier version: a session and a secret, and nothing that names the pilot
        var (phone, old) = await Phone.nova()
        let noted = KeychainStore.items["orion.guestPilot"] ?? ""
        check("one refresh while signed in notes the guest, without the session", phone.holds("Nova") && !noted.contains(old) && !noted.contains("key-Nova"))
        check("nothing is reopened or sent to the page while the session lives", Server.reopens.isEmpty && phone.page.events.isEmpty)

        // The session has ended
        (phone, old) = await Phone.lapsed()
        var epoch = phone.model.sessionEpoch
        await phone.model.refresh()
        check("an ended guest session is reopened as the same pilot", phone.holds("Nova") && KeychainStore.token != old && KeychainStore.guestSecret == "key-Nova")
        check("with one request, to reopen and never to sign up",
              Server.reopens.map(\.body) == [["reopenCallsign": "Nova", "country": "", "guestSecret": "key-Nova"]])
        check("the board and profile are read again for the new session", phone.model.myRank == 4 && phone.model.joinedAt != nil
            && phone.model.sessionEpoch == epoch + 1 && Server.calls.last?.token == KeychainStore.token)
        check("a page still on the refused session moves to the new one, and is never signed out",
              phone.page.token == KeychainStore.token && phone.page.events == ["true"] && phone.expired == 0)
        await phone.model.refresh()
        check("the next refresh asks and sends nothing more", Server.reopens.count == 1 && phone.page.events == ["true"])
        Server.sessions = [:]
        await phone.model.refresh()
        check("the next end is reopened too", phone.holds("Nova") && Server.reopens.count == 2)

        // The page finds out first: it signs itself out and reports it, which refreshes the app once more
        (phone, old) = await Phone.lapsed()
        Server.hold(guest)
        let first = Task { await phone.model.refresh() }
        await Server.waitUntilHeld()
        phone.page.drop()
        let report = Task { await phone.model.refresh() }
        await until("the second refusal") { Server.calls.filter { $0.route == profile }.count == 2 }
        Server.release()
        _ = await (first.value, report.value)
        check("two refreshes at once share one reopening", phone.holds("Nova") && Server.reopens.count == 1 && phone.expired == 0)
        check("a page that signed itself out meanwhile gets the pilot back once", phone.page.token == KeychainStore.token && phone.page.events == ["true"])

        // The app is done before the page has even asked
        (phone, old) = await Phone.lapsed()
        await phone.model.refresh()
        phone.page.save(old) // its launch script was written before
        phone.page.drop()
        await phone.model.refresh()
        check("a page refused after the reopening gets it from its own report", phone.page.token == KeychainStore.token && phone.page.events == ["true", "true"])
        let token = KeychainStore.token
        epoch = phone.model.sessionEpoch
        phone.model.applyBridgeSession(token: old, guestSecret: "key-Nova", dailyAttempts: nil)
        phone.model.applyBridgeSession(token: nil, guestSecret: "key-Nova", dailyAttempts: nil)
        check("the refused session sent back by a page changes nothing", KeychainStore.token == token && phone.holds("Nova") && phone.model.sessionEpoch == epoch)

        // The page has something newer
        (phone, old) = await Phone.lapsed()
        let rival = Server.session("Rival")
        Server.keys["Rival"] = "key-Rival"
        phone.page.save(rival)
        await phone.model.refresh()
        check("a guest saved in the page is not replaced there", phone.page.token == rival && phone.page.events.isEmpty)
        phone.model.applyBridgeSession(token: rival, guestSecret: "key-Rival", dailyAttempts: nil)
        await until("the new guest") { phone.holds("Rival") }
        check("then the app takes that guest, with their own secret", KeychainStore.guestSecret == "key-Rival" && KeychainStore.guestPilot?.refused == nil)

        (phone, old) = await Phone.lapsed()
        phone.channel.settingsOpen = true
        await phone.model.refresh()
        let behind = phone.page.events
        phone.channel.settingsOpen = false
        phone.channel.pushSession()
        check("a reopening behind Settings reaches the page on close", behind.isEmpty && phone.page.token == KeychainStore.token && phone.page.events == ["true"])

        // No clear answer: signed out for now, and asked again once by each later refresh
        for (name, fault) in [("offline", Server.Fault.lost), ("a cut reply", .cut), ("400", .status(400)), ("429", .status(429)), ("500", .status(500)), ("503", .status(503))] {
            (phone, old) = await Phone.lapsed()
            Server.faults[guest] = [fault, fault]
            await phone.model.refresh()
            check("\(name): signed out, one request, callsign and secret kept", phone.signedOut && Server.reopens.count == 1 && phone.expired == 1
                && phone.page.token == nil && KeychainStore.guestPilot?.callsign == "Nova" && KeychainStore.guestSecret == "key-Nova")
            phone.model.applyBridgeSession(token: old, guestSecret: nil, dailyAttempts: nil)
            check("\(name): the ended session sent back by a page does not lose them", phone.signedOut && KeychainStore.guestPilot != nil)
            await phone.model.refresh()
            check("\(name): again, once per refresh", phone.signedOut && Server.reopens.count == 2 && KeychainStore.guestPilot != nil)
            phone = Phone()
            await phone.model.refresh()
            check("\(name): the next launch has the pilot back, page too", phone.holds("Nova") && Server.reopens.count == 3
                && phone.page.token == KeychainStore.token)
        }
        for (name, route) in [("board", "GET /api/leaderboard/daily"), ("profile", profile)] {
            (phone, old) = await Phone.lapsed()
            Server.faults[route] = [.lost]
            await phone.model.refresh()
            check("no connection for the \(name) ends and asks nothing", KeychainStore.token == old && Server.reopens.isEmpty && KeychainStore.guestPilot?.names(old) == true)
        }

        // A clear no is final
        for (name, fault) in [("409", Server.Fault.status(409)), ("a new pilot", .newPilot)] {
            (phone, old) = await Phone.lapsed()
            Server.faults[guest] = [fault]
            await phone.model.refresh()
            await phone.model.refresh()
            check("\(name): signed out for good, secret kept", phone.signedOut && Server.reopens.count == 1 && phone.expired == 1
                && KeychainStore.guestPilot == nil && KeychainStore.guestSecret == "key-Nova")
        }

        // A server that refuses the session it has just given out
        (phone, old) = await Phone.lapsed()
        Server.faults[profile] = [.status(401), .status(401)]
        await phone.model.refresh()
        check("a reopened session refused at once is not reopened again", phone.signedOut && Server.reopens.count == 1 && phone.page.events.isEmpty)

        // Nobody this phone knows as its guest
        func refused(_ name: String, _ prepare: (Phone) async -> Void) async {
            let (phone, _) = await Phone.nova()
            await prepare(phone)
            Server.sessions = [:]
            Server.calls = []
            await phone.model.refresh()
            await phone.model.refresh()
            check("\(name): nothing is reopened", phone.signedOut && Server.reopens.isEmpty)
        }
        await refused("never seen by this version") { _ in KeychainStore.guestPilot = nil }
        await refused("no secret") { _ in KeychainStore.guestSecret = nil }
        await refused("a password pilot, with a guest's secret still here") { phone in
            Server.registered = ["Orbit"]
            try? await phone.model.signIn(callsign: "Orbit", password: "x")
            check("a password sign-in leaves no note", phone.model.callsign == "Orbit" && KeychainStore.guestPilot == nil && KeychainStore.guestSecret == "key-Nova")
        }
        await refused("a guest who set a password") { phone in
            Server.registered = ["Nova"]
            await phone.model.refresh()
        }
        await refused("another session, left by an earlier version") { _ in KeychainStore.token = Server.session("Orbit") }
        await refused("signed out") { await $0.model.signOut() }
        await refused("deleted") { phone in
            try? await phone.model.deleteAccount()
            check("a deletion takes the note and the secret", KeychainStore.guestPilot == nil && KeychainStore.guestSecret == nil)
        }

        // Another pilot signs in and nothing confirms them yet: the last guest's note is gone at once
        let board = "GET /api/leaderboard/daily"
        (phone, old) = await Phone.nova()
        Server.faults[board] = [.lost]
        try? await phone.model.signIn(callsign: "Orbit", password: "x")
        check("a sign-in ends the note before any profile", phone.model.callsign == "Orbit" && !phone.model.online && KeychainStore.guestPilot == nil)
        (phone, old) = await Phone.nova()
        phone.model.applyBridgeSession(token: Server.session("Rival"), guestSecret: "key-Rival", dailyAttempts: nil)
        check("so does a session from the page", KeychainStore.guestPilot == nil)

        // The pilot decides while the answer is out, or while the phone waits to ask again
        let choices: [(String, String?, @MainActor (Phone) async -> Void)] = [
            ("a sign-in", "Orbit", { try? await $0.model.signIn(callsign: "Orbit", password: "x") }),
            ("a sign-out", nil, { await $0.model.signOut() }),
            ("a deletion", nil, { try? await $0.model.deleteAccount() }),
            ("a new guest from the page", "Rival", { phone in
                phone.model.applyBridgeSession(token: Server.session("Rival"), guestSecret: "key-Rival", dailyAttempts: nil)
                await until("the new guest") { phone.model.callsign == "Rival" }
            }),
        ]
        for (name, pilot, choose) in choices {
            (phone, old) = await Phone.lapsed()
            Server.registered = ["Orbit"]
            Server.hold(guest)
            let late = Task { [phone] in await phone.model.refresh() }
            await Server.waitUntilHeld()
            await choose(phone)
            Server.release()
            await late.value
            check("\(name) made meanwhile stands", phone.model.callsign == pilot && phone.model.isSignedIn == (pilot != nil)
                && KeychainStore.token.flatMap { Server.sessions[$0] } == pilot && KeychainStore.guestPilot?.callsign == (pilot == "Rival" ? "Rival" : nil))

            guard pilot != nil else { continue } // signed out already: Settings offers only a sign-in
            (phone, old) = await Phone.lapsed()
            Server.registered = ["Orbit"]
            Server.faults[guest] = [.lost]
            await phone.model.refresh()
            await choose(phone)
            await phone.model.refresh()
            check("\(name) ends the wait to ask again", phone.model.callsign == pilot && Server.reopens.count == 1 && KeychainStore.guestPilot?.callsign != "Nova")
        }

        exit(failures == 0 ? 0 : 1)
    }
}

extension AppModel {
    var myRank: Int? { board?.me?.rank }
}
