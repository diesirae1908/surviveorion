import Foundation

enum PatrolDate {
    static let timeZone = TimeZone(identifier: "America/Los_Angeles")!

    static func dateString(from now: Date = Date()) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        let c = cal.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    static func nextMidnight(after now: Date = Date()) -> Date {
        let tomorrow = addCivilDays(dateString(from: now), 1)
        return dayStart(tomorrow)
    }

    static func dayStart(_ dateStr: String) -> Date {
        let parts = dateStr.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return Date() }
        // Let the Pacific calendar resolve midnight itself: on DST-change days the
        // offset at noon is not the offset at midnight.
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        return cal.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])) ?? Date()
    }

    static func countdown(to target: Date, now: Date = Date()) -> String {
        let remain = max(0, Int(target.timeIntervalSince(now)))
        let h = remain / 3600
        let m = (remain % 3600) / 60
        let s = remain % 60
        return String(format: "%d:%02d:%02d", h, m, s)
    }

    static func addCivilDays(_ dateStr: String, _ days: Int) -> String {
        let parts = dateStr.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return dateStr }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        var c = DateComponents()
        c.year = parts[0]
        c.month = parts[1]
        c.day = parts[2] + days
        let d = cal.date(from: c) ?? Date()
        let out = cal.dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", out.year ?? 0, out.month ?? 0, out.day ?? 0)
    }

    static func monthKey(from dateStr: String) -> String {
        String(dateStr.prefix(7))
    }

    static func monthStart(_ year: Int, _ month: Int) -> String {
        String(format: "%04d-%02d-01", year, month)
    }

    static func weekdaySundayZero(_ dateStr: String) -> Int {
        let parts = dateStr.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return 0 }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        var c = DateComponents()
        c.year = parts[0]
        c.month = parts[1]
        c.day = parts[2]
        let d = cal.date(from: c) ?? Date()
        let wd = cal.component(.weekday, from: d) // 1 = Sunday
        return wd - 1
    }

    static func daysInMonth(year: Int, month: Int) -> Int {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        let d = cal.date(from: DateComponents(year: year, month: month, day: 1)) ?? Date()
        return cal.range(of: .day, in: .month, for: d)?.count ?? 30
    }

    static func shortLabel(_ dateStr: String) -> String {
        let parts = dateStr.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3, (1...12).contains(parts[1]) else { return dateStr }
        let names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        return "\(names[parts[1] - 1]) \(parts[2])"
    }

    static func monthTitle(year: Int, month: Int) -> String {
        let names = [
            "", "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
            "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"
        ]
        guard month >= 1, month <= 12 else { return "" }
        return "\(names[month]) \(year)"
    }
}
