import Combine
import Foundation
import SwiftUI

enum PremiumContext: String, Identifiable {
    case calendar
    case analytics
    case squadrons
    case generic

    var id: String { rawValue }

    /// Maps web paywall source strings to a native context, falling back safely to `.generic`.
    static func fromBridge(_ raw: String?) -> PremiumContext {
        guard let raw else { return .generic }
        if let direct = PremiumContext(rawValue: raw) { return direct }
        switch raw {
        case "calendar_unlock", "archive_day": return .calendar
        case "wingmates": return .squadrons
        default: return .generic
        }
    }

    /// `unlimitedDaily`: Gold has unlimited ranked runs today (`daily.fairness` known off).
    func subhead(unlimitedDaily: Bool) -> String {
        if !unlimitedDaily && self != .analytics { return "Every past patrol, plus your full history." }
        switch self {
        case .calendar: return "Unlimited Daily runs today, plus every past patrol."
        case .analytics: return "See your whole record, not just today."
        case .squadrons: return "Unlimited Daily runs, plus your full history."
        case .generic: return "Unlimited Daily runs today, plus every past patrol."
        }
    }
}

struct PlayLaunch: Identifiable, Equatable {
    var mode: PlayMode
    var date: String? = nil
    /// Practice on today's patrol after the ranked cap. The game page refuses it when not
    /// eligible; it never turns into a ranked run.
    var unranked = false

    var id: String { "\(mode.rawValue)-\(date ?? "today")\(unranked ? "-unranked" : "")" }
}

@MainActor
final class AppModel: ObservableObject {
    @Published var callsign: String? {
        didSet { if callsign != oldValue { serverDaily = nil } }
    }
    @Published var board: DailyBoard?
    @Published var online = true
    @Published var attemptsLeft = 3
    @Published var lastError: String?
    @Published var lastResult: GameResult?
    @Published var isSignedIn = false
    @Published var pendingPlay: PlayMode?
    @Published var pendingPlayDate: String?
    @Published var pendingSettings = false
    @Published var pendingScrollCrew = false
    /// Web shell asked for Settings at the PILOT section (sign in / account).
    @Published var pendingScrollPilot = false
    /// Account UUID for StoreKit `.appAccountToken`; nil while signed out.
    @Published var appAccountToken: UUID?
    @Published var pendingBoard = false
    @Published var pendingGameOver = false
    @Published var pendingGameOverArchive = false
    @Published var pendingShare = false
    @Published var pendingCalendar = false
    @Published var pendingQaDayDetail = false
    /// QA: after the day sheet opens, auto-tap its launch button (sheet dismiss, pop, play cover sequencing).
    @Published var pendingQaDayLaunch = false
    @Published var pendingPremium: PremiumContext?
    @Published var pendingFeedback = false
    @Published var pendingWingmates = false
    @Published var pendingAnalytics = false
    @Published var serverTier: AccountTier = .free
    /// "stripe" for a web subscription; nil for Apple-purchased or manually-granted premium.
    @Published var premiumSource: String?
    @Published var pendingFriends = 0
    @Published var joinedAt: Date?
    /// Counts session changes so an open screen can drop the last pilot's rows and reload.
    /// Memory only, and never derived from the token.
    @Published private(set) var sessionEpoch = 0
    /// The token `/api/me` just refused, sent once its account is cleared. A sign-in, a
    /// sign-out or a failed connection never sends. An event, so the token is not kept.
    let sessionExpired = PassthroughSubject<String, Never>()
    /// This guest's session was reopened and `/api/me` accepts it: the mark of the refused one it replaced. Sent on
    /// every refresh, as the page can sign itself out after the first.
    let sessionReopened = PassthroughSubject<String, Never>()
    @Published var clipInbox = false
    @Published var premiumToast = false
    @Published var qaPremium = false
    @Published var qaCrew = false
    @Published var previewOverride: AccountTier = .admin
    @Published var store = StoreKitManager()
    /// Bumped when the `mutators.overlay` rows arrive so views re-read `MutatorCatalog`.
    @Published var mutatorEpoch = 0
    /// `daily.fairness` rows from `/api/config`; nil until it answered.
    @Published private(set) var fairnessRows: [DailyFairnessRow]?
    /// Today's count for the signed-in pilot, from `/api/me`.
    private var serverDaily: ServerDailyAttempts?
    /// Account creation time (ms) from the same answer as `serverDaily`.
    private var serverDailySince: Double?

