// Offline checks for the iPhone patrol calendar and the shell's session. scripts/test-native-calendar.ts replaces each
// LIFT line with the real code from the app, then compiles this with the app's plain rule files.
// Only the network, Keychain, StoreKit, the SwiftUI update step and the page's globals are stand-ins.
import Foundation
#if os(macOS)
import Combine
import JavaScriptCore
#else
// Linux Swift has Foundation but lacks the Apple frameworks used by the shell.
// Keep the calendar and account tests running there with one observer per model.
@MainActor final class ExpiryObserver {
    private var receive: ((String) -> Void)?
    func send(_ token: String) { receive?(token) }
    func sink(_ callback: @escaping (String) -> Void) -> ExpiryObserver {
        receive = callback
        return self
    }
    func cancel() { receive = nil }
}
#endif

// LIFT api
// LIFT guest-pilot
// LIFT launch
// LIFT calendar-models

enum AccountTier: String { case free, premium, admin }

@MainActor enum KeychainStore {
    static var token: String?
    static var guestSecret: String?
    static var guestPilot: GuestPilot?
    static func clearSession() { token = nil; guestSecret = nil; guestPilot = nil }
}

/// Same shape as SwiftUI's State, so the lifted view code runs unchanged.
@propertyWrapper final class State<Value> {
    var wrappedValue: Value
    init(wrappedValue: Value) { self.wrappedValue = wrappedValue }
    convenience init() where Value: ExpressibleByNilLiteral { self.init(wrappedValue: nil) }
}

/// Answers from the score at the time of the call. `hold` parks the next call on a route and,
/// like the worst network, still answers it after the load was cancelled.
@MainActor final class APIClient {
    static let shared = APIClient()
    var score = 12_000
    var meError: APIError?
    var historyError: APIError?
    var boardError: APIError?
    private(set) var reads = 0
    private(set) var profiles = 0
    private var next: (route: String, error: APIError?)?
    private var parked: [CheckedContinuation<Void, Never>] = []

    func hold(_ route: String, _ error: APIError? = nil) { next = (route, error) }
    func waitUntilParked(_ count: Int = 1) async { await until("a held request") { self.parked.count == count } }
    /// 0 is the oldest held request.
    func release(_ index: Int = 0) { parked.remove(at: index).resume() }
    private func answer(_ route: String) async throws {
        guard let held = next, held.route == route else { return }
        next = nil
        await withCheckedContinuation { parked.append($0) }
        if let error = held.error { throw error }
    }

    func dailyHistory(from: String, to: String) async throws -> DailyHistoryResponse {
        reads += 1
        let best = score, error = historyError
        try await answer("history")
        if let error { throw error }
        return DailyHistoryResponse(entries: [DailyHistoryEntry(date: from, best: best, bestTime: 42, runs: 1, rank: 11)])
    }
    func patrolMutators(from: String, to: String) async throws -> MutatorRangeResponse {
        try await answer("labels")
        return MutatorRangeResponse(entries: [
            MutatorDay(date: from, name: "STARFALL", subline: "Rocks."), MutatorDay(date: to, name: "CLASSIC"),
        ])
    }
    func me() async throws -> MeResponse {
        profiles += 1
        let joined = PatrolDate.dayStart(KeychainStore.token == "b" ? "2026-12-10" : "2026-11-01")
        try await answer("me")
        // The app's client turns a cancelled request into "offline".
        if Task.isCancelled { throw APIError.offline }
        if let meError { throw meError }
        return MeResponse(user: UserInfo(callsign: "Nova", country: "CA"), joinedAt: joined.timeIntervalSince1970 * 1000)
    }
    func dailyBoard() async throws -> DailyBoard {
        if let boardError { throw boardError }
        return DailyBoard(date: "2026-12-19", entries: [])
    }
    func login(callsign: String, password: String) async throws -> LoginResponse {
        LoginResponse(token: "b", user: UserInfo(callsign: callsign, country: "CA"))
    }
    func googleSignIn(idToken: String, country: String) async throws -> LoginResponse { fatalError() }
    func appleSignIn(identityToken: String, name: String?, country: String) async throws -> LoginResponse { fatalError() }
    /// No guest is noted here: scripts/test-native-guest.swift covers reopening one.
    func reopenGuest(callsign: String, secret: String) async throws -> LoginResponse { fatalError() }
    func logout() async {}
    func deleteAccount() async throws {}
}

@MainActor final class AppModel {
    struct Store { func refresh() async {} }
    let store = Store()
    var board: DailyBoard?, serverDaily: ServerDailyAttempts?, serverDailySince: Double?
    var callsign: String?, lastError: String?, premiumSource: String?, appAccountToken: UUID?, joinedAt: Date?
    var isSignedIn = false, online = true, clipInbox = false, qaPremium = false, pendingFriends = 0
    var serverTier = AccountTier.free
    var isAdmin: Bool { serverTier == .admin }
    var pendingQaDayDetail = false, pendingQaDayLaunch = false
    var sessionEpoch = 0
    #if os(macOS)
    let sessionExpired = PassthroughSubject<String, Never>(), sessionReopened = PassthroughSubject<String, Never>()
    #else
    let sessionExpired = ExpiryObserver(), sessionReopened = ExpiryObserver()
    #endif
    let appVersion = "1.2"
    var isPremium = false
    var dailyOffer = DailyOffer.ranked
    func syncAttempts() {}
    func refreshOverlayLabels() {}
    // LIFT session
}

