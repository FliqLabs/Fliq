import SwiftUI

/// The receipt for a settled payout. Opened at the end of Pay, and from Activity.
struct PaidView: View {
    let payout: Payout
    /// True right after the person paid: plays the celebration and shows Done instead of a back button.
    var justSent = false
    @Environment(AppEnvironment.self) private var environment
    @State private var showingNotReceived = false

    var body: some View {
        VStack(spacing: 0) {
            SentCelebration(
                symbol: payout.currency.symbol,
                amount: Double(payout.receive),
                decimals: 0,
                badge: .flag((Country.allCases.first { $0.currency == payout.currency } ?? .ng).flag),
                caption: "landed in \(payout.accountName)'s \(payout.institutionName) account" + (settledLine.map { "\n\($0)" } ?? ""),
                animated: justSent
            ) {
                DetailCard {
                    DetailRow("Sent", "$" + payout.amount.decimalString)
                    DetailRow("Rate after fees", "$1 = " + Money.rate(payout.rate, payout.currency))
                    DetailRow("Paid out by", payout.provider.displayName, isLast: payout.bankReference == nil)
                    if let reference = payout.bankReference {
                        DetailRow(label: payout.currency == .ngn ? "NIP session" : "Reference", isLast: true) {
                            Text(reference).font(.system(size: 13, design: .monospaced))
                        }
                    }
                }
                .padding(.top, 16)
            }
            .padding(.top, 24)

            ReceiptShareButton(document: ReceiptDocument(payout: payout)) {
                IconLabel("Share receipt", icon: "square.and.arrow.up")
                    .font(.system(size: 15, weight: .medium))
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .fliqGlass(RoundedRectangle(cornerRadius: 14))
            }
            .foregroundStyle(Theme.textPrimary)
            .padding(.top, 10)

            Spacer()

            Button("Not received yet?") { showingNotReceived = true }
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
                .frame(height: 40)
                .padding(.bottom, 14)
        }
        .fliqScreen("Paid")
        .navigationBarBackButtonHidden(justSent)
        .toolbar {
            if justSent {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { environment.router.reset() }
                        .fontWeight(.semibold)
                }
            }
        }
        .sheet(isPresented: $showingNotReceived) {
            NotReceivedSheet(payout: payout)
                .presentationDetents([.medium])
        }
    }

    private var settledLine: String? {
        guard let settled = payout.history.last(where: { $0.state == .settled }) else { return nil }
        let time = settled.at.formatted(date: .omitted, time: .standard)
        guard let seconds = payout.seconds else { return time }
        return "\(time) · \(seconds) seconds"
    }
}

extension Payout {
    var institutionName: String {
        Institution.name(for: account.bank) ?? "bank"
    }
}