    init() {
        PreferencesStore.resetPreviewTierToCrew()
        previewOverride = .admin
        #if DEBUG
        let args = ProcessInfo.processInfo.arguments
        if args.contains("-QACrew") { qaCrew = true }
        if args.contains("-QAPremium") { qaPremium = true }
        if args.contains("-QAPreviewFree") {
            qaCrew = true
            previewOverride = .free
            PreferencesStore.previewTier = .free
        }
        #endif
    }

    var mutators: [MutatorLine] { MutatorCatalog.today() }
    /// The board only while it is today's: after midnight Pacific the last one fetched is the closed patrol's.
    var todaysBoard: DailyBoard? { board?.date == PatrolDate.dateString() ? board : nil }
    var topEntry: DailyBoardEntry? { todaysBoard?.entries.first }
    var myBest: Int? { todaysBoard?.me?.best }
    var myRank: Int? { todaysBoard?.me?.rank }
    /// Today's best of the pilot on this phone, nil when none is proven theirs.
    var dayBest: DayBest? {
        let today = PatrolDate.dateString()
        return DailyFairness.best(
            local: PreferencesStore.storedAttempts(today: today), server: serverDaily,
            signedIn: isSignedIn, accountSince: serverDailySince, date: today
        )
    }

    var isRealCrew: Bool { serverTier == .admin || clipInbox || qaCrew }

    var tier: AccountTier {
        if isRealCrew { return previewOverride }
        if serverTier == .premium || store.entitlementActive || PreferencesStore.localPremiumActive || qaPremium {
            return .premium
        }
        return .free
    }

    /// Signed out, premium only because this Apple ID holds the subscription.
    var premiumViaAppleID: Bool {
        !isSignedIn && tier == .premium && store.entitlementActive
    }

    var isPremium: Bool { tier == .premium || tier == .admin }
    var isAdmin: Bool { tier == .admin }

    var rankedAllowance: RankedAllowance {
        DailyFairness.allowance(fairnessRows, date: PatrolDate.dateString(), gold: isPremium)
    }
    /// True only when the switch is known to leave Gold uncapped: gates every "unlimited" line.
    var goldRankedUnlimited: Bool {
        DailyFairness.allowance(fairnessRows, date: PatrolDate.dateString(), gold: true) == .unlimited
    }
    /// What today's launch button offers right now, read from the stored count.
    var dailyOffer: DailyOffer {
        DailyFairness.offer(fairnessRows, date: PatrolDate.dateString(), gold: isPremium, used: attemptsUsed)
    }
    var practiceOpen: Bool { dailyOffer == .practice }

    private var attemptsUsed: Int {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-QAPatrolComplete") { return 10 }
        #endif
        let today = PatrolDate.dateString()
        let local = PreferencesStore.loadAttempts(today: today)
        return DailyFairness.used(
            local: local.used, owner: local.owner, ownerSince: local.ownerSince,
            server: serverDaily, callsign: callsign, accountSince: serverDailySince, date: today, quits: local.quits
        )
    }

    /// Recomputes `attemptsLeft` for the current patrol day, rules and pilot.
    func syncAttempts() {
        let cap = DailyFairness.resolve(fairnessRows, date: PatrolDate.dateString())?.cap ?? DailyFairness.defaultCap
        attemptsLeft = max(0, cap - attemptsUsed)
    }

    func cyclePreviewTier() {
        guard isRealCrew else { return }
        switch previewOverride {
        case .free: previewOverride = .premium
        case .premium: previewOverride = .admin
        case .admin: previewOverride = .free
        }
        PreferencesStore.previewTier = previewOverride
    }

    private var overlayTask: Task<Void, Never>?
    private var overlayGeneration = 0

