import Foundation
import StoreKit

@MainActor
final class StoreKitManager: ObservableObject {
    static let monthlyId = "com.surviveorion.app.premium.monthly"
    static let yearlyId = "com.surviveorion.app.premium.yearly"

    @Published var monthly: Product?
    @Published var yearly: Product?
    @Published var productsUnavailable = false
    @Published var purchasing = false
    @Published var lastError: String?
    @Published var entitled = false
    @Published var productId: String?
    @Published var expiresAt: Date?
    /// nil until a subscription status lookup succeeds (StoreKit call failed, or no entitlement).
    @Published var autoRenewOn: Bool?
    @Published var renewalState: Product.SubscriptionInfo.RenewalState?

    /// Verified, unrevoked, unexpired StoreKit entitlement on this Apple ID.
    /// Re-checks the clock so an app left open past expiry drops premium.
    var entitlementActive: Bool {
        guard entitled, let expiresAt else { return false }
        return expiresAt > Date()
    }

    private var updates: Task<Void, Never>?

    init() {
        updates = Task { await listenForUpdates() }
        Task { await refresh() }
    }

    deinit {
        updates?.cancel()
    }

    func refresh() async {
        do {
            let products = try await Product.products(for: [Self.monthlyId, Self.yearlyId])
            monthly = products.first(where: { $0.id == Self.monthlyId })
            yearly = products.first(where: { $0.id == Self.yearlyId })
            productsUnavailable = monthly == nil && yearly == nil
        } catch {
            productsUnavailable = true
            lastError = "Premium unavailable"
        }
        await updateEntitlement()
    }

    /// `accountToken` is the signed-in account's `appAccountToken`; nil when signed out
    /// (the server claims the purchase on the first signed-in report).
    func purchase(_ product: Product, accountToken: UUID? = nil) async -> Bool {
        purchasing = true
        lastError = nil
        defer { purchasing = false }
        do {
            var options: Set<Product.PurchaseOption> = []
            if let accountToken {
                options.insert(.appAccountToken(accountToken))
            }
            let result = try await product.purchase(options: options)
            switch result {
            case .success(let verification):
                let (transaction, jws) = try checkVerifiedTransaction(verification)
                await apply(transaction)
                let accepted = await reportToServer(jws)
                await transaction.finish()
                return accepted
            case .userCancelled:
                return false
            case .pending:
                lastError = "Purchase is pending approval."
                return false
            @unknown default:
                lastError = "Purchase could not finish."
                return false
            }
        } catch {
            let detail = (error as NSError).localizedDescription
            let clipped = String(detail.prefix(120))
            lastError = clipped.isEmpty
                ? "Purchase failed. Try Restore Purchases."
                : "Purchase failed. Try Restore Purchases. (\(clipped))"
            return false
        }
    }

    func restore() async -> Bool {
        purchasing = true
        lastError = nil
        defer { purchasing = false }
        if productsUnavailable {
            await refresh()
        }
        do {
            try await AppStore.sync()
            await updateEntitlement()
            if !entitlementActive {
                lastError = "No previous purchase found for this Apple ID."
            }
            return entitlementActive
        } catch {
            lastError = productsUnavailable
                ? "The App Store catalog isn't loaded yet. Check your connection and try again."
                : "Couldn't restore this purchase. Check your Apple ID and try again."
            return false
        }
    }

    private func listenForUpdates() async {
        for await update in Transaction.updates {
            guard let (transaction, jws) = try? checkVerifiedTransaction(update) else { continue }
            await apply(transaction)
            await reportToServer(jws)
            await transaction.finish()
        }
    }

    /// Reports a verified transaction. Other failures stay silent (StoreKit remains the
    /// source of truth); returns false only when the server says the purchase belongs to
    /// another ORION account, with `lastError` set to explain.
    @discardableResult
    private func reportToServer(_ jws: String) async -> Bool {
        do {
            _ = try await APIClient.shared.reportPremium(signedTransaction: jws)
            return true
        } catch APIError.server(let message, _) where message == APIClient.accountMismatchMessage {
            lastError = message
            return false
        } catch {
            return true
        }
    }

    private func updateEntitlement() async {
        var found = false
        var pid: String?
        var until: Date?
        var jws: String?
        for await entitlement in Transaction.currentEntitlements {
            guard let (transaction, signed) = try? checkVerifiedTransaction(entitlement) else { continue }
            guard Self.isPremium(transaction), let exp = transaction.expirationDate else { continue }
            if let current = until, current >= exp { continue }
            found = true
            pid = transaction.productID
            until = exp
            jws = signed
        }
        entitled = found
        productId = pid
        expiresAt = until
        // StoreKit is the source of truth. The UserDefaults copy is only a
        // launch hint, so it is cleared as soon as StoreKit reports nothing
        // (refund, revocation, expiry, or another Apple ID on the device).
        if found, let until {
            PreferencesStore.localPremiumUntil = until.timeIntervalSince1970
            PreferencesStore.localPremiumProduct = pid
            if let jws {
                _ = try? await APIClient.shared.reportPremium(signedTransaction: jws)
            }
        } else {
            PreferencesStore.localPremiumUntil = 0
            PreferencesStore.localPremiumProduct = nil
        }
        await refreshSubscriptionStatus()
    }

    /// Auto-renew state for the entitled product, for the Manage Gold Patrol screen.
    /// Leaves `autoRenewOn`/`renewalState` nil when there's nothing entitled or the
    /// status lookup fails, so the screen can fall back to a neutral message.
    private func refreshSubscriptionStatus() async {
        guard entitled, let pid = productId else {
            autoRenewOn = nil
            renewalState = nil
            return
        }
        let product = pid == Self.monthlyId ? monthly : (pid == Self.yearlyId ? yearly : nil)
        guard let subscription = product?.subscription,
              let statuses = try? await subscription.status else {
            autoRenewOn = nil
            renewalState = nil
            return
        }
        var matched: Product.SubscriptionInfo.Status?
        for status in statuses {
            guard case .verified(let transaction) = status.transaction, transaction.productID == pid else { continue }
            matched = status
            break
        }
        let status = matched ?? statuses.first
        renewalState = status?.state
        if let status, case .verified(let renewalInfo) = status.renewalInfo {
            autoRenewOn = renewalInfo.willAutoRenew
        } else {
            autoRenewOn = nil
        }
    }

    private static func isPremium(_ transaction: Transaction) -> Bool {
        guard transaction.productID == monthlyId || transaction.productID == yearlyId else { return false }
        guard transaction.revocationDate == nil, let exp = transaction.expirationDate else { return false }
        return exp > Date()
    }

    private func apply(_ transaction: Transaction) async {
        if Self.isPremium(transaction), let exp = transaction.expirationDate {
            entitled = true
            productId = transaction.productID
            expiresAt = exp
            PreferencesStore.localPremiumUntil = exp.timeIntervalSince1970
            PreferencesStore.localPremiumProduct = transaction.productID
        }
        await updateEntitlement()
    }

    private func checkVerifiedTransaction(_ result: VerificationResult<Transaction>) throws -> (Transaction, String) {
        switch result {
        case .unverified:
            throw APIError.server("Unverified App Store transaction")
        case .verified(let safe):
            return (safe, result.jwsRepresentation)
        }
    }
}
