import SwiftUI

/// "Talk to the creator": a private message to Lucas. Same words as the website's form.
struct FeedbackView: View {
    static let contactLabel = "Talk to the creator"

    var asSheet = false
    var onDone: (() -> Void)? = nil

    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var message = ""
    @State private var email = ""
    @State private var error: String?
    @State private var sent = false
    @State private var busy = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if !asSheet {
                    OrionScreenBar(title: "TALK TO THE CREATOR") { goBack() }
                } else {
                    Text("TALK TO THE CREATOR")
                        .font(OrionFont.display(24))
                        .foregroundStyle(OrionColor.starlight)
                        .frame(maxWidth: .infinity)
                }
                if sent {
                    VStack(spacing: 14) {
                        Text("MESSAGE SENT")
                            .font(OrionFont.display(24))
                            .foregroundStyle(OrionColor.goldGradient)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                        Text("Thanks, pilot. Your message is in the inbox.")
                            .font(OrionFont.body(16))
                            .foregroundStyle(OrionColor.starlight)
                            .multilineTextAlignment(.center)
                        Button(asSheet ? "Done" : "Back") { goBack() }
                            .buttonStyle(OrionButtonStyle(kind: .primary))
                    }
                    .padding(.top, 24)
                } else {
                    Text("Hey, I'm Lucas. I'm building Orion. What felt great, what felt off, or what would you like to ask?")
                        .font(OrionFont.body(15))
                        .foregroundStyle(OrionColor.starlight)
                        .frame(maxWidth: .infinity)
                        .multilineTextAlignment(.center)
                    TextEditor(text: $message)
                        .font(OrionFont.body(16))
                        .foregroundStyle(OrionColor.starlight)
                        .scrollContentBackground(.hidden)
                        .padding(10)
                        .frame(minHeight: 120)
                        .background(OrionColor.void, in: ChamferedRectangle(chamfer: 8))
                        .overlay {
                            ChamferedRectangle(chamfer: 8)
                                .strokeBorder(OrionColor.hullLine, lineWidth: 1)
                        }
                        .overlay(alignment: .topLeading) {
                            if message.isEmpty {
                                Text("Your message")
                                    .font(OrionFont.body(16))
                                    .foregroundStyle(OrionColor.dust)
                                    .padding(14)
                                    .allowsHitTesting(false)
                            }
                        }
                        .accessibilityLabel("Your message")
                        .onChange(of: message) { _, v in
                            if v.count > 2000 { message = String(v.prefix(2000)) }
                        }
                    TextField("", text: $email, prompt: Text("Email for a reply (optional)").foregroundStyle(OrionColor.dust))
                        .font(OrionFont.body(16))
                        .foregroundStyle(OrionColor.starlight)
                        .keyboardType(.emailAddress)
                        .textContentType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .padding(.horizontal, 12)
                        .frame(minHeight: OrionLayout.minTap)
                        .background(OrionColor.void, in: ChamferedRectangle(chamfer: 8))
                        .overlay {
                            ChamferedRectangle(chamfer: 8)
                                .strokeBorder(OrionColor.hullLine, lineWidth: 1)
                        }
                    Text("Private. Sent with your callsign if signed in. Never shown on the board.")
                        .font(OrionFont.body(13, weight: .regular))
                        .foregroundStyle(OrionColor.dust)
                    if let error {
                        Text(error)
                            .font(OrionFont.body(14))
                            .foregroundStyle(OrionColor.alarm)
                    }
                    Button(busy ? "Sending…" : "Send message") {
                        Task { await send() }
                    }
                    .buttonStyle(OrionButtonStyle(kind: .primary, enabled: !busy))
                    .disabled(busy)
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
            .frame(maxWidth: 480)
            .frame(maxWidth: .infinity)
        }
        .background(OrionColor.void.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
    }

    private func goBack() {
        if let onDone { onDone() } else { dismiss() }
    }

    private func send() async {
        let text = message.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.count < 3 {
            error = "Tell us a little more first."
            return
        }
        busy = true
        defer { busy = false }
        do {
            try await APIClient.shared.sendFeedback(
                message: text,
                email: email.trimmingCharacters(in: .whitespacesAndNewlines),
                context: "native-ios"
            )
            sent = true
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}