    /// Overlay Daily Mutator labels and the ranked cap follow their switches (same
    /// /api/config the web canvas reads). Fire and forget so the board never waits
    /// on it. A failed, slow or superseded fetch leaves the current rows (bundled
    /// legacy labels at first) in place; only the newest refresh may apply.
    private func refreshOverlayLabels() {
        overlayTask?.cancel()
        overlayGeneration += 1
        let generation = overlayGeneration
        overlayTask = Task { @MainActor [weak self] in
            guard let cfg = try? await APIClient.shared.overlayConfig() else { return }
            guard let self, !Task.isCancelled, generation == self.overlayGeneration else { return }
            MutatorCatalog.overlayRows = cfg.rows
            self.mutatorEpoch += 1
            if let rows = cfg.fairnessRows { self.fairnessRows = rows }
            self.syncAttempts()
        }
    }

    /// Every session change calls this in the same main actor step as the token write.
    private func clearPilotBoard() {
        board?.me = nil
        serverDaily = nil
        serverDailySince = nil
        joinedAt = nil
        sessionEpoch += 1
    }

    /// The reopening in flight, shared by refreshes that run together.
    private var reopening: Task<Bool, Never>?

    /// True once the guest whose session has ended is signed in again. One that joins a reopening in flight gets
    /// false: the token tells it how that went.
    private func reopenGuest() async -> Bool {
        guard KeychainStore.guestPilot?.names(KeychainStore.token) == true else { return false }
        if let reopening {
            _ = await reopening.value
            return false
        }
        // Its own task: leaving a screen must not turn the answer into a failure.
        let task = Task { await askToReopen() }
        reopening = task
        defer { reopening = nil }
        return await task.value
    }

    /// Only a guest that `/api/me` named for this very session, with the secret still here. The server checks that the
    /// two belong together. Only a clear no is final (409, or a new pilot): after any other
    /// failure the note stays for the next refresh. So also after a 400, the server's answer to an error of its own.
    private func askToReopen() async -> Bool {
        let session = KeychainStore.token
        guard let guest = KeychainStore.guestPilot, guest.names(session),
              let secret = KeychainStore.guestSecret, !secret.isEmpty else { return false }
        do {
            let r = try await APIClient.shared.reopenGuest(callsign: guest.callsign, secret: secret)
            // A sign-in, sign-out or deletion made meanwhile stands.
            guard KeychainStore.token == session, KeychainStore.guestPilot == guest else { return false }
            guard r.existing == true else {
                KeychainStore.guestPilot = nil
                return false
            }
            guard !r.token.isEmpty, !r.user.callsign.isEmpty else { return false }
            clearPilotBoard()
            KeychainStore.token = r.token
            KeychainStore.guestPilot = GuestPilot(
                callsign: r.user.callsign, session: GuestPilot.mark(r.token), refused: guest.session ?? guest.refused
            )
            callsign = r.user.callsign
            isSignedIn = true
            return true
        } catch APIError.server(_, let status) where status == 409 {
            if KeychainStore.guestPilot == guest { KeychainStore.guestPilot = nil }
        } catch {}
        return false
    }

    /// `/api/me` says whether this session is a guest's. Anyone else's leaves no note.
    private func noteGuest(_ me: MeResponse, session: String) {
        let held = KeychainStore.guestPilot
        let refused = held?.names(session) == true ? held?.refused : nil
        let guest = me.guest == true
            ? GuestPilot(callsign: me.user.callsign, session: GuestPilot.mark(session), refused: refused) : nil
        if guest != held { KeychainStore.guestPilot = guest }
        if guest != nil, let refused { sessionReopened.send(refused) }
    }

    func refresh() async { await refresh(mayReopen: true) }

