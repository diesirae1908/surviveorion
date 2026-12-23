import SwiftUI

/// The patrol a PATROL COMPLETE card is about, and the best it opened with.
struct PatrolCompleteDay: Equatable {
    var date: String
    var best: DayBest?
}

/// Chamfered PATROL COMPLETE overlay. Same copy as the website modal.
struct PatrolCompleteSheet: View {
    /// The pilot's own best of this patrol. Nil = nothing proven, and then nothing is said.
    var best: DayBest?
    /// The patrol has closed since: nothing may be flown from this card.
    var closed = false
    /// Gold flies the same ranked cap: it gets the card without the offer.
    var isGold = false
    /// Gold has unlimited ranked runs today (`daily.fairness` known off).
    var unlimitedDaily: Bool
    /// Unranked practice of this patrol is open right now.
    var practiceOpen: Bool
    var onDismiss: () -> Void
    var onPractice: () -> Void
    var onGoldPatrol: () -> Void
    var onContact: () -> Void

    var body: some View {
        ZStack {
            Color.black.opacity(0.72)
                .ignoresSafeArea()
            // A phone on its side, or large type, is shorter than the card: it scrolls then.
            ViewThatFits(in: .vertical) {
                card
                ScrollView(showsIndicators: false) { card }
            }
            .padding(.vertical, 12)
        }
        // One modal group. On a bare ZStack the trait goes to each text and button inside it,
        // and only one of several modals can be read.
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
    }

    private var card: some View {
        VStack(spacing: 16) {
            Text("PATROL COMPLETE")
                .font(OrionFont.display(32))
                .wholeWordTitle()
                .foregroundStyle(OrionColor.goldGradient)
                .multilineTextAlignment(.center)
            if let best { bestBlock(best) }
            VStack(spacing: 10) {
                Text(statusLine)
                    .font(OrionFont.body(16))
                    .foregroundStyle(OrionColor.starlight)
                if !isGold && !closed {
                    Text(unlimitedDaily
                         ? "Gold Patrol: unlimited Daily runs, plus every past patrol."
                         : "Gold Patrol: every past patrol, plus your full history.")
                        .font(OrionFont.body(16))
                        .foregroundStyle(OrionColor.bronze)
                }
            }
            .multilineTextAlignment(.center)
            Button(closed ? "Back to Home" : "See You Tomorrow", action: onDismiss)
                .buttonStyle(OrionButtonStyle(kind: .primary))
            if practiceOpen && !closed {
                Button("Fly Unranked", action: onPractice)
                    .buttonStyle(OrionButtonStyle(kind: .secondary))
                    .accessibilityHint("Practice today's patrol. Not ranked.")
            }
            if !isGold && !closed {
                Button("Gold Patrol", action: onGoldPatrol)
                    .buttonStyle(OrionButtonStyle(kind: .secondary))
            }
            Button(action: onContact) {
                Text(FeedbackView.contactLabel)
                    .font(OrionFont.body(15, weight: .bold))
                    .foregroundStyle(OrionColor.hullGold)
                    .frame(maxWidth: .infinity, minHeight: OrionLayout.minTap)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .padding(24)
        .frame(maxWidth: 400)
        .background(OrionColor.void.opacity(0.96), in: ChamferedRectangle(chamfer: 12))
        .overlay {
            ChamferedRectangle(chamfer: 12)
                .strokeBorder(OrionColor.hullGold.opacity(0.45), lineWidth: 1.5)
        }
        .padding(.horizontal, 24)
    }

    private var statusLine: String {
        if closed { return "This patrol has closed. Today's patrol is open on Home." }
        return practiceOpen
            ? "All ranked attempts flown. Unranked practice is open now."
            : "Zero attempts remain. See you tomorrow, pilot."
    }

    private func bestBlock(_ best: DayBest) -> some View {
        VStack(spacing: 4) {
            Text("BEST OF THE DAY" + (best.run.map { " · RUN \($0)" } ?? ""))
                .font(OrionFont.body(13, weight: .bold))
                .foregroundStyle(OrionColor.bronze)
                .tracking(2)
            Text(best.score.formatted())
                .font(OrionFont.display(48))
                .foregroundStyle(OrionColor.goldGradient)
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.5)
            if let note = scopeNote(best.scope) {
                Text(note)
                    .font(OrionFont.body(14))
                    .foregroundStyle(OrionColor.bronze)
                    .multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
        .background { GoldBloom(diameter: 160) }
        .accessibilityElement(children: .combine)
    }

    /// What vouches for the score, in the website's words (`REPORT_SCOPE` in src/dayReport.ts).
    private func scopeNote(_ scope: DayBest.Scope) -> String? {
        switch scope {
        case .board: return nil
        case .unconfirmed: return "On this device, not confirmed on the board"
        case .device: return "On this device"
        }
    }
}
