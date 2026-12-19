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
// LIFT launch
// LIFT calendar-models

enum AccountTier: String { case free, premium, admin }

@MainActor enum KeychainStore {
    static var token: String?
    static var guestSecret: String?
    static func clearSession() { token = nil; guestSecret = nil }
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
    let sessionExpired = PassthroughSubject<String, Never>()
    #else
    let sessionExpired = ExpiryObserver()
    #endif
    func syncAttempts() {}
    func refreshOverlayLabels() {}
    // LIFT session
}

#if os(macOS)
/// The page in the shell. It runs the scripts the app sends over a small storage and event log.
@MainActor final class Page {
    private let js = JSContext()!
    init(_ token: String) {
        js.evaluateScript("""
        var items = {'orion.session': '\(token)'}, log = [];
        var localStorage = {
          getItem: function(k) { return k in items ? items[k] : null; },
          setItem: function(k, v) { items[k] = String(v); },
          removeItem: function(k) { delete items[k]; }
        };
        function Event(type) { this.type = type; }
        function CustomEvent(type, o) { this.type = type; this.detail = o.detail; }
        var window = { dispatchEvent: function(e) { log.push(e.detail ? e.type + ' ' + e.detail.signedIn : e.type); } };
        """)
    }
    func evaluateJavaScript(_ script: String, completionHandler: Any?) { js.evaluateScript(script) }
    func save(_ token: String) { js.evaluateScript("localStorage.setItem('orion.session', '\(token)')") }
    var token: String? { js.evaluateScript("items['orion.session'] || ''").toString().flatMap { $0.isEmpty ? nil : $0 } }
    var events: [String] { js.evaluateScript("log").toArray() as? [String] ?? [] }
}

@MainActor final class PlayWebController {
    var webView: Page?
    var presentedViewController: AnyObject?
    // LIFT bridge
}

@MainActor
// LIFT channel

/// The shell on screen. The TypeScript half pins the same wiring in RootView.
@MainActor final class Shell {
    let model = AppModel(), channel = ShellChannel(), controller = PlayWebController(), page = Page("a")
    private(set) var expiries = 0
    private var bag: AnyCancellable?

    init() {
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
}

#endif

@MainActor struct CalendarView {
    let model: AppModel
    let today = "2026-12-19"
    // LIFT calendar-state
    @State var queuedAfterSheet: PlayLaunch?
    // LIFT calendar-request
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
        #else
        print("SKIP  Swift shell bridge checks require Combine and JavaScriptCore on macOS")
        #endif

        exit(failures == 0 ? 0 : 1)
    }
}
