import Foundation

/// One `daily.fairness` switch row from `/api/config`. Booleans count only when they
/// are literally true, as on the web (`=== true`).
struct DailyFairnessRow: Decodable {
    var id: Int
    var from: String
    var enabled: Bool
    var rankedAttempts: Double?
    var unrankedAfterCap: Bool
    var enforceForGold: Bool

    private enum CodingKeys: String, CodingKey { case id, from, enabled, params }
    private enum ParamKeys: String, CodingKey { case rankedAttempts, unrankedAfterCap, enforceForGold }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int.self, forKey: .id)
        from = try c.decode(String.self, forKey: .from)
        enabled = try c.decode(Bool.self, forKey: .enabled)
        let p = try c.nestedContainer(keyedBy: ParamKeys.self, forKey: .params)
        rankedAttempts = try? p.decode(Double.self, forKey: .rankedAttempts)
        unrankedAfterCap = (try? p.decode(Bool.self, forKey: .unrankedAfterCap)) ?? false
        enforceForGold = (try? p.decode(Bool.self, forKey: .enforceForGold)) ?? false
    }
}

/// Today's Daily runs as the server counts them (`/api/me` `dailyToday`).
struct ServerDailyAttempts: Codable {
    var date: String?
    /// The higher of the scores filed and the callsign's attempt ledger.
    var used: Int?
    /// Scores actually filed by this account. Absent from older servers.
    var filed: Int?
    /// The account's best filed score of that day, 0 when none.
    var best: Int? = nil
}

/// The pilot's best of one patrol day, and who vouches for it.
struct DayBest: Equatable {
    enum Scope {
        /// The server has it filed for this account.
        case board
        /// A signed-in pilot's best that only this phone knows of so far.
        case unconfirmed
        /// A guest's, kept on this phone alone.
        case device
    }

    var score: Int
    /// 1-based run that flew it. Nil when this phone does not know.
    var run: Int?
    var scope: Scope
}

/// What Home may offer for today's patrol.
enum DailyOffer: String {
    case ranked
    case practice
    case locked
}

/// Ranked runs a pilot gets today. `unknown` = Gold before `/api/config` answered: the
/// launch stays open (the game decides), but Home promises nothing.
enum RankedAllowance: Equatable {
    case capped(Int)
    case unlimited
    case unknown
}

/// The active `daily.fairness` rules for a patrol date. Same rules as `todayFairness`,
/// `rankedDailyCap`, `unlimitedDailyRuns` and `unrankedDailyUnlocked` in src/main.ts
/// (pinned by scripts/test-native-practice.ts). Only decides what Home shows: the game
/// page checks again before every launch.
struct DailyFairness {
    static let defaultCap = 3

    var cap: Int
    var unrankedAfterCap: Bool
    var enforceForGold: Bool

    /// Newest row on or before the date (ties: higher id). Nil = switch off or no row.
    static func resolve(_ rows: [DailyFairnessRow]?, date: String) -> DailyFairness? {
        let live = (rows ?? []).filter { $0.from <= date }
        guard let row = live.max(by: { ($0.from, $0.id) < ($1.from, $1.id) }), row.enabled else { return nil }
        let raw = row.rankedAttempts ?? Double(defaultCap)
        return DailyFairness(
            cap: Int(min(10, max(3, raw.rounded(.down)))),
            unrankedAfterCap: row.unrankedAfterCap,
            enforceForGold: row.enforceForGold
        )
    }

    static func allowance(_ rows: [DailyFairnessRow]?, date: String, gold: Bool) -> RankedAllowance {
        let rules = resolve(rows, date: date)
        if gold {
            if rows == nil { return .unknown }
            if rules?.enforceForGold != true { return .unlimited }
        }
        return .capped(rules?.cap ?? defaultCap)
    }

    static func offer(_ rows: [DailyFairnessRow]?, date: String, gold: Bool, used: Int) -> DailyOffer {
        guard case .capped(let cap) = allowance(rows, date: date, gold: gold), used >= cap else { return .ranked }
        return resolve(rows, date: date)?.unrankedAfterCap == true ? .practice : .locked
    }

    /// Attempts used today: the higher of this phone and the server, so a restored or
    /// second device is right before the first launch. A count left by another pilot
    /// is ignored, like `syncDailyAttemptsFromServer` in src/save.ts: account creation times
    /// decide when both are known (a callsign can change hands), else the callsigns.
    /// `quits`: attempts this phone spent that the server never heard of. They count on top of
    /// the scores actually filed, never the callsign's ledger, and only for one verified account
    /// (`withServerDay` in src/save.ts).
    static func used(
        local: Int,
        owner: String?,
        ownerSince: Double?,
        server: ServerDailyAttempts?,
        callsign: String?,
        accountSince: Double?,
        date: String,
        quits: Int? = nil
    ) -> Int {
        guard let server, server.date == date else { return local }
        let counted = max(0, server.used ?? 0)
        let pilot = callsign?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard let owner, let pilot, !pilot.isEmpty else { return max(local, counted) }
        var same = owner == pilot
        if let ownerSince, let accountSince { same = ownerSince == accountSince }
        guard same else { return counted }
        guard !owner.isEmpty, let ownerSince, let accountSince, ownerSince == accountSince,
              ownerSince.isFinite, ownerSince > 0,
              let quits, isCount(quits), quits <= local,
              let filed = server.filed, isCount(filed), filed <= counted
        else { return max(local, counted) }
        return max(local, counted, filed + quits)
    }

    /// The best to show for `date`: the account's filed one, or this phone's own when it is higher.
    /// Only a record of that date and that very owner counts (`sameMeasureOwner` in src/dayReport.ts:
    /// a callsign alone proves nothing). Nil when nothing is proven: nothing is made up for it.
    static func best(
        local: PreferencesStore.DailyAttempts?,
        server: ServerDailyAttempts?,
        signedIn: Bool,
        accountSince: Double?,
        date: String
    ) -> DayBest? {
        var mine: PreferencesStore.DailyAttempts.Best?
        if let local, local.date == date, let best = local.best, best.score > 0 {
            let owned = signedIn
                ? local.ownerSince != nil && local.ownerSince == accountSince
                : local.owner == nil && local.ownerSince == nil
            if owned { mine = best }
        }
        let run = mine.flatMap { $0.attempt > 0 ? $0.attempt : nil }
        guard signedIn else { return mine.map { DayBest(score: $0.score, run: run, scope: .device) } }
        let filed = server?.date == date ? server?.best ?? 0 : 0
        if let mine, mine.score > filed { return DayBest(score: mine.score, run: run, scope: .unconfirmed) }
        return filed > 0 ? DayBest(score: filed, run: mine?.score == filed ? run : nil, scope: .board) : nil
    }

    /// Largest integer JavaScript holds exactly (`Number.isSafeInteger`). Two of them still add up
    /// without overflow on a 64-bit phone.
    static let maxSafeCount = 9_007_199_254_740_991

    private static func isCount(_ n: Int) -> Bool { n > 0 && n <= maxSafeCount }
}
