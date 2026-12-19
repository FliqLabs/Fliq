import SwiftUI
import UIKit

/// Money in from another wallet or exchange: pick the network, then copy, share or scan the address.
/// Laid out like Plasma's receive screen: the network under the title, one card with the address and its QR code, then
/// what to know before sending.
struct DollarReceiveView: View {
    @State var model: DollarReceiveModel
    var name: String?
    @Environment(\.dismiss) private var dismiss
    @State private var choosing = false
    @State private var copied = false

    var body: some View {
        NavigationStack {
            Group {
                switch model.load {
                case .loading: ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                case .failed: failed
                case .ready: content
                }
            }
            .padding(.horizontal, 16)
            .fliqScreen()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                if let address = model.address, model.wallet?.canReceive != false {
                    ToolbarItem(placement: .primaryAction) {
                        ShareLink(item: address) { Image(systemName: "square.and.arrow.up") }
                    }
                }
            }
            .sheet(isPresented: $choosing) { networkList }
            .task { await model.start() }
            .task { await model.follow() }
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Receive \(model.source.token)").font(.system(size: 28, weight: .bold))
                Button { choosing = true } label: {
                    HStack(spacing: 6) {
                        Text("on the").foregroundStyle(Theme.textSecondary)
                        Image(model.source.chainImage).resizable().frame(width: 18, height: 18).clipShape(Circle())
                        Text("\(model.source.chain) network").fontWeight(.semibold)
                        Image(systemName: "chevron.up.chevron.down").font(.system(size: 12, weight: .semibold))
                    }
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.textPrimary)
                }
                .accessibilityLabel("Network: \(model.source.chain). Change network")
            }
            card
            details
            if let arrival = model.arrival {
                Label(arrival, systemImage: "arrow.down.circle.fill")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.confirmed)
            }
            if let problem = model.problem {
                Text(problem).font(.system(size: 14)).foregroundStyle(Theme.warning)
            }
            Text(model.note)
                .font(.system(size: 13))
                .foregroundStyle(Theme.textMuted)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            if model.isClosed {
                Button("Get a new address") { Task { await model.pick(model.source) } }
                    .buttonStyle(PrimaryButtonStyle(filled: true))
                    .disabled(model.isReserving)
            } else {
                Button(copied ? "Copied" : "Copy address") {
                    guard let address = model.address else { return }
                    UIPasteboard.general.string = address
                    copied = true
                    Task { try? await Task.sleep(for: .seconds(2)); copied = false }
                }
                .buttonStyle(PrimaryButtonStyle(filled: true))
                .disabled(model.address == nil || model.wallet?.canReceive == false)
            }
        }
        .padding(.top, 8)
    }

    private var card: some View {
        HStack(alignment: .center, spacing: 14) {
            VStack(alignment: .leading, spacing: 14) {
                if let name {
                    HStack(spacing: 8) {
                        FliqUserMark(size: 22)
                        Text("@\(name.split(separator: ".").first.map(String.init) ?? name)").font(.system(size: 15, weight: .semibold))
                    }
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text("Address").font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                    if let address = model.address {
                        Text(short(address)).font(.system(size: 15, design: .monospaced))
                    } else if model.isClosed {
                        Text("Closed").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.textSecondary)
                    } else if model.isReserving {
                        Text("Getting your address…").font(.system(size: 15)).foregroundStyle(Theme.textSecondary)
                    } else {
                        Text("Pick a network").font(.system(size: 15)).foregroundStyle(Theme.textSecondary)
                    }
                }
                if model.wallet?.canReceive == false {
                    Text("Your account is still being set up. Try again in a minute.")
                        .font(.system(size: 13)).foregroundStyle(Theme.warning)
                }
            }
            Spacer(minLength: 0)
            ZStack {
                if let address = model.address, model.wallet?.canReceive != false {
                    QRCode(text: address, color: Theme.textPrimary) { Image(model.source.chainImage).resizable().frame(width: 24, height: 24).clipShape(Circle()) }
                } else if model.isClosed {
                    Image(systemName: "lock.fill").font(.system(size: 28)).foregroundStyle(Theme.textMuted)
                } else {
                    ProgressView()
                }
            }
            .frame(width: 112, height: 112)
        }
        .padding(16)
        .fliqGlass(RoundedRectangle(cornerRadius: 20, style: .continuous))
    }

    private var details: some View {
        VStack(spacing: 0) {
            row("USD equivalent", "1 \(model.source.token) ≈ $1.00")
            row("Minimum amount", model.minimum)
            row("Fees", model.fee)
            row("Arrives in", model.source.eta.replacingOccurrences(of: "~", with: "about "), last: true)
        }
        .fliqGlass(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func row(_ title: String, _ value: String, last: Bool = false) -> some View {
        HStack {
            Text(title).foregroundStyle(Theme.textSecondary)
            Spacer()
            Text(value).fontWeight(.medium)
        }
        .font(.system(size: 15))
        .padding(.horizontal, 16)
        .frame(height: 48)
        .overlay(alignment: .bottom) {
            if !last { Rectangle().fill(Theme.hairline).frame(height: 1).padding(.leading, 16) }
        }
    }

    private var networkList: some View {
        NavigationStack {
            List {
                ForEach(["usdc", "usdt"], id: \.self) { token in
                    let items = model.networks.filter { $0.tokenId == token }
                    if !items.isEmpty {
                        Section(token.uppercased()) {
                            ForEach(items) { source in
                                Button {
                                    choosing = false
                                    Task { await model.pick(source) }
                                } label: {
                                    HStack(spacing: 12) {
                                        Image(source.chainImage).resizable().frame(width: 32, height: 32).clipShape(Circle())
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(source.chain).font(.system(size: 16, weight: .semibold))
                                            Text(source.eta).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                                        }
                                        Spacer()
                                        if source.id == model.source.id {
                                            Image(systemName: "checkmark").foregroundStyle(Theme.confirmed)
                                        }
                                    }
                                    .foregroundStyle(Theme.textPrimary)
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Choose network")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { choosing = false } } }
        }
        .presentationDetents([.large])
    }

    private var failed: some View {
        VStack(spacing: 14) {
            Spacer()
            Text("We couldn't load your address. Try again in a moment.").foregroundStyle(Theme.textSecondary)
            Button("Try again") { Task { await model.start() } }.buttonStyle(PrimaryButtonStyle())
            Spacer()
        }
        .frame(maxWidth: .infinity)
    }

    private func short(_ address: String) -> String {
        address.count > 14 ? "\(address.prefix(6))…\(address.suffix(5))" : address
    }
}