#if os(macOS)
struct WKUserScript {
    enum InjectionTime { case atDocumentStart }
    let source: String
    init(source: String, injectionTime: InjectionTime, forMainFrameOnly: Bool) { self.source = source }
}

/// The page in a WebView. It runs the scripts the app sends over a small storage and event log.
/// Storage outlives the page's process, like the website data store.
@MainActor final class Page {
    final class Scripts {
        private(set) var installed: [WKUserScript] = []
        func addUserScript(_ script: WKUserScript) { installed.append(script) }
        func removeAllUserScripts() { installed = [] }
    }
    final class Configuration { let userContentController = Scripts() }
    let configuration = Configuration()
    private let js = JSContext()!
    private(set) var loads: [String] = []
    private(set) var running = true

    init(_ token: String?) {
        js.evaluateScript("""
        var items = {}, log = [], listening = true, account = null;
        var localStorage = {
          getItem: function(k) { return k in items ? items[k] : null; },
          setItem: function(k, v) { items[k] = String(v); },
          removeItem: function(k) { delete items[k]; }
        };
        function Event(type) { this.type = type; }
        function CustomEvent(type, o) { this.type = type; this.detail = o.detail; }
        var window = { dispatchEvent: function(e) {
          if (!listening) return;
          if (e.type === 'orion-native-session') account = localStorage.getItem('orion.session');
          log.push(e.detail ? e.type + ' ' + ('gold' in e.detail ? e.detail.gold : e.detail.signedIn) : e.type);
        } };
        """)
        if let token { save(token) }
    }
    /// A new document: nothing listens until the page has started. The user scripts run first.
    func load(_ request: URLRequest) { loads.append(request.url!.absoluteString) }
    func open() {
        js.evaluateScript("log = []; listening = false;")
        running = true
        configuration.userContentController.installed.forEach { js.evaluateScript($0.source) }
    }
    func listen() { js.evaluateScript("listening = true; account = localStorage.getItem('orion.session');") }
    func end() { running = false }
    func evaluateJavaScript(_ script: String, completionHandler: Any?) { if running { js.evaluateScript(script) } }

    func save(_ token: String) { self["orion.session"] = token }
    subscript(key: String) -> String? {
        get { js.evaluateScript("localStorage.getItem('\(key)')").flatMap { $0.isNull ? nil : $0.toString() } }
        set {
            js.setObject(newValue, forKeyedSubscript: "next" as NSString)
            js.evaluateScript(newValue == nil ? "localStorage.removeItem('\(key)')" : "localStorage.setItem('\(key)', next)")
        }
    }
    var token: String? { self["orion.session"] }
    /// The pilot the running page shows, read at start and again on a session event.
    var account: String? { js.evaluateScript("account").flatMap { $0.isNull ? nil : $0.toString() } }
    var events: [String] { js.evaluateScript("log").toArray() as? [String] ?? [] }
    var query: [String: String] {
        let items = URLComponents(string: loads.last ?? "")?.queryItems ?? []
        return Dictionary(items.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { $1 })
    }
}
typealias WKWebView = Page
enum BundleSchemeHandler { static let origin = "capacitor://localhost" }
enum PlayExit {}
protocol PlayWebControllerDelegate: AnyObject {}

@MainActor final class PlayWebController {
    var webView: Page!
    var presentedViewController: AnyObject?
    final class Motion {
        var active = false
        func stopDeviceMotionUpdates() { active = false }
    }
    let motion = Motion()
    // LIFT stop-motion
    // LIFT controller-options
    // LIFT controller-state
    func setChrome(playing: Bool) { chromePlaying = playing }
    /// The parts of viewDidLoad that decide what a cold page starts with.
    func viewDidLoad() {
        let config = webView.configuration
        // LIFT cold-script
        // LIFT cold-load
    }
    // LIFT recovery
    // LIFT messages
    // LIFT bridge
    // LIFT injection
}

@MainActor
// LIFT channel

/// The shell on screen. The TypeScript half pins the same wiring in RootView.
@MainActor final class Shell {
    let model = AppModel(), channel = ShellChannel(), controller = PlayWebController(), page: Page
    private(set) var expiries = 0
    private var bag: AnyCancellable?

    init(page token: String? = "a") {
        page = Page(token)
        KeychainStore.token = "a"
        controller.webView = page
        channel.controller = controller
        bag = model.sessionExpired.sink { [unowned self] token in
            expiries += 1
            channel.expireSession(token)
        }
    }
    func closeSettings() {
        channel.settingsOpen = false
        channel.pushSession()
        channel.notifySettingsClosed()
    }