    private func refresh(mayReopen: Bool) async {
        syncAttempts()
        let session = KeychainStore.token
        isSignedIn = session != nil
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-QAPremium") {
            qaPremium = true
        }
        #endif
        refreshOverlayLabels()
        do {
            let nextBoard = try await APIClient.shared.dailyBoard()
            guard KeychainStore.token == session else { return }
            board = nextBoard
            online = true
            lastError = nil
            if let session {
                do {
                    let me = try await APIClient.shared.me()
                    guard KeychainStore.token == session else { return }
                    noteGuest(me, session: session)
                    callsign = me.user.callsign
                    serverDaily = me.dailyToday
                    serverDailySince = me.joinedAt
                    syncAttempts()
                    isSignedIn = true
                    pendingFriends = me.pendingFriends ?? 0
                    clipInbox = me.clipInbox ?? false
                    if let raw = me.tier, let t = AccountTier(rawValue: raw) {
                        serverTier = t
                    } else {
                        serverTier = clipInbox ? .admin : .free
                    }
                    premiumSource = me.premiumSource
                    appAccountToken = me.appAccountToken.flatMap { UUID(uuidString: $0) }
                    if let ms = me.joinedAt {
                        joinedAt = Date(timeIntervalSince1970: ms / (ms > 10_000_000_000 ? 1000 : 1))
                    }
                } catch APIError.unauthorized {
                    guard KeychainStore.token == session else { return }
                    if mayReopen, await reopenGuest() { return await refresh(mayReopen: false) }
                    guard KeychainStore.token == session else { return }
                    if let guest = KeychainStore.guestPilot {
                        KeychainStore.guestPilot = guest.names(session)
                            ? GuestPilot(callsign: guest.callsign, session: nil, refused: guest.session) : nil
                    }
                    KeychainStore.token = nil
                    clearPilotBoard()
                    callsign = nil
                    isSignedIn = false
                    serverTier = .free
                    clipInbox = false
                    pendingFriends = 0
                    premiumSource = nil
                    appAccountToken = nil
                    sessionExpired.send(session)
                }
            } else {
                if mayReopen, await reopenGuest() { return await refresh(mayReopen: false) }
                guard KeychainStore.token == session else { return }
                serverTier = .free
                clipInbox = false
                pendingFriends = 0
                premiumSource = nil
                appAccountToken = nil
            }
        } catch APIError.offline {
            guard KeychainStore.token == session else { return }
            online = false
            lastError = "Can't reach patrol command. Training Ground is open offline."
        } catch {
            guard KeychainStore.token == session else { return }
            lastError = error.localizedDescription
        }
        await store.refresh()
    }

    func signIn(callsign: String, password: String) async throws {
        let r = try await APIClient.shared.login(callsign: callsign, password: password)
        applyLogin(r)
        await refresh()
    }

    func signInWithGoogle(idToken: String) async throws {
        let r = try await APIClient.shared.googleSignIn(idToken: idToken, country: guessCountry())
        applyLogin(r)
        await refresh()
    }

    func signInWithApple(identityToken: String, name: String?) async throws {
        let r = try await APIClient.shared.appleSignIn(
            identityToken: identityToken,
            name: name,
            country: guessCountry()
        )
        applyLogin(r)
        await refresh()
    }

    private func applyLogin(_ r: LoginResponse) {
        clearPilotBoard()
        KeychainStore.guestPilot = nil
        KeychainStore.token = r.token
        callsign = r.user.callsign
        isSignedIn = true
    }

    private func guessCountry() -> String {
        Locale.current.region?.identifier ?? ""
    }

    func signOut() async {
        // Before the wait, so that nothing reopens the guest who leaves, and after it, as a refresh can note them again.
        KeychainStore.guestPilot = nil
        await APIClient.shared.logout()
        KeychainStore.guestPilot = nil
        KeychainStore.token = nil
        clearPilotBoard()
        callsign = nil
        isSignedIn = false
        serverTier = .free
        clipInbox = false
        pendingFriends = 0
        premiumSource = nil
        appAccountToken = nil
        await refresh()
    }

    func deleteAccount() async throws {
        try await APIClient.shared.deleteAccount()
        KeychainStore.clearSession()
        clearPilotBoard()
        callsign = nil
        isSignedIn = false
        serverTier = .free
        clipInbox = false
        premiumSource = nil
        appAccountToken = nil
        await refresh()
    }

    /// The web shell reported the session gone (expired or invalid token).
    func applyBridgeSignedOut() {
        KeychainStore.token = nil
        clearPilotBoard()
        callsign = nil
        isSignedIn = false
        serverTier = .free
        clipInbox = false
        pendingFriends = 0
        premiumSource = nil
        appAccountToken = nil
    }

    var appVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
    }

    /// Native hard guard under the web review policy: one ask per app version, never
    /// over a sheet, mid-run or while inactive. Every decision lands in the crew review log.
    func approveReview(reason: String, busy: Bool, sceneActive: Bool) -> Bool {
        let version = appVersion
        var blocker: String?
        if PreferencesStore.reviewAskedVersion == version {
            blocker = "already asked for \(version)"
        } else if busy {
            blocker = "sheet open or run active"
        } else if !sceneActive {
            blocker = "app not active"
        }
        if let blocker {
            PreferencesStore.appendReviewLog("blocked: \(blocker) (\(reason))")
            return false
        }
        PreferencesStore.reviewAskedVersion = version
        PreferencesStore.appendReviewLog("asked: \(reason)")
        return true
    }

    func applyBridgeSession(token: String?, guestSecret: String?, dailyAttempts: String?) {
        let previous = KeychainStore.token
        // A page can still hold the session its guest was reopened from: never back to that one.
        if let token, !token.isEmpty, GuestPilot.mark(token) != KeychainStore.guestPilot?.refused { KeychainStore.token = token }
        if let guestSecret, !guestSecret.isEmpty { KeychainStore.guestSecret = guestSecret }
        PreferencesStore.applyWebAttemptsJSON(dailyAttempts)
        // The next account can have the same callsign, so `callsign` alone would keep this count.
        if KeychainStore.token != previous { clearPilotBoard() }
        syncAttempts()
        isSignedIn = KeychainStore.token != nil
        if KeychainStore.token != previous {
            KeychainStore.guestPilot = nil // the last session's: `/api/me` notes this one
            // Account changed under us: never keep the old account's purchase token.
            appAccountToken = nil
            Task { await refresh() }
        }
    }

    /// The web shell saved one more quit on today's record (Main menu on a ranked flight): Home counts it now.
    /// Only for the session it was sent under, the signed-in pilot's verified account and its existing day, with
    /// exactly one more quit and at most one more spend. Anything else, stale or malformed, writes nothing.
    func applyShellQuit(_ body: [String: Any], epoch: Int) {
        struct Quit: Decodable {
            let type: String
            let date: String
            let ownerSince: Double
            let used: Int
            let quits: Int
        }
        // Strict types: a boolean, a fraction or a numeric string fails to decode.
        func valid(used: Int, quits: Int) -> Bool { 0 <= quits && quits <= used && used <= 9_007_199_254_740_991 }
        let today = PatrolDate.dateString()
        guard epoch == sessionEpoch, isSignedIn, let name = callsign, !name.isEmpty,
              let since = serverDailySince, since.isFinite, since > 0, serverDaily?.date == today,
              JSONSerialization.isValidJSONObject(body),
              let data = try? JSONSerialization.data(withJSONObject: body),
              let quit = try? JSONDecoder().decode(Quit.self, from: data),
              quit.type == "dailyQuit", quit.date == today, quit.ownerSince == since,
              var day = PreferencesStore.storedAttempts(today: today), day.date == today,
              let owner = day.owner, !owner.isEmpty, day.ownerSince == since
        else { return }
        let quits = day.quits ?? 0
        guard valid(used: day.used, quits: quits), valid(used: quit.used, quits: quit.quits),
              quit.quits == quits + 1, quit.used == day.used || quit.used == day.used + 1
        else { return }
        day.used = quit.used
        day.quits = quit.quits
        PreferencesStore.saveAttempts(day)
        syncAttempts()
    }

    func showPremiumToast() {
        premiumToast = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.4) { [weak self] in
            self?.premiumToast = false
        }
    }
}

struct GameResult: Equatable {
    var mode: PlayMode
    var score: Int
    var timeSurvived: Double
    var kills: Int
    var medal: String?
    var sharePng: Data?
    var callsign: String?
    var clipData: Data? = nil
    var clipBasename: String? = nil
    var clipSidecar: String? = nil
    var clipExt: String? = nil
    var patrolDate: String? = nil
    /// Website share block (Patrol #, mutators, time, pts, peak, rank, medal). Daily runs only.
    var shareText: String? = nil
}

enum PlayMode: String {
    case daily
    case training
}
