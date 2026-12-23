// Offline checks for the Foundation-only Daily rules behind native Home. Compiled and
// compared with src/main.ts by scripts/test-native-practice.ts (needs swiftc, no iOS SDK).
import Foundation

/// PreferencesStore names this type; the app defines it next to SwiftUI views.
enum AccountTier: String { case free, premium, admin }

@main
struct DailyFairnessTests {
    static var failures = 0
    static func check(_ name: String, _ ok: Bool) {
        if !ok { failures += 1 }
        FileHandle.standardError.write(Data("\(ok ? "PASS" : "FAIL")  swift: \(name)\n".utf8))
    }

    static func config(_ json: String) -> OverlayConfig? {
        try? JSONDecoder().decode(OverlayConfig.self, from: Data(json.utf8))
    }

    struct Case: Decodable {
        var rows: [DailyFairnessRow]
        var date: String
        var gold: Bool
        var used: Int
        /// Set = an owner case: print the attempts used instead of the offer.
        var day: Day?
        struct Day: Decodable {
            var owner: String?
            var ownerSince: Double?
            var callsign: String?
            var accountSince: Double?
            /// The server's `used` (this field's older name here).
            var filed: Int
            /// The local quits and the server's actual `filed` scores, when a case has them.
            var quits: Int?
            var filings: Int?
        }
    }

