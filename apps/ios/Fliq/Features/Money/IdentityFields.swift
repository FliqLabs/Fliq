import SwiftUI

/// Name, date of birth and BVN or NIN, as the naira partner asks for them. Shared by the top-up and the Home card.
struct IdentityFields: View {
    @Binding var identity: TopUpIdentity

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                field("First name") {
                    TextField("First name", text: $identity.firstName)
                        .textContentType(.givenName)
                        .textInputAutocapitalization(.words)
                }
                field("Last name") {
                    TextField("Last name", text: $identity.lastName)
                        .textContentType(.familyName)
                        .textInputAutocapitalization(.words)
                }
            }
            field("Date of birth") {
                DatePicker("Date of birth", selection: $identity.birthDate, in: ...Self.adultCutoff, displayedComponents: .date)
                    .labelsHidden()
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            Picker("ID", selection: $identity.document) {
                Text("BVN").tag(TopUpIdentity.Document.bvn)
                Text("NIN").tag(TopUpIdentity.Document.nin)
            }
            .pickerStyle(.segmented)
            VStack(alignment: .leading, spacing: 6) {
                field(identity.document == .bvn ? "BVN" : "NIN") {
                    TextField("11 digits", text: $identity.number)
                        .keyboardType(.numberPad)
                        .monospacedDigit()
                        .onChange(of: identity.number) { _, typed in
                            let digits = String(typed.filter(\.isNumber).prefix(11))
                            if digits != typed { identity.number = digits }
                        }
                }
                Text(hint)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.textTertiary)
                    .padding(.leading, 4)
            }
        }
    }

    private var hint: String {
        switch identity.document {
        case .bvn: "11 digits, the same number every Nigerian bank has for you."
        case .nin: "11 digits. On your NIN slip, or dial *346# (NIMC charges ₦20)."
        }
    }

    private static var adultCutoff: Date { Calendar.current.date(byAdding: .year, value: -18, to: .now) ?? .now }

    private func field<Content: View>(_ label: String, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.textSecondary).padding(.leading, 4)
            content()
                .font(.system(size: 16))
                .padding(.horizontal, 14)
                .frame(height: 50)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
        }
    }
}

extension TopUpIdentity {
    static var blank: TopUpIdentity {
        TopUpIdentity(
            firstName: "", lastName: "", birthDate: Calendar.current.date(byAdding: .year, value: -25, to: .now) ?? .now,
            document: .bvn, number: ""
        )
    }
}
