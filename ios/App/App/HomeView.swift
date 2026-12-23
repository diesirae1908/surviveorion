import SwiftUI

struct HomeView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.horizontalSizeClass) private var hSize
    @Environment(\.verticalSizeClass) private var vSize
    @State private var now = Date()
    @State private var playLaunch: PlayLaunch?
    @State private var showGameOver = false
    @State private var showSettings = false
    @State private var showBoard = false
    @State private var showCalendar = false
    @State private var showWingmates = false
    @State private var showAnalytics = false
    @State private var showFeedback = false
    @State private var premium: PremiumContext?
    @State private var launchPulse = false
    @State private var appeared = false
    @State private var recPulse = false
    @State private var patrolComplete: PatrolCompleteDay?
    /// The patrol Home is showing. It follows the Pacific day a moment late (`followPatrolDay`).
    @State private var patrolDay = PatrolDate.dateString()
    @State private var turningDay = false
    /// The first refresh is over: the count on this phone has been checked against the pilot's account.
    @State private var dayChecked = false
    @State private var recordingMode = PreferencesStore.recordingMode

    private var midnight: Date { PatrolDate.nextMidnight(after: now) }
    /// Nothing may launch between midnight Pacific and Home showing the new patrol.
    private var dailyOffer: DailyOffer {
        model.online && patrolDay == PatrolDate.dateString() ? model.dailyOffer : .locked
    }
    private var canLaunchDaily: Bool { dailyOffer != .locked }
    private var twoColumn: Bool { hSize == .regular || vSize == .compact }

    var body: some View {
        ScrollView {
            Group {
                if twoColumn {
                    VStack(alignment: .leading, spacing: 20) {
                        topBar
                        HStack(alignment: .top, spacing: 20) {
                            VStack(alignment: .leading, spacing: 20) {
                                header
                                mutatorCard
                                attemptRow
                            }
                            VStack(alignment: .leading, spacing: 20) {
                                launchButtons
                                boardSummary
                            }
                        }
                    }
                } else {
                    VStack(alignment: .leading, spacing: 20) {
                        topBar
                        header
                        mutatorCard
                        attemptRow
                        launchButtons
                        boardSummary
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)

            if let err = model.lastError {
                Text(err)
                    .font(OrionFont.body(14))
                    .foregroundStyle(OrionColor.alarm)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 16)
            }
        }
        .background {
            ZStack {
                OrionColor.void
                StarfieldBackground()
            }
            .ignoresSafeArea()
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .navigationBar)
        .accessibilityHidden(patrolComplete != nil) // the card is an overlay: Home stays drawn behind it
        .opacity(appeared ? 1 : 0)
        .task {
            await model.refresh()
            dayChecked = true
            considerPatrolComplete()
        }
        .onAppear {
            recordingMode = PreferencesStore.recordingMode
            followPatrolDay()
            withAnimation(OrionMotion.screen) { appeared = true }
            syncLaunchPulse()
            if playLaunch == nil { LobbyMusic.shared.play() }
            if model.pendingSettings {
                showSettings = true
                model.pendingSettings = false
            }
            if model.pendingBoard {
                showBoard = true
                model.pendingBoard = false
            }
            if model.pendingGameOver {
                if model.lastResult == nil { model.lastResult = qaGameResult() }
                showGameOver = true
                model.pendingGameOver = false
                model.pendingGameOverArchive = false
            }
            if model.pendingCalendar {
                showCalendar = true
                model.pendingCalendar = false
            }
            if model.pendingWingmates {
                openWingmates()
                model.pendingWingmates = false
            }
            if model.pendingAnalytics {
                openAnalytics()
                model.pendingAnalytics = false
            }
            if model.pendingFeedback {
                showFeedback = true
                model.pendingFeedback = false
            }
            if let ctx = model.pendingPremium {
                premium = ctx
                model.pendingPremium = nil
            }
            if let mode = model.pendingPlay {
                startPlay(mode, date: model.pendingPlayDate)
                model.pendingPlay = nil
                model.pendingPlayDate = nil
            }
        }
        .onChange(of: canLaunchDaily) { _, _ in
            syncLaunchPulse()
        }
        .navigationDestination(isPresented: $showSettings) {
            SettingsView()
        }
        .navigationDestination(isPresented: $showBoard) {
            BoardView()
        }
        .navigationDestination(isPresented: $showCalendar) {
            CalendarView { startPlay($0.mode, date: $0.date, unranked: $0.unranked) }
        }
        .navigationDestination(isPresented: $showWingmates) {
            SquadronsView()
        }
        .navigationDestination(isPresented: $showAnalytics) {
            AnalyticsView()
        }
        .navigationDestination(isPresented: $showFeedback) {
            FeedbackView()
        }
        .sheet(item: $premium) { ctx in
            PremiumSheet(context: ctx) { premium = nil }
        }
        .onChange(of: model.pendingPlay) { _, mode in
            if let mode {
                startPlay(mode, date: model.pendingPlayDate)
                model.pendingPlay = nil
                model.pendingPlayDate = nil
            }
        }
        .onChange(of: model.pendingCalendar) { _, on in
            if on { showCalendar = true; model.pendingCalendar = false }
        }
        .onChange(of: model.pendingWingmates) { _, on in
            if on { openWingmates(); model.pendingWingmates = false }
        }
        .onChange(of: model.pendingAnalytics) { _, on in
            if on { openAnalytics(); model.pendingAnalytics = false }
        }
        .onChange(of: model.pendingFeedback) { _, on in
            if on { showFeedback = true; model.pendingFeedback = false }
        }
        .onChange(of: model.pendingPremium) { _, ctx in
            if let ctx { premium = ctx; model.pendingPremium = nil }
        }
        .onChange(of: model.pendingSettings) { _, on in
            if on {
                showSettings = true
                model.pendingSettings = false
            }
        }
        .onChange(of: model.pendingBoard) { _, on in
            if on {
                showBoard = true
                model.pendingBoard = false
            }
        }
        .onChange(of: showGameOver) { _, on in
            if !on { considerPatrolComplete() }
        }
        .onChange(of: model.pendingGameOver) { _, on in
            if on {
                if model.lastResult == nil { model.lastResult = qaGameResult() }
                showGameOver = true
                model.pendingGameOver = false
                model.pendingGameOverArchive = false
            }
        }
        .onReceive(Timer.publish(every: 1, on: .main, in: .common).autoconnect()) {
            now = $0
            followPatrolDay()
        }
        // Gold's cap is only known once the switch rows are in, which can be after that refresh
        .onChange(of: model.rankedAllowance) { _, _ in if dayChecked { considerPatrolComplete() } }
        // another pilot's best never stays on screen
        .onChange(of: model.sessionEpoch) { _, _ in patrolComplete = nil }
        .fullScreenCover(item: $playLaunch, onDismiss: {
            LobbyMusic.shared.play()
            Task {
                await model.refresh()
                considerPatrolComplete()
            }
        }) { launch in
            ZStack(alignment: .topLeading) {
                PlayView(launch: launch) { exit in
                    if case .quit = exit {
                        playLaunch = nil
                    }
                }
                .environmentObject(model)
                .ignoresSafeArea()
                if model.isAdmin && PreferencesStore.recordRuns {
                    Circle()
                        .fill(OrionColor.alarm)
                        .frame(width: 8, height: 8)
                        .opacity(recPulse ? 1 : 0.35)
                        .padding(.top, 18)
                        .padding(.leading, 18)
                        .onAppear {
                            withAnimation(OrionMotion.pulse.repeatForever(autoreverses: true)) {
                                recPulse = true
                            }
                        }
                }
            }
        }
        .overlay(alignment: .top) {
            if model.premiumToast {
                Text("Gold Patrol active.")
                    .font(OrionFont.body(14, weight: .bold))
                    .foregroundStyle(OrionColor.void)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(OrionColor.goldGradient, in: ChamferedRectangle(chamfer: 8))
                    .padding(.top, 12)
            }
        }
        .overlay {
            if let shown = patrolComplete {
                let open = shown.date == PatrolDate.dateString()
                PatrolCompleteSheet(
                    best: open ? model.dayBest ?? shown.best : shown.best,
                    closed: !open,
                    isGold: model.isPremium,
                    unlimitedDaily: model.goldRankedUnlimited,
                    practiceOpen: dailyOffer == .practice,
                    onDismiss: { patrolComplete = nil },
                    onPractice: { flyPractice(of: shown.date) },
                    onGoldPatrol: {
                        patrolComplete = nil
                        premium = .calendar
                    },
                    onContact: {
                        patrolComplete = nil
                        showFeedback = true
                    }
                )
            }
        }
        .sheet(isPresented: $showGameOver) {
            if let result = model.lastResult {
                GameOverView(
                    result: result,
                    callsign: model.callsign,
                    autoShare: model.pendingShare,
                    isAdmin: model.isAdmin,
                    isPremium: model.isPremium,
                    onDone: {
                        showGameOver = false
                        model.pendingShare = false
                        considerPatrolComplete()
                    },
                    onFeedback: {
                        showGameOver = false
                        showFeedback = true
                    },
                    onAnalytics: {
                        showGameOver = false
                        showAnalytics = true
                    },
                    onUnlockArchive: {
                        showGameOver = false
                        premium = .analytics
                    }
                )
            }
        }
    }

    private func considerPatrolComplete() {
        guard !showGameOver, playLaunch == nil else { return }
        // Gold flies the same capped day when the switch says so. Unlimited or not known yet: no card.
        guard case .capped = model.rankedAllowance else { return }
        // Counted again now: yesterday's zero must not use up today's card.
        model.syncAttempts()
        guard PreferencesStore.consumePatrolCompletePopup(attemptsLeft: model.attemptsLeft) else { return }
        patrolComplete = PatrolCompleteDay(date: PatrolDate.dateString(), best: model.dayBest)
    }

    /// Midnight Pacific passed with Home on screen, or while the app was away. The launch button is
    /// locked at once (`dailyOffer`) and opens again a second later, so a tap meant for the closed
    /// patrol's practice never lands on a ranked launch that slid under the finger.
    private func followPatrolDay() {
        guard patrolDay != PatrolDate.dateString(), !turningDay else { return }
        turningDay = true
        model.syncAttempts()
        Task {
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            patrolDay = PatrolDate.dateString()
            turningDay = false
            // a run on screen refreshes Home itself when it ends
            guard playLaunch == nil else { return }
            await model.refresh()
            // a phone clock slightly ahead of the server's still gets the closed board: ask once more
            guard model.online, model.todaysBoard == nil else { return }
            try? await Task.sleep(nanoseconds: 20_000_000_000)
            if playLaunch == nil { await model.refresh() }
        }
    }

    /// Practice from the card of `date`: only that same patrol, and only while it is still open.
    private func flyPractice(of date: String) {
        patrolComplete = nil
        guard date == PatrolDate.dateString() else { return }
        launchDaily(.practice)
    }

    private func qaGameResult() -> GameResult {
        GameResult(
            mode: model.pendingGameOverArchive ? .daily : .training,
            score: 12840,
            timeSurvived: 93,
            kills: 27,
            medal: "silver",
            sharePng: nil,
            patrolDate: model.pendingGameOverArchive ? PatrolDate.addCivilDays(PatrolDate.dateString(), -5) : nil
        )
    }

    private func startPlay(_ mode: PlayMode, date: String? = nil, unranked: Bool = false) {
        LobbyMusic.shared.pause()
        playLaunch = PlayLaunch(mode: mode, date: date, unranked: unranked)
    }

    /// Flies exactly what the button said. If the day, count or rules moved since it was
    /// drawn, nothing launches and Home refreshes: a practice tap never spends an attempt.
    private func launchDaily(_ shown: DailyOffer) {
        model.syncAttempts()
        guard dailyOffer == shown else {
            Task { await model.refresh() }
            return
        }
        switch shown {
        case .ranked: startPlay(.daily)
        case .practice: startPlay(.daily, unranked: true)
        case .locked: break
        }
    }

    private func openWingmates() {
        showWingmates = true
    }

    private func openAnalytics() {
        if model.isPremium { showAnalytics = true } else { premium = .analytics }
    }

    private func openCalendar() {
        showCalendar = true
    }

    private func syncLaunchPulse() {
        if canLaunchDaily {
            withAnimation(OrionMotion.pulse.repeatForever(autoreverses: true)) {
                launchPulse = true
            }
        } else {
            launchPulse = false
        }
    }

    private var topBar: some View {
        HStack(spacing: 10) {
            PatrolSightMark(size: 28)
            Text("ORION")
                .font(OrionFont.display(28))
                .foregroundStyle(OrionColor.goldGradient)
                .tracking(1)
                .topBarLabel()
            Spacer(minLength: 8)
            Group {
                if model.tier == .free {
                    ActivatePremiumChip { premium = .generic }
                } else {
                    TierBadge(tier: model.tier)
                }
            }
            .topBarLabel()
            if model.isAdmin {
                Button {
                    PreferencesStore.recordingMode.toggle()
                    recordingMode = PreferencesStore.recordingMode
                } label: {
                    Image(systemName: recordingMode ? "record.circle.fill" : "record.circle")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(recordingMode ? OrionColor.alarm : OrionColor.hullGold)
                        .frame(minWidth: OrionLayout.minTap, minHeight: OrionLayout.minTap)
                        .background(OrionColor.deepSpace, in: ChamferedRectangle(chamfer: 8))
                        .overlay {
                            ChamferedRectangle(chamfer: 8)
                                .strokeBorder(recordingMode ? OrionColor.alarm : OrionColor.hullLine, lineWidth: 1)
                        }
                }
                .accessibilityLabel(recordingMode ? "Recording mode on" : "Recording mode")
            }
            NavigationLink {
                SettingsView()
            } label: {
                Text("SETTINGS")
                    .font(OrionFont.body(12, weight: .bold))
                    .foregroundStyle(OrionColor.hullGold)
                    .tracking(2)
                    .topBarLabel()
                    .padding(.horizontal, 12)
                    .frame(minWidth: OrionLayout.minTap, minHeight: OrionLayout.minTap)
                    .background(OrionColor.deepSpace, in: ChamferedRectangle(chamfer: 8))
                    .overlay {
                        ChamferedRectangle(chamfer: 8)
                            .strokeBorder(OrionColor.hullLine, lineWidth: 1)
                    }
            }
            .accessibilityLabel("Settings")
        }
        .accessibilityElement(children: .contain)
    }

    private var pitch: String {
        switch model.rankedAllowance {
        case .unlimited: return "Dodge the swarm. Unlimited Daily runs today. Same run for every pilot."
        case .unknown: return "Dodge the swarm. Same run for every pilot."
        case .capped(let cap):
            return "Dodge the swarm. \(cap == 3 ? "Three" : "\(cap)") attempts. Same run for every pilot."
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("DAILY PATROL")
                .font(OrionFont.body(13, weight: .bold))
                .foregroundStyle(OrionColor.bronze)
                .tracking(2)
            Text(pitch)
                .font(OrionFont.body(16))
                .foregroundStyle(OrionColor.starlight)
            Text("Next patrol in \(PatrolDate.countdown(to: midnight, now: now)) PT")
                .font(OrionFont.body(14))
                .foregroundStyle(OrionColor.bronze)
        }
    }

    private var mutatorCard: some View {
        ChamferedPanel(goldBorder: true, padding: 18) {
            ZStack(alignment: .bottomTrailing) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("TODAY'S BRIEFING")
                        .font(OrionFont.body(12, weight: .bold))
                        .foregroundStyle(OrionColor.bronze)
                        .tracking(2)
                    if model.mutators.isEmpty {
                        Text("CLASSIC DAILY")
                            .font(OrionFont.display(32))
                            .wholeWordTitle()
                            .foregroundStyle(OrionColor.goldGradient)
                    } else {
                        ForEach(model.mutators) { m in
                            Text(m.name)
                                .font(OrionFont.display(32))
                                .wholeWordTitle()
                                .foregroundStyle(OrionColor.goldGradient)
                            Text(m.subline)
                                .font(OrionFont.body(16))
                                .foregroundStyle(OrionColor.starlight)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                PatrolSightMark(size: 40)
                    .opacity(0.10)
                    .offset(x: 10, y: 10)
                    .allowsHitTesting(false)
            }
        }
        .background {
            GoldBloom(diameter: 220)
                .offset(y: 12)
        }
    }

    private var attemptRow: some View {
        HStack(spacing: 8) {
            switch model.rankedAllowance {
            case .unlimited:
                Image(systemName: "infinity")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(OrionColor.hullGold)
                Text("Unlimited today")
                    .font(OrionFont.body(16, weight: .bold))
                    .foregroundStyle(OrionColor.starlight)
            case .unknown:
                Text("Gold Patrol")
                    .font(OrionFont.body(16, weight: .bold))
                    .foregroundStyle(OrionColor.starlight)
            case .capped(let cap):
                ForEach(0..<cap, id: \.self) { i in
                    AttemptPip(available: i < model.attemptsLeft)
                }
                Text(model.attemptsLeft > 0 ? "\(model.attemptsLeft) left today" : "PATROL COMPLETE")
                    .font(OrionFont.body(16, weight: .bold))
                    .foregroundStyle(model.attemptsLeft > 0 ? OrionColor.starlight : OrionColor.alarm)
                    .tracking(model.attemptsLeft > 0 ? 0 : 2)
            }
            Spacer()
            if let name = model.callsign {
                Text(name)
                    .font(OrionFont.body(14, weight: .bold))
                    .foregroundStyle(OrionColor.bronze)
            }
        }
        .frame(minHeight: OrionLayout.minTap)
    }

    private var launchButtons: some View {
        let secondaryColumns = [
            GridItem(.flexible(), spacing: 12),
            GridItem(.flexible(), spacing: 12),
        ]

        let offer = dailyOffer

        return VStack(spacing: 12) {
            Button(offer == .practice ? "Fly Unranked" : "Launch Patrol") { launchDaily(offer) }
                .buttonStyle(OrionButtonStyle(kind: .primary, enabled: canLaunchDaily))
                .disabled(!canLaunchDaily)
                // a new button per offer: a finger already down on the old one launches nothing
                .id("\(patrolDay)-\(offer.rawValue)")
                .background {
                    if canLaunchDaily {
                        ChamferedRectangle(chamfer: 12)
                            .fill(OrionColor.hullGold.opacity(launchPulse ? 0.26 : 0.10))
                            .blur(radius: 16)
                    }
                }
            if offer == .practice {
                Text("Practice today's patrol. Not ranked.")
                    .font(OrionFont.body(14))
                    .foregroundStyle(OrionColor.bronze)
            }
            LazyVGrid(columns: secondaryColumns, spacing: 12) {
                Button("Training Ground") { startPlay(.training) }
                    .buttonStyle(OrionButtonStyle(kind: .secondary))
                if model.attemptsLeft == 0 && !model.isPremium {
                    Button("Unlock Gold Patrol") { premium = .calendar }
                        .buttonStyle(OrionButtonStyle(kind: .secondary))
                }
                Button("Patrol Calendar") { openCalendar() }
                    .buttonStyle(OrionButtonStyle(kind: .secondary))
                Button(action: openWingmates) {
                    HStack(spacing: 6) {
                        Text("Wingmates")
                        if model.pendingFriends > 0 {
                            Circle()
                                .fill(OrionColor.alarm)
                                .frame(width: 8, height: 8)
                        }
                    }
                }
                .buttonStyle(OrionButtonStyle(kind: .secondary))
                .accessibilityLabel("Wingmates")
            }
            Button(FeedbackView.contactLabel) { showFeedback = true }
                .buttonStyle(OrionButtonStyle(kind: .secondary))
        }
    }

    private var boardSummary: some View {
        ChamferedPanel {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("TODAY'S BOARD")
                        .font(OrionFont.body(13, weight: .bold))
                        .foregroundStyle(OrionColor.bronze)
                        .tracking(2)
                    Spacer()
                    NavigationLink("Full Board") {
                        BoardView()
                    }
                    .font(OrionFont.body(16, weight: .bold))
                    .foregroundStyle(OrionColor.hullGold)
                    .frame(minHeight: OrionLayout.minTap)
                }
                if let entries = model.todaysBoard?.entries, !entries.isEmpty {
                    ForEach(Array(entries.prefix(5).enumerated()), id: \.element.id) { idx, row in
                        boardRow(rank: idx + 1, row: row)
                    }
                } else if !model.online {
                    Text("Board is offline.")
                        .font(OrionFont.body(15))
                        .foregroundStyle(OrionColor.bronze)
                } else {
                    Text("No scores yet today.")
                        .font(OrionFont.body(15))
                        .foregroundStyle(OrionColor.bronze)
                }
                if let best = model.myBest {
                    row(label: "Your best", value: "\(best.formatted())" + (model.myRank.map { "  #\($0)" } ?? ""))
                }
            }
        }
    }

    private func boardRow(rank: Int, row: DailyBoardEntry) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("\(rank)")
                .font(OrionFont.display(16, weight: .bold))
                .foregroundStyle(OrionColor.hullGold)
                .frame(width: 22, alignment: .trailing)
            Text(OrionFormat.callsign(row))
                .font(OrionFont.body(15, weight: .bold))
                .foregroundStyle(OrionColor.starlight)
                .lineLimit(1)
            Spacer(minLength: 8)
            if let t = row.bestTime {
                Text(OrionFormat.survived(t))
                    .font(OrionFont.body(13))
                    .foregroundStyle(OrionColor.bronze)
                    .monospacedDigit()
            }
            Text(row.best.formatted())
                .font(OrionFont.display(16, weight: .bold))
                .foregroundStyle(OrionColor.starlight)
                .monospacedDigit()
        }
        .frame(minHeight: 28)
    }

    private func row(label: String, value: String) -> some View {
        HStack {
            Text(label.uppercased())
                .font(OrionFont.body(13, weight: .bold))
                .foregroundStyle(OrionColor.bronze)
            Spacer()
            Text(value)
                .font(OrionFont.display(18, weight: .bold))
                .foregroundStyle(OrionColor.starlight)
                .monospacedDigit()
        }
    }
}

extension PlayMode: Identifiable {
    var id: String { rawValue }
}

private extension View {
    /// Home's top bar stays on one line at any width or text size. It is already full at 375pt, so its
    /// type stops growing at the default size, and shrinks a little where it still does not fit.
    /// On each label, not on the bar: Settings opens from inside it and must keep the pilot's text size.
    func topBarLabel() -> some View {
        lineLimit(1)
            .minimumScaleFactor(0.5)
            .dynamicTypeSize(...DynamicTypeSize.large)
    }
}