    static func main() throws {
        // Parity: cases on stdin, one offer or count per line on stdout.
        let cases = try JSONDecoder().decode([Case].self, from: FileHandle.standardInput.readDataToEndOfFile())
        for c in cases {
            if let d = c.day {
                print(DailyFairness.used(
                    local: c.used, owner: d.owner, ownerSince: d.ownerSince,
                    server: ServerDailyAttempts(date: c.date, used: d.filed, filed: d.filings),
                    callsign: d.callsign, accountSince: d.accountSince, date: c.date, quits: d.quits
                ))
            } else {
                print(DailyFairness.offer(c.rows, date: c.date, gold: c.gold, used: c.used).rawValue)
            }
        }

        let day = "2026-12-18"
        let overlay = #"{"versions":[{"id":1,"from":"2026-12-01","enabled":true,"params":{"entries":{"p":{"on":true}}}}]}"#
        let on = #"{"id":2,"from":"2026-12-01","enabled":true,"params":{"rankedAttempts":3,"unrankedAfterCap":true,"enforceForGold":true}}"#
        let good = config(#"{"features":{"flags":{"mutators.overlay":\#(overlay),"daily.fairness":{"versions":[\#(on)]}}}}"#)
        check("one config answer feeds both switches", good?.rows.count == 1 && good?.fairnessRows?.count == 1)
        check("a bad fairness row leaves overlay labels alone, rules unknown", {
            let c = config(#"{"features":{"flags":{"mutators.overlay":\#(overlay),"daily.fairness":{"versions":[{"id":"x"}]}}}}"#)
            return c?.rows.count == 1 && c?.fairnessRows == nil
        }())
        check("a bad overlay row leaves fairness alone", {
            let c = config(#"{"features":{"flags":{"mutators.overlay":{"versions":[{}]},"daily.fairness":{"versions":[\#(on)]}}}}"#)
            return c?.rows.isEmpty == true && c?.fairnessRows?.count == 1
        }())
        check("no features block = unknown, no switch key = off", {
            config(#"{"features":null}"#)?.fairnessRows == nil && config(#"{"features":{"flags":{}}}"#)?.fairnessRows?.isEmpty == true
        }())

        let rows = good?.fairnessRows
        check("Gold: unknown, then capped, unlimited only when known off",
              DailyFairness.allowance(nil, date: day, gold: true) == .unknown
                && DailyFairness.allowance(rows, date: day, gold: true) == .capped(3)
                && DailyFairness.allowance([], date: day, gold: true) == .unlimited)
        check("rules unknown: Free stays locked at 3, Gold stays open, no practice",
              DailyFairness.offer(nil, date: day, gold: false, used: 3) == .locked
                && DailyFairness.offer(nil, date: day, gold: true, used: 3) == .ranked)

        func used(_ local: Int, _ owner: String?, _ server: ServerDailyAttempts?, _ pilot: String?) -> Int {
            DailyFairness.used(
                local: local, owner: owner, ownerSince: nil, server: server, callsign: pilot, accountSince: nil, date: day
            )
        }
        let three = ServerDailyAttempts(date: day, used: 3)
        check("restored device: server count wins over an empty phone", used(0, nil, three, "Ace") == 3)
        check("phone count wins while the server is behind", used(3, "ace", ServerDailyAttempts(date: day, used: 1), "Ace") == 3)
        check("another pilot's count is ignored", used(3, "other", ServerDailyAttempts(date: day, used: 0), "Ace") == 0)
        check("yesterday's server count is ignored", used(0, nil, ServerDailyAttempts(date: "2026-12-17", used: 3), "Ace") == 0)
        check("signed out: phone count", used(2, "ace", nil, nil) == 2)

        let web = #"{"date":"2026-12-18","used":2,"best":{"score":9,"time":1.5,"maxMultiplier":2,"rank":null,"attempt":1},"owner":"ace","ownerSince":1766000000001}"#
        let trip = try JSONDecoder().decode(PreferencesStore.DailyAttempts.self, from: Data(web.utf8))
        let back = String(decoding: try JSONEncoder().encode(trip), as: UTF8.self)
        check("owner survives the native round trip",
              back.contains(#""owner":"ace""#) && back.contains(#""ownerSince":1766000000001"#)
                && !back.contains("1766000000001."))
        let old = try JSONDecoder().decode(PreferencesStore.DailyAttempts.self, from: Data(#"{"date":"2026-12-18","used":1}"#.utf8))
        check("a count saved by an older app still reads", old.used == 1 && old.owner == nil)

        // The best the PATROL COMPLETE card celebrates: this day, this very pilot, or nothing.
        func best(
            _ local: Int?, _ since: Double?, _ filed: Int?, pilot: Double?, signedIn: Bool = true,
            on date: String = day, filedOn: String = day, attempt: Int = 2, owner: String? = "ace"
        ) -> DayBest? {
            DailyFairness.best(
                local: local.map {
                    PreferencesStore.DailyAttempts(
                        date: date, used: 3,
                        best: .init(score: $0, time: 1, maxMultiplier: 1, rank: nil, attempt: attempt),
                        owner: owner, ownerSince: since
                    )
                },
                server: filed.map { ServerDailyAttempts(date: filedOn, used: 3, filed: 3, best: $0) },
                signedIn: signedIn, accountSince: pilot, date: day
            )
        }
        check("best: filed and flown here names the run", best(900, 5, 900, pilot: 5) == DayBest(score: 900, run: 2, scope: .board))
        check("best: a higher filed score wins, and its run is not guessed", best(900, 5, 1200, pilot: 5) == DayBest(score: 1200, run: nil, scope: .board))
        check("best: a higher one of this phone is shown as not confirmed", best(1500, 5, 1200, pilot: 5) == DayBest(score: 1500, run: 2, scope: .unconfirmed))
        check("best: another pilot's record is never shown",
              best(1500, 6, nil, pilot: 5) == nil && best(1500, 6, 800, pilot: 5) == DayBest(score: 800, run: nil, scope: .board))
        check("best: a record or an account without a creation time proves nothing",
              best(1500, nil, nil, pilot: nil) == nil && best(1500, nil, nil, pilot: 5) == nil && best(1500, 5, nil, pilot: nil) == nil)
        check("best: yesterday's record and yesterday's answer are ignored",
              best(1500, 5, nil, pilot: 5, on: "2026-12-17") == nil && best(nil, nil, 1200, pilot: 5, filedOn: "2026-12-17") == nil)
        check("best: a guest sees their own record, on this device",
              best(700, nil, nil, pilot: nil, signedIn: false, owner: nil) == DayBest(score: 700, run: 2, scope: .device))
        check("best: signed out, a pilot's record stays theirs", best(700, 5, nil, pilot: nil, signedIn: false) == nil && best(700, nil, nil, pilot: nil, signedIn: false) == nil)
        check("best: no score, no best", best(0, 5, 0, pilot: 5) == nil && best(nil, nil, nil, pilot: 5) == nil)
        check("best: a run number nobody wrote is left out", best(900, 5, 900, pilot: 5, attempt: 0) == DayBest(score: 900, run: nil, scope: .board))
        let me = try JSONDecoder().decode(ServerDailyAttempts.self, from: Data(#"{"date":"2026-12-18","used":3,"best":4210,"filed":3}"#.utf8))
        let older = try JSONDecoder().decode(ServerDailyAttempts.self, from: Data(#"{"date":"2026-12-18","used":3}"#.utf8))
        check("best: read from the account answer, absent from older servers", me.best == 4210 && older.best == nil && older.used == 3)

        exit(failures == 0 ? 0 : 1)
    }
}