    private var ready = false
    /// A cold launch through the real start code. `native` is what the Keychain holds.
    static func launch(native: String? = "a", page: String? = nil, secret: String? = nil, gold: Bool = false) -> Shell {
        let s = Shell(page: page)
        KeychainStore.token = native
        KeychainStore.guestSecret = secret
        s.model.isPremium = gold
        s.controller.shell = true
        s.controller.sessions = 4
        s.controller.goldPatrol = gold
        s.controller.appModel = s.model
        // RootView.onReady: only the first report pushes the tier
        s.controller.onShellReady = { [unowned s] in
            guard !s.ready else { return }
            s.ready = true
            s.channel.pushTier(s.model.isPremium)
        }
        s.controller.viewDidLoad()
        return s
    }
    /// The document starts, then the web lobby listens and reports in.
    func start(_ report: String = "shellReady") {
        page.open()
        page.listen()
        _ = controller.handleShellMessage(report, [:])
    }
    /// iOS ends the page's process and tells the app.
    func end() {
        page.end()
        controller.webViewWebContentProcessDidTerminate(page)
    }
    func gold(_ on: Bool) {
        model.isPremium = on
        channel.pushTier(on)
    }
}

#endif

@MainActor struct CalendarView {
    let model: AppModel
    @State var today = "2026-12-19"
    @State var dismissals = 0
    @State var flown: [PlayLaunch] = []
    var onPlay: ((PlayLaunch) -> Void)? { { flown.append($0) } }
    func dismiss() { dismissals += 1 }
    // LIFT calendar-state
    // LIFT calendar-request
    // LIFT calendar-launch
    // LIFT calendar-month
    // LIFT calendar-load
}

/// Does what SwiftUI does for `.task(id: request)`. The TypeScript half pins that modifier.
@MainActor final class Screen {
    let model = AppModel()
    let view: CalendarView
    private(set) var load = Task<Void, Never> {}
    private var shown: CalendarRequest?

    init() {
        view = CalendarView(model: model)
        view.year = 2026
        view.month = 12
    }
    func update() {
        guard view.request != shown else { return }
        shown = view.request
        load.cancel()
        load = Task { await view.loadMonth() }
    }
    func settle() async {
        update()
        await load.value
    }
    /// Signed in as pilot A with December on screen.
    static func open() async -> Screen {
        let api = APIClient.shared
        api.score = 12_000
        api.meError = nil
        api.historyError = nil
        api.boardError = nil
        KeychainStore.token = "a"
        let s = Screen()
        await s.model.refresh()
        await s.settle()
        return s
    }
    /// Does what SwiftUI does for `.task(id: todayTile)` each time the screen is drawn.
    private(set) var tile = Task<Void, Never> {}
    private var tileShown: TodayTile?
    func draw() {
        guard view.todayTile != tileShown else { return }
        tileShown = view.todayTile
        tile.cancel()
        tile = Task { await view.settleTile() }
    }
    func drawAndWait() async {
        draw()
        await tile.value
    }
    /// A tap on a day as it is on screen now.
    func tap(_ date: String) { view.tap(day(date)!, shown: view.model.dailyOffer) }
    /// The day sheet's launch button, then the end of its closing animation.
    func launchFromSheet(_ day: CalendarDay, midnightDuringClose: Bool = false) {
        view.pickFromSheet(day)
        view.detail = nil
        if midnightDuringClose { view.today = "2026-12-20" }
        view.sheetClosed()
    }

    var days: [CalendarDay] { view.weeks.flatMap(\.days) }
    var best: Int? { days.compactMap(\.score).first }
    func day(_ date: String) -> CalendarDay? { days.first { $0.date == date } }
}

@MainActor func until(_ what: String, _ done: () -> Bool) async {
    for _ in 0..<100_000 {
        if done() { return }
        await Task.yield()
    }
    print("FAIL  swift: timed out waiting for \(what)")
    exit(1)
}

