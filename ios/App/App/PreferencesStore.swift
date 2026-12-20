import Foundation

enum PreferencesStore {
    private static let defaults = UserDefaults.standard
    private static let sessionCountKey = "orion.nativeSessions"
    private static let dailyNotifKey = "orion.notifDaily"
    private static let streakNotifKey = "orion.notifStreak"
    private static let attemptsKey = "orion.dailyAttempts"
    private static let recordRunsKey = "orion.recordRuns"
    private static let recordingModeKey = "orion.recordingMode"
    private static let localPremiumUntilKey = "orion.premiumUntil"
    private static let localPremiumProductKey = "orion.premiumProduct"
    private static let previewTierKey = "orion.previewTier"
    private static let reviewAskedVersionKey = "orion.review.askedVersion"
    private static let reviewLogKey = "orion.review.log"
    private static let forceShellKey = "orion.shell.force"

    static var sessionCount: Int {
        get { defaults.integer(forKey: sessionCountKey) }
        set { defaults.set(newValue, forKey: sessionCountKey) }
    }

    static var dailyNotification: Bool {
        get {
            if defaults.object(forKey: dailyNotifKey) == nil { return true }
            return defaults.bool(forKey: dailyNotifKey)
        }
        set { defaults.set(newValue, forKey: dailyNotifKey) }
    }

    static var streakAtRisk: Bool {
        get { defaults.bool(forKey: streakNotifKey) }
        set { defaults.set(newValue, forKey: streakNotifKey) }
    }

    struct DailyAttempts: Codable {
        var date: String
        var used: Int
        var best: Best?
        /// Pilot this count belongs to (written by the web). Dropping it here made the next
        /// page load treat another pilot's attempts as this pilot's own.
        var owner: String?
        /// That pilot's account creation time (ms), also written by the web.
        var ownerSince: Double?
        /// Attempts of this day the server never heard of (written by the web). Dropping it here
        /// could leave both Home and the reloaded game offering an extra ranked attempt.
        var quits: Int?
        struct Best: Codable {
            var score: Int
            var time: Double
            var maxMultiplier: Double
            var rank: Int?
            var attempt: Int
        }
    }

    /// The app's own record for `today`, or nil when it has none (missing, unreadable or another day).
    static func storedAttempts(today: String = PatrolDate.dateString()) -> DailyAttempts? {
        guard let data = defaults.data(forKey: attemptsKey),
              let parsed = try? JSONDecoder().decode(DailyAttempts.self, from: data),
              parsed.date == today
        else { return nil }
        return parsed
    }

    static func loadAttempts(today: String = PatrolDate.dateString()) -> DailyAttempts {
        storedAttempts(today: today) ?? DailyAttempts(date: today, used: 0, best: nil)
    }

    static func saveAttempts(_ state: DailyAttempts) {
        if let data = try? JSONEncoder().encode(state) {
            defaults.set(data, forKey: attemptsKey)
        }
    }

    static var recordRuns: Bool {
        get { defaults.bool(forKey: recordRunsKey) }
        set { defaults.set(newValue, forKey: recordRunsKey) }
    }

    static var recordingMode: Bool {
        get { defaults.bool(forKey: recordingModeKey) }
        set { defaults.set(newValue, forKey: recordingModeKey) }
    }

    static var localPremiumUntil: TimeInterval {
        get { defaults.double(forKey: localPremiumUntilKey) }
        set { defaults.set(newValue, forKey: localPremiumUntilKey) }
    }

    static var localPremiumProduct: String? {
        get { defaults.string(forKey: localPremiumProductKey) }
        set { defaults.set(newValue, forKey: localPremiumProductKey) }
    }

    static var localPremiumActive: Bool {
        localPremiumUntil > Date().timeIntervalSince1970
    }

    /// CREW QA only. Reset to CREW on every launch. Never a public API.
    static var previewTier: AccountTier {
        get {
            guard let raw = defaults.string(forKey: previewTierKey),
                  let t = AccountTier(rawValue: raw)
            else { return .admin }
            return t
        }
        set { defaults.set(newValue.rawValue, forKey: previewTierKey) }
    }

    /// Crew only: boots the web shell even while the `app.shell` row is off.
    static var forceShell: Bool {
        get { defaults.bool(forKey: forceShellKey) }
        set { defaults.set(newValue, forKey: forceShellKey) }
    }

    /// App version (CFBundleShortVersionString) the review prompt was last asked for.
    static var reviewAskedVersion: String? {
        get { defaults.string(forKey: reviewAskedVersionKey) }
        set { defaults.set(newValue, forKey: reviewAskedVersionKey) }
    }

    static let reviewLogLimit = 10

    /// Newest first, capped at `reviewLogLimit`. Shown in Settings > Crew tools.
    static var reviewLog: [String] {
        defaults.stringArray(forKey: reviewLogKey) ?? []
    }

    static func appendReviewLog(_ line: String) {
        var log = reviewLog
        log.insert(line, at: 0)
        if log.count > reviewLogLimit { log = Array(log.prefix(reviewLogLimit)) }
        defaults.set(log, forKey: reviewLogKey)
    }

    static func resetPreviewTierToCrew() {
        previewTier = .admin
    }

    static func applyWebAttemptsJSON(_ raw: String?) {
        guard let raw, let data = raw.data(using: .utf8),
              let parsed = try? JSONDecoder().decode(DailyAttempts.self, from: data)
        else { return }
        saveAttempts(parsed)
    }

    private static func patrolCompleteKey(today: String) -> String {
        "patrolCompleteShown:\(today)"
    }

    static func hasShownPatrolComplete(today: String = PatrolDate.dateString()) -> Bool {
        defaults.bool(forKey: patrolCompleteKey(today: today))
    }

    static func markPatrolCompleteShown(today: String = PatrolDate.dateString()) {
        defaults.set(true, forKey: patrolCompleteKey(today: today))
    }

    /// True if the PATROL COMPLETE sheet should fire now. Marks the day as shown.
    static func consumePatrolCompletePopup(
        attemptsLeft: Int,
        today: String = PatrolDate.dateString()
    ) -> Bool {
        guard attemptsLeft == 0, !hasShownPatrolComplete(today: today) else { return false }
        markPatrolCompleteShown(today: today)
        return true
    }
}
