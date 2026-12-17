import SwiftUI

/// Settings, Add account: type the number, the bank finds itself and confirms the name, save it. Nothing is paid.
/// With no account of your own yet, the first one saved becomes yours.
struct AddAccountView: View {
    @State private var entry: AccountEntry
    @State private var method: SendMethod = .bank
    /// Top-ups refund in naira, so that sheet only offers Nigeria.
    var nigeriaOnly = false
    var title = "Add account"
    let onSave: (VerifiedAccount) -> Void

    init(api: any FliqAPI, nigeriaOnly: Bool = false, title: String = "Add account", onSave: @escaping (VerifiedAccount) -> Void) {
        _entry = State(initialValue: AccountEntry(api: api))
        self.nigeriaOnly = nigeriaOnly
        self.title = title
        self.onSave = onSave
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if !nigeriaOnly {
                        CountryChips(selected: entry.country) { country in
                            method = SendMethodView.methods(for: country)[0]
                            Task { await entry.choose(country) }
                        }
                        .padding(.top, 20)
                    }

                    if SendMethodView.methods(for: entry.country).count > 1 {
                        Picker("Kind", selection: $method) {
                            Text("Bank account").tag(SendMethod.bank)
                            Text("Mobile money").tag(SendMethod.mobileMoney)
                        }
                        .pickerStyle(.segmented)
                        .padding(.top, 16)
                    }

                    FindAccountFields(entry: entry, country: entry.country, method: method)
                        .id("\(entry.country)-\(method)")
                }
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)

            Button("Save account") {
                if let verified = entry.verified { onSave(verified) }
            }
            .buttonStyle(PrimaryButtonStyle(filled: true))
            .disabled(entry.verified == nil)
            .padding(.bottom, 12)
        }
        .fliqScreen(title)
        .task { await entry.loadInstitutions() }
        .onChange(of: method) { entry.number = "" }
    }
}