@main struct Tests {
    /// What a tap may launch, and what midnight Pacific does to it.
    @MainActor static func launches(_ check: (String, Bool) -> Void) async {
        let ranked = PlayLaunch(mode: .daily), practice = PlayLaunch(mode: .daily, unranked: true)

        // The first tile is ready at once, and flies when the screen is gone
        for (offer, flight) in [(DailyOffer.ranked, ranked), (.practice, practice)] {
            let s = await Screen.open()
            s.model.dailyOffer = offer
            await s.drawAndWait()
            s.tap("2026-12-19")
            check("today's \(offer) tile waits for the screen to close", s.view.dismissals == 1 && s.view.flown.isEmpty)
            s.view.screenClosed()
            s.view.screenClosed()
            check("today's \(offer) tile flies once, as it said", s.view.flown == [flight])
        }

        // Practice on screen past midnight, tapped again and again
        var s = await Screen.open()
        s.model.dailyOffer = .practice
        await s.drawAndWait()
        let closed = s.day("2026-12-19")!
        s.view.today = "2026-12-20"
        s.model.dailyOffer = .ranked
        s.view.tap(closed, shown: .practice)
        check("the first tap on a closed practice tile is refused and draws the new day", s.view.dismissals == 0 && s.view.drawnDay == "2026-12-20")
        s.draw()
        s.view.tap(closed, shown: .ranked)
        await s.settle()
        s.tap("2026-12-20")
        check("a repeat tap before the new tile is drawn is refused", s.day("2026-12-20")?.kind == .today && s.view.dismissals == 0)
        let start = Date()
        s.draw()
        await Task.yield()
        s.tap("2026-12-20")
        try? await Task.sleep(nanoseconds: 300_000_000)
        s.tap("2026-12-20")
        check("a repeat tap on the new ranked tile is refused", s.view.queued == nil && s.view.dismissals == 0 && Date().timeIntervalSince(start) < 0.95)
        await s.tile.value
        check("the new tile opens after a second", Date().timeIntervalSince(start) >= 0.95)
        s.tap("2026-12-20")
        s.view.screenClosed()
        check("then it launches the new patrol", s.view.flown == [ranked])

        // The offer changes under the finger, on the same day
        s = await Screen.open()
        s.model.dailyOffer = .practice
        await s.drawAndWait()
        s.model.dailyOffer = .ranked
        s.tap("2026-12-19")
        s.draw()
        await Task.yield()
        s.tap("2026-12-19")
        s.model.dailyOffer = .practice
        s.draw()
        await Task.yield()
        s.tap("2026-12-19")
        check("a changed offer is closed at first, also when it changes back", s.view.dismissals == 0)
        await s.tile.value
        s.view.shift(-1)
        await s.settle()
        await s.drawAndWait()
        s.view.shift(1)
        await s.settle()
        s.draw()
        s.tap("2026-12-19")
        s.view.screenClosed()
        check("another month and back leaves today's tile open", s.view.flown == [practice])

        // Midnight while the calendar closes
        s = await Screen.open()
        await s.drawAndWait()
        s.tap("2026-12-19")
        s.view.today = "2026-12-20"
        s.view.screenClosed()
        check("a tap for a patrol that closed on the way out launches nothing", s.view.dismissals == 1 && s.view.flown.isEmpty)

        // Crew rehearsal of tomorrow
        func crew() async -> Screen {
            let s = await Screen.open()
            s.model.serverTier = .admin
            s.model.isPremium = true
            await s.settle()
            await s.drawAndWait()
            return s
        }
        s = await crew()
        s.tap("2026-12-20")
        let rehearsal = s.view.detail
        check("a rehearsal day opens its sheet", rehearsal?.date == "2026-12-20" && rehearsal?.kind == .future && s.view.dismissals == 0)
        s.launchFromSheet(rehearsal!)
        s.view.screenClosed()
        check("a rehearsal flies its own date", s.view.flown == [PlayLaunch(mode: .daily, date: "2026-12-20")])

        s = await crew()
        s.view.today = "2026-12-20"
        s.launchFromSheet(rehearsal!)
        s.view.screenClosed()
        check("a rehearsal sheet left open until its day launches nothing", s.view.dismissals == 0 && s.view.flown.isEmpty && s.view.drawnDay == "2026-12-20")
        s = await crew()
        s.launchFromSheet(rehearsal!, midnightDuringClose: true)
        s.view.screenClosed()
        check("nor does one whose day starts while the sheet closes", s.view.dismissals == 0 && s.view.flown.isEmpty)
        s = await crew()
        s.launchFromSheet(rehearsal!)
        s.view.today = "2026-12-20"
        s.view.screenClosed()
        check("nor while the calendar closes", s.view.dismissals == 1 && s.view.flown.isEmpty)
        s = await crew()
        s.view.today = "2026-12-20"
        s.tap("2026-12-20")
        check("a rehearsal tile whose day has come opens no sheet", s.view.detail == nil && s.view.drawnDay == "2026-12-20")

        // Past patrols: as before, also over midnight
        s = await crew()
        for date in ["2026-12-01", "2026-12-10"] {
            s.tap(date)
            let day = s.view.detail!
            s.launchFromSheet(day, midnightDuringClose: true)
            s.view.screenClosed()
            check("a \(day.kind) patrol still flies as an archive over midnight", s.view.flown.last == PlayLaunch(mode: .daily, date: date))
            s.view.today = "2026-12-19"
        }
        s = await Screen.open()
        s.tap("2026-12-10")
        check("a free pilot still gets the Gold sheet for a past patrol", s.view.premium == .calendar && s.view.detail == nil)
    }

