import Foundation
import Security

/// Whose guest session this phone holds, kept next to their secret so that the pilot can be reopened once it has
/// ended (`orion.guestPilot` on the website). Sessions are kept as their last characters, no use as a sign-in.
struct GuestPilot: Codable, Equatable {
    var callsign: String
    /// The session it speaks for. Nil once that one has ended and nobody said no: the next refresh asks again.
    var session: String?
    /// The session refused before it. A page can still send that one back.
    var refused: String?

    static func mark(_ token: String) -> String { String(token.suffix(12)) }
    func names(_ token: String?) -> Bool { token.map(Self.mark) == session }
}

enum KeychainStore {
    private static let service = "com.surviveorion.app"

    static func set(_ value: String?, key: String) {
        let data = value?.data(using: .utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]
        SecItemDelete(query as CFDictionary)
        guard let data else { return }
        var add = query
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    static func get(_ key: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var out: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess,
              let data = out as? Data
        else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static var token: String? {
        get { get("orion.session") }
        set { set(newValue, key: "orion.session") }
    }

    static var guestSecret: String? {
        get { get("orion.guestSecret") }
        set { set(newValue, key: "orion.guestSecret") }
    }

    static var guestPilot: GuestPilot? {
        get { get("orion.guestPilot").flatMap { try? JSONDecoder().decode(GuestPilot.self, from: Data($0.utf8)) } }
        set {
            let data = newValue.flatMap { try? JSONEncoder().encode($0) }
            set(data.flatMap { String(data: $0, encoding: .utf8) }, key: "orion.guestPilot")
        }
    }

    static func clearSession() {
        token = nil
        guestSecret = nil
        guestPilot = nil
    }
}
