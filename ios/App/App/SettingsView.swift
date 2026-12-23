import AuthenticationServices
import SafariServices
import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var dailyOn = PreferencesStore.dailyNotification
    @State private var streakOn = PreferencesStore.streakAtRisk
    @State private var callsign = ""
    @State private var password = ""
    @State private var busy = false
    @State private var message: String?
    @State private var confirmDelete = false
    @State private var showPrivacy = false
    @State private var showTerms = false
    @State private var appeared = false
    @State private var showGoogle = false
    @State private var googleClientId = ""
    @State private var googleIosClientId: String?
    @State private var appleCoordinator = AppleSignInCoordinator()
    @State private var premium: PremiumContext?
    @State private var showManageGoldPatrol = false
    @State private var photosStatus = ClipStore.photosStatus()
    @State private var recordRuns = PreferencesStore.recordRuns
    @State private var recordingMode = PreferencesStore.recordingMode
    @State private var restoreNote: String?
    @State private var forceShell = PreferencesStore.forceShell
    @State private var reviewLog = PreferencesStore.reviewLog

    private var canSignIn: Bool { !busy && callsign.count >= 3 && password.count >= 6 }

    private var previewChipLabel: String {
        switch model.previewOverride {
        case .free: return "PREVIEW · FREE"
        case .premium: return "PREVIEW · PREMIUM"
        case .admin: return "PREVIEW · CREW"
        }
    }

    var body: some View {
        ScrollViewReader { proxy in
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                settingsTopBar
                accountSection
                notificationsSection
                pilotSection
                    .id("pilot")
                if model.isRealCrew {
                    crewSection
                        .id("crewTools")
                }
                contactRow
                privacySection
                if model.isSignedIn {
                    deleteAccountFooter
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
        }
        .onAppear {
            if model.pendingScrollPilot {
                model.pendingScrollPilot = false
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                    withAnimation(OrionMotion.screen) {
                        proxy.scrollTo("pilot", anchor: .top)
                    }
                }
                return
            }
            guard model.pendingScrollCrew else { return }
            model.pendingScrollCrew = false
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                withAnimation(OrionMotion.screen) {
                    proxy.scrollTo("crewTools", anchor: .top)
                }
            }
        }
        }
        .background(OrionColor.void.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .opacity(appeared ? 1 : 0)
        .onAppear {
            withAnimation(OrionMotion.screen) { appeared = true }
            appleCoordinator.onToken = { token, name in
                Task { await signInApple(token: token, name: name) }
            }
            appleCoordinator.onError = { message = $0 }
            Task {
                if let cfg = try? await APIClient.shared.config() {
                    googleClientId = cfg.googleClientId
                    googleIosClientId = cfg.googleIosClientId
                }
            }
        }
        .sheet(isPresented: $showGoogle) {
            GoogleSignInHost(
                clientId: googleClientId,
                iosClientId: googleIosClientId,
                onToken: { token in
                    showGoogle = false
                    Task { await signInGoogle(token: token) }
                },
                onCancel: { showGoogle = false }
            )
        }
        .onChange(of: dailyOn) { _, on in
            PreferencesStore.dailyNotification = on
            Task { await NotificationScheduler.reschedule() }
        }
        .onChange(of: streakOn) { _, on in
            PreferencesStore.streakAtRisk = on
            Task { await NotificationScheduler.reschedule() }
        }
        .confirmationDialog(
            "Delete this account permanently? Your account and all scores will be removed and cannot be recovered.",
            isPresented: $confirmDelete,
            titleVisibility: .visible
        ) {
            Button("Delete account", role: .destructive) {
                Task {
                    do {
                        try await model.deleteAccount()
                        message = "Account deleted."
                    } catch {
                        message = error.localizedDescription
                    }
                }
            }
            Button("Cancel", role: .cancel) {}
        }
        .sheet(isPresented: $showPrivacy) {
            SafariSheet(url: URL(string: "https://surviveorion.com/privacy.html")!)
        }
        .sheet(isPresented: $showTerms) {
            SafariSheet(url: URL(string: "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/")!)
        }
        .sheet(isPresented: $showManageGoldPatrol) {
            ManageGoldPatrolView { showManageGoldPatrol = false }
        }
        .sheet(item: $premium) { ctx in
            PremiumSheet(context: ctx) { premium = nil }
        }
        .onChange(of: recordRuns) { _, on in
            PreferencesStore.recordRuns = on
        }
        .onChange(of: recordingMode) { _, on in
            PreferencesStore.recordingMode = on
        }
        .onChange(of: forceShell) { _, on in
            PreferencesStore.forceShell = on
        }
    }

    private var settingsTopBar: some View {
        ZStack {
            Text("Settings")
                .font(OrionFont.display(28))
                .foregroundStyle(OrionColor.starlight)
            HStack {
                Button { dismiss() } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(OrionColor.hullGold)
                        .frame(width: OrionLayout.minTap, height: OrionLayout.minTap)
                        .background(OrionColor.deepSpace, in: ChamferedRectangle(chamfer: 8))
                        .overlay {
                            ChamferedRectangle(chamfer: 8)
                                .strokeBorder(OrionColor.hullLine, lineWidth: 1)
                        }
                }
                .accessibilityLabel("Back")
                Spacer()
            }
        }
        .frame(minHeight: OrionLayout.minTap)
    }

    private var accountSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("ACCOUNT")
                .font(OrionFont.body(13, weight: .bold))
                .foregroundStyle(OrionColor.bronze)
                .tracking(2)
            ChamferedPanel(padding: 4) {
                VStack(spacing: 0) {
                    HStack {
                        Text("ACCOUNT")
                            .font(OrionFont.body(13, weight: .bold))
                            .foregroundStyle(OrionColor.bronze)
                            .tracking(2)
                        Spacer()
                        TierBadge(tier: model.tier)
                    }
                    .padding(.horizontal, 12)
                    .frame(minHeight: OrionLayout.minTap)
                    if model.tier == .free {
                        hairline
                        Button {
                            premium = .generic
                        } label: {
                            OrionListRow(label: "Go Premium", chevron: true)
                        }
                        .buttonStyle(.plain)
                    } else if model.tier == .premium {
                        hairline
                        Button {
                            showManageGoldPatrol = true
                        } label: {
                            OrionListRow(label: "Manage Subscription", chevron: true)
                        }
                        .buttonStyle(.plain)
                    }
                    if model.tier != .admin {
                        hairline
                        Button {
                            Task {
                                _ = await model.store.restore()
                                restoreNote = model.store.lastError ?? (model.store.entitlementActive ? "Gold Patrol active." : nil)
                                if model.store.entitlementActive { model.showPremiumToast() }
                            }
                        } label: {
                            OrionListRow(label: "Already subscribed? Restore", chevron: true)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            if model.premiumViaAppleID {
                Text("Gold Patrol via your Apple ID.")
                    .font(OrionFont.body(12, weight: .regular))
                    .foregroundStyle(OrionColor.dust)
            }
            if model.tier != .admin {
                Text("Restore if you paid on another device or reinstalled.")
                    .font(OrionFont.body(12, weight: .regular))
                    .foregroundStyle(OrionColor.dust)
            }
            if let restoreNote {
                Text(restoreNote)
                    .font(OrionFont.body(13))
                    .foregroundStyle(OrionColor.bronze)
            }
        }
    }

    private var crewSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("CREW TOOLS")
                .font(OrionFont.body(13, weight: .bold))
                .foregroundStyle(OrionColor.alarm)
                .tracking(2)
            ChamferedPanel(stroke: OrionColor.alarm.opacity(0.25), padding: 4) {
                VStack(alignment: .leading, spacing: 0) {
                    Toggle("Record runs", isOn: $recordRuns)
                        .toggleStyle(OrionToggleStyle())
                        .padding(.horizontal, 12)
                    Text("Captures gameplay video for clips and QA. Off by default.")
                        .font(OrionFont.body(13, weight: .regular))
                        .foregroundStyle(OrionColor.dust)
                        .padding(.horizontal, 12)
                        .padding(.bottom, 8)
                    hairline
                    Toggle("Recording mode", isOn: $recordingMode)
                        .toggleStyle(OrionToggleStyle())
                        .padding(.horizontal, 12)
                    Text("Capture menus and game over, not just the run.")
                        .font(OrionFont.body(13, weight: .regular))
                        .foregroundStyle(OrionColor.dust)
                        .padding(.horizontal, 12)
                        .padding(.bottom, 8)
                    hairline
                    Button {
                        model.cyclePreviewTier()
                    } label: {
                        HStack {
                            Text("Preview as")
                                .font(OrionFont.body(16))
                                .foregroundStyle(OrionColor.starlight)
                            Spacer()
                            Text(previewChipLabel)
                                .font(OrionFont.body(11, weight: .bold))
                                .foregroundStyle(OrionColor.alarm)
                                .tracking(1)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(OrionColor.deepSpace, in: ChamferedRectangle(chamfer: 6))
                                .overlay {
                                    ChamferedRectangle(chamfer: 6)
                                        .strokeBorder(OrionColor.alarm.opacity(0.60), lineWidth: 1)
                                }
                        }
                        .padding(.horizontal, 12)
                        .frame(minHeight: OrionLayout.minTap)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Preview as \(model.previewOverride.accessibilityName)")
                    Text("Preview only. Your account stays CREW.")
                        .font(OrionFont.body(13, weight: .regular))
                        .foregroundStyle(OrionColor.dust)
                        .padding(.horizontal, 12)
                        .padding(.bottom, 8)
                    hairline
                    Button {
                        switch photosStatus {
                        case .notAsked:
                            Task { photosStatus = await ClipStore.requestPhotos() }
                        case .notGranted:
                            ClipStore.openSystemSettings()
                        case .granted:
                            break
                        }
                    } label: {
                        OrionListRow(label: "Photos access", value: photosStatus.rawValue, chevron: photosStatus != .granted)
                    }
                    .buttonStyle(.plain)
                    Text("Needed for Save Clip. iOS lists ORION under Photos only after the first prompt.")
                        .font(OrionFont.body(13, weight: .regular))
                        .foregroundStyle(OrionColor.dust)
                        .padding(.horizontal, 12)
                        .padding(.bottom, 8)
                    hairline
                    Toggle("Force web shell", isOn: $forceShell)
                        .toggleStyle(OrionToggleStyle())
                        .padding(.horizontal, 12)
                    Text("Next launch boots the web lobby even while the app.shell switch is off.")
                        .font(OrionFont.body(13, weight: .regular))
                        .foregroundStyle(OrionColor.dust)
                        .padding(.horizontal, 12)
                        .padding(.bottom, 8)
                    hairline
                    Text("Review log")
                        .font(OrionFont.body(16))
                        .foregroundStyle(OrionColor.starlight)
                        .padding(.horizontal, 12)
                        .frame(minHeight: OrionLayout.minTap)
                    Text(reviewLog.isEmpty ? "No review decisions yet." : reviewLog.joined(separator: "\n"))
                        .font(OrionFont.body(13, weight: .regular))
                        .foregroundStyle(OrionColor.dust)
                        .padding(.horizontal, 12)
                        .padding(.bottom, 8)
                }
            }
        }
        .onAppear {
            photosStatus = ClipStore.photosStatus()
            reviewLog = PreferencesStore.reviewLog
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification)) { _ in
            photosStatus = ClipStore.photosStatus()
        }
    }

    private var notificationsSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("NOTIFICATIONS")
                .font(OrionFont.body(13, weight: .bold))
                .foregroundStyle(OrionColor.bronze)
                .tracking(2)
            ChamferedPanel(padding: 4) {
                VStack(spacing: 0) {
                    Toggle("Daily Patrol reminder", isOn: $dailyOn)
                        .toggleStyle(OrionToggleStyle())
                        .padding(.horizontal, 12)
                    hairline
                    Toggle("Streak at risk (2 hours before midnight PT)", isOn: $streakOn)
                        .toggleStyle(OrionToggleStyle())
                        .padding(.horizontal, 12)
                }
            }
            Text("Reminders fire at midnight America/Los_Angeles, not your local midnight.")
                .font(OrionFont.body(13))
                .foregroundStyle(OrionColor.dust)
        }
    }

    private var pilotSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("PILOT")
                .font(OrionFont.body(13, weight: .bold))
                .foregroundStyle(OrionColor.bronze)
                .tracking(2)
            ChamferedPanel {
                VStack(alignment: .leading, spacing: 12) {
                    if model.isSignedIn, let name = model.callsign {
                        HStack(spacing: 8) {
                            Text("Signed in as")
                                .font(OrionFont.body(16))
                                .foregroundStyle(OrionColor.starlight)
                            Text(name.uppercased())
                                .font(OrionFont.body(12, weight: .bold))
                                .foregroundStyle(OrionColor.starlight)
                                .tracking(2)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .overlay {
                                    ChamferedRectangle(chamfer: 8)
                                        .strokeBorder(OrionColor.bronze, lineWidth: 1)
                                }
                        }
                        .frame(minHeight: OrionLayout.minTap)
                        Button("Sign out") {
                            Task { await model.signOut() }
                        }
                        .buttonStyle(OrionButtonStyle(kind: .secondary))
                    } else {
                        SignInWithAppleRepresentable {
                            appleCoordinator.start()
                        }
                        .frame(height: 44)
                        .frame(maxWidth: .infinity)
                        if !googleClientId.isEmpty {
                            Button("Sign in with Google") {
                                showGoogle = true
                            }
                            .buttonStyle(OrionButtonStyle(kind: .secondary))
                        }
                        OrionField(title: "Callsign", text: $callsign)
                        OrionField(title: "Password", text: $password, secure: true)
                        Button("Sign in") {
                            Task { await signIn() }
                        }
                        .buttonStyle(OrionButtonStyle(kind: .primary, enabled: canSignIn))
                        .disabled(!canSignIn)
                    }
                    if let message {
                        Text(message)
                            .font(OrionFont.body(15))
                            .foregroundStyle(OrionColor.alarm)
                    }
                }
            }
            Text("Callsign plus password recovers a web account. A fresh install is a new guest until you sign in.")
                .font(OrionFont.body(13))
                .foregroundStyle(OrionColor.dust)
        }
    }

    private var deleteAccountFooter: some View {
        Button {
            confirmDelete = true
        } label: {
            Text("Delete account")
                .font(OrionFont.body(13))
                .foregroundStyle(OrionColor.dust)
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
        .padding(.top, 32)
    }

    /// The only native way to write in while the web shell is the lobby, so it lives here too.
    private var contactRow: some View {
        NavigationLink {
            FeedbackView()
        } label: {
            HStack {
                Text("TALK TO THE CREATOR")
                    .font(OrionFont.body(13, weight: .bold))
                    .foregroundStyle(OrionColor.hullGold)
                    .tracking(2)
                Spacer()
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(OrionColor.bronze)
            }
            .frame(minHeight: OrionLayout.minTap)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 16)
        .background(OrionColor.deepSpace, in: ChamferedRectangle(chamfer: 12))
        .overlay {
            ChamferedRectangle(chamfer: 12)
                .strokeBorder(OrionColor.hullLine, lineWidth: 1.5)
        }
        .accessibilityLabel(FeedbackView.contactLabel)
    }

    private var privacySection: some View {
        VStack(spacing: 12) {
            Button { showPrivacy = true } label: {
                HStack {
                    Text("PRIVACY POLICY")
                        .font(OrionFont.body(13, weight: .bold))
                        .foregroundStyle(OrionColor.hullGold)
                        .tracking(2)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(OrionColor.bronze)
                }
                .frame(minHeight: OrionLayout.minTap)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 16)
            .background(OrionColor.deepSpace, in: ChamferedRectangle(chamfer: 12))
            .overlay {
                ChamferedRectangle(chamfer: 12)
                    .strokeBorder(OrionColor.hullLine, lineWidth: 1.5)
            }
            Button { showTerms = true } label: {
                HStack {
                    Text("TERMS OF USE (EULA)")
                        .font(OrionFont.body(13, weight: .bold))
                        .foregroundStyle(OrionColor.hullGold)
                        .tracking(2)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(OrionColor.bronze)
                }
                .frame(minHeight: OrionLayout.minTap)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 16)
            .background(OrionColor.deepSpace, in: ChamferedRectangle(chamfer: 12))
            .overlay {
                ChamferedRectangle(chamfer: 12)
                    .strokeBorder(OrionColor.hullLine, lineWidth: 1.5)
            }
        }
    }

    private var hairline: some View {
        Rectangle()
            .fill(OrionColor.hullLine.opacity(0.40))
            .frame(height: 1)
            .padding(.horizontal, 12)
    }

    private func signIn() async {
        busy = true
        defer { busy = false }
        do {
            try await model.signIn(callsign: callsign.trimmingCharacters(in: .whitespaces), password: password)
            password = ""
            message = nil
        } catch {
            message = error.localizedDescription
        }
    }

    private func signInGoogle(token: String) async {
        busy = true
        defer { busy = false }
        do {
            try await model.signInWithGoogle(idToken: token)
            message = nil
        } catch {
            message = error.localizedDescription
        }
    }

    private func signInApple(token: String, name: String?) async {
        busy = true
        defer { busy = false }
        do {
            try await model.signInWithApple(identityToken: token, name: name)
            message = nil
        } catch {
            message = error.localizedDescription
        }
    }
}

struct SafariSheet: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> SFSafariViewController {
        SFSafariViewController(url: url)
    }

    func updateUIViewController(_ vc: SFSafariViewController, context: Context) {}
}