    @MainActor static func main() async {
        let api = APIClient.shared
        var failures = 0
        func check(_ name: String, _ ok: Bool) {
            print("\(ok ? "PASS" : "FAIL")  swift: \(name)")
            if !ok { failures += 1 }
        }

        // Normal screen
        let fresh = CalendarView(model: AppModel())
        check("opens on the current month", PatrolDate.dateString().hasPrefix(String(format: "%04d-%02d", fresh.year, fresh.month)))
        var s = await Screen.open()
        check("a month shows its scores and server labels", s.best == 12_000 && s.view.footnote.isEmpty && s.days.count == 19
            && s.day("2026-12-01")?.mutator == "STARFALL" && s.day("2026-12-19")?.mutator == "CLASSIC")
        let reads = api.reads
        await s.model.refresh()
        s.model.applyBridgeSession(token: "a", guestSecret: nil, dailyAttempts: nil)
        await s.settle()
        check("a refresh for the same session does not reload", api.reads == reads && s.best == 12_000)
        api.historyError = .offline
        s.view.shift(-1)
        await s.settle()
        check("a live failure keeps its message", s.view.footnote.hasPrefix("Couldn't reach") && s.day("2026-11-30") != nil && s.best == nil)

        for route in ["history", "labels"] {
            for error in [nil, APIError.offline] {
                let late = "\(route) \(error == nil ? "answer" : "error")"

                // December #1 is held, then November, then December again
                s = await Screen.open()
                s.view.shift(-1)
                await s.settle()
                api.hold(route, error)
                s.view.shift(1)
                s.update()
                await api.waitUntilParked()
                var old = s.load
                api.score = 7_000
                s.view.shift(-1)
                await s.settle()
                s.view.shift(1)
                await s.settle()
                api.release()
                await old.value
                check("late \(late) cannot replace the newer load of the same month", s.best == 7_000 && s.view.footnote.isEmpty)

                // The old request answers after the tap but before SwiftUI updates
                s = await Screen.open()
                s.view.shift(-1)
                api.hold(route, error)
                s.update()
                await api.waitUntilParked()
                old = s.load
                s.view.shift(-1)
                api.release()
                await old.value
                check("late \(late) stays out before SwiftUI cancels it", s.days.count == 19 && s.best == 12_000)
                await s.settle()
                check("then the month on screen loads after a late \(late)", s.day("2026-10-01")?.score == 12_000 && s.view.footnote.isEmpty)

                // Another account with the same callsign, mid-load. Its own load waits too.
                for early in [true, false] {
                    s = await Screen.open()
                    s.view.shift(-1)
                    api.hold(route, error)
                    s.update()
                    await api.waitUntilParked()
                    old = s.load
                    s.view.detail = s.day("2026-12-01")
                    api.score = 7_000
                    s.model.applyBridgeSession(token: "b", guestSecret: nil, dailyAttempts: nil)
                    await until("the new profile") { s.model.joinedAt != nil }
                    api.hold("history")
                    s.update()
                    await api.waitUntilParked(2)
                    check("same-callsign switch clears rows and detail at once (\(late))", s.view.weeks.isEmpty && s.view.detail == nil)
                    api.release(early ? 0 : 1)
                    await (early ? old : s.load).value
                    check("only the new pilot's answer fills the calendar (\(late))", s.view.weeks.isEmpty == early)
                    api.release()
                    await old.value
                    await s.load.value
                    check("same-callsign switch reloads (\(late) \(early ? "first" : "last"))",
                          s.best == 7_000 && s.view.footnote.isEmpty && s.model.callsign == "Nova")
                }

                // The session expires mid-load
                s = await Screen.open()
                api.hold(route, error)
                s.view.shift(-1)
                s.update()
                await api.waitUntilParked()
                old = s.load
                api.meError = .unauthorized
                await s.model.refresh()
                await s.settle()
                api.release()
                await old.value
                check("expiry reloads signed out (late \(late))", KeychainStore.token == nil && s.best == nil
                    && s.view.footnote.hasPrefix("Signed out") && s.day("2026-11-01")?.kind == .untracked)
            }
        }

        // Every way a session can change reaches the calendar
        let changes: [(String, @MainActor (AppModel) async -> Void)] = [
            ("sign-in", { try? await $0.signIn(callsign: "Nova", password: "") }),
            ("sign-out", { await $0.signOut() }),
            ("account deletion", { try? await $0.deleteAccount() }),
            ("a web sign-out", { $0.applyBridgeSignedOut() }),
        ]
        for (name, change) in changes {
            s = await Screen.open()
            s.view.detail = s.day("2026-12-01")
            api.score = 7_000
            await change(s.model)
            await s.settle()
            check("\(name) clears and reloads", s.view.detail == nil && s.best == (KeychainStore.token == nil ? nil : 7_000) && !s.days.isEmpty)
        }

        // Days before the new pilot joined follow the new profile, whenever it arrives
        s = await Screen.open()
        api.hold("me")
        s.model.applyBridgeSession(token: "b", guestSecret: nil, dailyAttempts: nil)
        await api.waitUntilParked()
        await s.settle()
        let before = s.day("2026-12-05")?.kind
        api.release()
        await until("the new profile") { s.model.joinedAt != nil }
        await s.settle()
        check("the join date belongs to the new pilot", before == .missed && s.day("2026-12-05")?.kind == .untracked && s.day("2026-12-11")?.kind == .missed)

        await launches(check)

        // QA deep link to a day
        s = await Screen.open()
        s.model.pendingQaDayDetail = true
        api.hold("history")
        s.view.shift(-1)
        s.update()
        await api.waitUntilParked()
        let old = s.load
        s.view.shift(1)
        s.update()
        api.release()
        await old.value
        await s.load.value
        check("a replaced load does not spend the QA day link", !s.model.pendingQaDayDetail && s.view.detail?.date == "2026-12-02")

        // The calendar is the first to hear that the session ended
        for kind in ["expired", "active", "offline"] {
            s = await Screen.open()
            var expired: [String] = []
            let bag = s.model.sessionExpired.sink { expired.append($0) }
            let (reads, profiles) = (api.reads, api.profiles)
            api.historyError = .unauthorized
            if kind == "expired" { api.meError = .unauthorized }
            if kind == "offline" { api.boardError = .offline }
            s.view.shift(-1)
            await s.settle()
            await s.settle()
            let signedOut = kind == "expired"
            check("a refused calendar asks for the profile once (\(kind))",
                  api.reads == reads + 1 && api.profiles == profiles + (kind == "offline" ? 0 : 1) && expired == (signedOut ? ["a"] : []))
            check(signedOut ? "an expired session opens the signed-out calendar" : "a refused calendar keeps the account (\(kind))",
                  s.model.isSignedIn == !signedOut && KeychainStore.token == (signedOut ? nil : "a")
                    && s.view.footnote.hasPrefix(signedOut ? "Signed out" : "Couldn't reach")
                    && s.day("2026-11-05")?.kind == (signedOut ? .untracked : .missed) && s.model.online == (kind != "offline"))
            bag.cancel()
        }

        // The profile answers after the pilot left the month
        s = await Screen.open()
        api.historyError = .unauthorized
        api.meError = .unauthorized
        api.hold("me")
        s.view.shift(-1)
        s.update()
        await api.waitUntilParked()
        var left = s.load
        api.historyError = nil
        s.view.shift(1)
        await s.settle()
        api.release()
        await left.value
        await s.settle()
        check("leaving the month does not lose a confirmed expiry",
              KeychainStore.token == nil && s.model.online && s.best == nil && s.view.footnote.hasPrefix("Signed out"))

        // Another pilot signs in before the old refusal, or before the profile confirms it
        for route in ["history", "me"] {
            s = await Screen.open()
            var expired = 0
            let bag = s.model.sessionExpired.sink { _ in expired += 1 }
            if route == "me" { api.historyError = .unauthorized }
            api.hold(route, .unauthorized)
            s.view.shift(-1)
            s.update()
            await api.waitUntilParked()
            left = s.load
            api.historyError = nil
            api.score = 7_000
            s.model.applyBridgeSession(token: "b", guestSecret: nil, dailyAttempts: nil)
            await until("the new profile") { s.model.joinedAt != nil }
            await s.settle()
            let profiles = api.profiles
            api.release()
            await left.value
            await s.settle()
            check("a late \(route) refusal keeps the new pilot", KeychainStore.token == "b" && s.model.isSignedIn && s.best == 7_000
                && s.view.footnote.isEmpty && expired == 0 && api.profiles == profiles)
            bag.cancel()
        }

        #if os(macOS)
        // The web shell: a refresh from its own report or from the foreground
        let signedOutEvent = "orion-native-session false"
        api.historyError = nil
        var shell = Shell()
        api.meError = .unauthorized
        await shell.model.refresh()
        check("a confirmed expiry signs the page out", shell.page.token == nil && shell.page.events == [signedOutEvent])
        await shell.model.refresh()
        check("later refreshes stay silent", shell.page.events.count == 1 && shell.expiries == 1)
        shell.model.applyBridgeSession(token: "a", guestSecret: nil, dailyAttempts: nil)
        await until("the second refusal") { shell.expiries == 2 }
        check("an old token returned by the page ends again without another event", KeychainStore.token == nil && shell.page.events.count == 1)

        shell = Shell()
        async let first: Void = shell.model.refresh()
        async let second: Void = shell.model.refresh()
        _ = await (first, second)
        check("two refusals at once send one event", shell.page.events == [signedOutEvent] && shell.expiries == 1)

        for kind in ["active", "board offline", "profile offline"] {
            shell = Shell()
            api.meError = kind == "profile offline" ? .offline : nil
            api.boardError = kind == "board offline" ? .offline : nil
            await shell.model.refresh()
            check("the page keeps the account (\(kind))", shell.page.token == "a" && KeychainStore.token == "a" && shell.model.isSignedIn
                && shell.page.events.isEmpty && shell.model.online == (kind == "active"))
        }
        api.meError = nil
        api.boardError = nil

        shell = Shell()
        shell.page.save("guest")
        api.meError = .unauthorized
        await shell.model.refresh()
        check("a guest saved in the page outlives the old expiry", shell.page.token == "guest" && shell.page.events.isEmpty && shell.expiries == 1)
        api.meError = nil
        shell.model.applyBridgeSession(token: "guest", guestSecret: nil, dailyAttempts: nil)
        await until("the guest profile") { shell.model.joinedAt != nil }
        check("then the app takes the guest", KeychainStore.token == "guest" && shell.model.isSignedIn)

        shell = Shell()
        api.hold("me", .unauthorized)
        let late = Task { await shell.model.refresh() }
        await api.waitUntilParked()
        shell.channel.settingsOpen = true
        try? await shell.model.signIn(callsign: "Nova", password: "")
        shell.closeSettings()
        api.release()
        await late.value
        check("a late refusal keeps the new pilot in the app and the page", KeychainStore.token == "b" && shell.page.token == "b"
            && shell.expiries == 0 && shell.page.events == ["orion-native-session true", "shellSettingsClosed"])

        shell = Shell()
        shell.channel.settingsOpen = true
        api.meError = .unauthorized
        await shell.model.refresh()
        let whileOpen = shell.page.events
        shell.closeSettings()
        check("an expiry behind Settings reaches the page once, on close", whileOpen.isEmpty && shell.expiries == 1
            && shell.page.token == nil && shell.page.events == [signedOutEvent, "shellSettingsClosed"])
        api.meError = nil

        shell = Shell()
        await shell.model.signOut()
        try? await shell.model.signIn(callsign: "Nova", password: "")
        try? await shell.model.deleteAccount()
        check("signing in, out or deleting is not an expiry", shell.expiries == 0)

        // iOS ends the page's process. PreferencesStore reads these registered values, nothing is written to disk.
        func attempts(_ used: Int) -> String { "{\"date\":\"\(PatrolDate.dateString())\",\"used\":\(used)}" }
        func used(_ page: Page) -> Int? {
            page["orion.dailyAttempts"].flatMap { try? JSONDecoder().decode(PreferencesStore.DailyAttempts.self, from: Data($0.utf8)).used }
        }
        func native(attempts n: Int) { UserDefaults.standard.register(defaults: ["orion.dailyAttempts": Data(attempts(n).utf8)]) }
        native(attempts: 1)

        // Cold launch: the Keychain still decides
        shell = Shell.launch(page: "old", secret: "s1", gold: true)
        shell.page["orion.settings"] = "{\"sound\":false}"
        shell.start()
        check("a cold launch starts from the app's session, secret and attempts", shell.page.account == "a"
            && shell.page["orion.guestSecret"] == "s1" && used(shell.page) == 1)
        check("a cold launch keeps the other page settings", shell.page["orion.settings"]?.contains("\"sound\":false") == true
            && shell.page["orion.settings"]?.contains("\"recordRuns\":false") == true)
        check("a cold launch has one address and one tier event", shell.page.loads.count == 1 && shell.page.events == ["orion-native-tier true"]
            && shell.page.query == ["shell": "1", "appv": "1.2", "sessions": "4", "goldPatrol": "1"])
        shell = Shell.launch(native: nil, page: "guest")
        shell.start()
        check("a cold launch without a native session leaves the page's own", shell.page.account == "guest")

        // The first launch after midnight: the page still has to archive the day it holds
        let ended = "{\"date\":\"2026-12-01\",\"used\":2,\"adopted\":1}"
        UserDefaults.standard.register(defaults: ["orion.dailyAttempts": Data("{\"date\":\"2026-12-01\",\"used\":1}".utf8)])
        shell = Shell.launch()
        shell.page["orion.dailyAttempts"] = ended
        shell.start()
        check("a cold launch with only an old native day leaves the page's day alone", shell.page["orion.dailyAttempts"] == ended)
        let budget = PreferencesStore.loadAttempts()
        check("the app itself still starts the new day empty", budget.date == PatrolDate.dateString() && budget.used == 0 && budget.best == nil)
        native(attempts: 0)
        shell = Shell.launch()
        shell.page["orion.dailyAttempts"] = attempts(2)
        shell.start()
        check("a native zero for today still replaces the page's count", used(shell.page) == 0)
        native(attempts: 1)

        // Recovery: the four values the launch script used to put back
        shell = Shell.launch(secret: "s1")
        shell.start()
        KeychainStore.token = "b"
        shell.closeSettings()
        shell.controller.motion.active = true
        shell.controller.motionGranted = true
        shell.end()
        shell.start()
        check("recovery releases the old tilt stream and resets its grant",
              !shell.controller.motion.active && !shell.controller.motionGranted)
        check("recovery keeps the account chosen in Settings", shell.page.account == "b" && shell.page.token == "b")

        shell = Shell.launch()
        shell.start()
        KeychainStore.token = nil
        shell.closeSettings()
        shell.end()
        shell.start()
        check("recovery does not bring back a signed-out account", shell.page.account == nil && shell.page.token == nil)

        shell = Shell.launch()
        shell.start()
        api.meError = .unauthorized
        await shell.model.refresh()
        api.meError = nil
        shell.end()
        shell.start()
        check("recovery does not bring back an expired account", shell.page.account == nil && shell.page.token == nil && shell.expiries == 1)

        shell = Shell.launch(secret: "s1")
        shell.start()
        shell.page.save("guest")
        shell.page["orion.guestSecret"] = "s2"
        shell.page["orion.dailyAttempts"] = attempts(3)
        shell.page["orion.settings"] = "{\"recordingMode\":true}"
        for _ in 0..<2 {
            shell.end()
            shell.start()
        }
        check("recovery keeps a guest the app has not heard of, twice", shell.page.account == "guest" && shell.page["orion.guestSecret"] == "s2")
        check("recovery keeps the attempts used in the page", used(shell.page) == 3)
        check("recovery keeps the page's settings", shell.page["orion.settings"] == "{\"recordingMode\":true}")
        check("recovery sends nothing the page did not miss", shell.page.events.isEmpty && KeychainStore.token == "a" && shell.page.loads.count == 3)

        // Native changes while the page is away
        for moment in ["before the page loads", "before the page listens"] {
            func away(_ shell: Shell, _ change: () async -> Void) async {
                shell.start()
                shell.end()
                if moment == "before the page listens" { shell.page.open() }
                await change()
                if moment == "before the page loads" { shell.page.open() }
                shell.page.listen()
                _ = shell.controller.handleShellMessage("shellReady", [:])
            }
            shell = Shell.launch()
            await away(shell) {
                KeychainStore.token = "b"
                shell.closeSettings()
            }
            check("a sign-in closed \(moment) reaches it once", shell.page.account == "b"
                && shell.page.events == ["orion-native-session true", "shellSettingsClosed"])

            shell = Shell.launch()
            await away(shell) {
                KeychainStore.token = nil
                shell.closeSettings()
            }
            check("a sign-out closed \(moment) reaches it once", shell.page.account == nil && shell.page.token == nil
                && shell.page.events == [signedOutEvent, "shellSettingsClosed"])

            shell = Shell.launch()
            await away(shell) {
                api.meError = .unauthorized
                await shell.model.refresh()
                api.meError = nil
            }
            check("an expiry confirmed \(moment) reaches it once", shell.page.account == nil && shell.page.token == nil
                && shell.page.events == [signedOutEvent])

            shell = Shell.launch()
            await away(shell) {
                shell.page.save("guest")
                api.meError = .unauthorized
                await shell.model.refresh()
                api.meError = nil
            }
            check("an old expiry confirmed \(moment) leaves a saved guest alone", shell.page.token == "guest" && shell.page.events.isEmpty)

            for gold in [true, false] {
                shell = Shell.launch(gold: !gold)
                await away(shell) { shell.gold(gold) }
                check("Gold \(gold ? "on" : "off") \(moment) reaches it once", shell.page.events == ["orion-native-tier \(gold)"])
            }
        }

        shell = Shell.launch()
        shell.start()
        shell.end()
        KeychainStore.token = "b"
        shell.closeSettings()
        shell.page.open()
        shell.end()
        shell.start()
        check("a second end before the page is back loses nothing", shell.page.account == "b" && shell.page.events.count == 2)
        shell.end()
        shell.start()
        check("a delivered change is not sent again", shell.page.account == "b" && shell.page.events.isEmpty)

        shell = Shell.launch()
        shell.start()
        shell.end()
        KeychainStore.token = "b"
        shell.closeSettings()
        shell.start("shellFallback")
        check("a page that reports the shell off still hears the change", shell.page.account == "b")

        // Gold in the address
        shell = Shell.launch(gold: true)
        shell.start()
        shell.gold(false)
        shell.end()
        check("an ended Gold is not in the recovery address", shell.page.query == ["shell": "1", "appv": "1.2", "sessions": "4"])
        shell.start()
        shell.gold(true)
        shell.end()
        check("a new Gold is in the recovery address", shell.page.query["goldPatrol"] == "1" && shell.page.loads.last == shell.page.loads.first)

        // The process ends before the first page has started: it still needs the app's values, as they are now
        shell = Shell.launch(secret: "s1")
        shell.end()
        shell.start()
        check("a first page that never ran still gets the app's session", shell.page.account == "a" && shell.page["orion.guestSecret"] == "s1" && used(shell.page) == 1)
        shell = Shell.launch()
        shell.page.open()
        api.meError = .unauthorized
        await shell.model.refresh()
        api.meError = nil
        shell.end()
        shell.start()
        check("an expiry during the first start is not undone", shell.page.account == nil && shell.page.token == nil)

        // The single-run page has no recovery and keeps its own start
        let run = PlayWebController(), runPage = Page("old")
        KeychainStore.token = "a"
        run.webView = runPage
        run.mode = .daily
        run.patrolDate = "2026-12-01"
        run.unranked = true
        run.goldPatrol = true
        run.appModel = AppModel()
        run.viewDidLoad()
        runPage.open()
        runPage.listen()
        check("a single run starts as before", runPage.account == "a" && used(runPage) == 1 && runPage.configuration.userContentController.installed.count == 1
            && runPage.loads == ["capacitor://localhost/index.html?nativePlay=daily&date=2026-12-01&unranked=1&goldPatrol=1"])
        runPage.end()
        run.webViewWebContentProcessDidTerminate(runPage)
        check("a single run is not reloaded", runPage.loads.count == 1 && runPage.configuration.userContentController.installed.count == 1 && run.goldPatrol)
        #else
        print("SKIP  Swift shell bridge checks require Combine and JavaScriptCore on macOS")
        #endif

        exit(failures == 0 ? 0 : 1)
    }
}
