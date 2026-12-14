import SwiftUI

/// Name, date of birth and BVN or NIN, as the naira partner asks for them. Shared by the top-up and the Home card.
struct IdentityFields: View {
    @Binding var identity: TopUpIdentity

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            field {
                TextField("Full name", text: $identity.fullName)
                    .textContentType(.name)
                    .textInputAutocapitalization(.words)
            }
            field {
                DatePicker("Date of birth", selection: $identity.birthDate, in: ...Self.adultCutoff, displayedComponents: .date)
            }
            Picker("ID", selection: $identity.document) {
                Text("BVN").tag(TopUpIdentity.Document.bvn)
                Text("NIN").tag(TopUpIdentity.Document.nin)
            }
            .pickerStyle(.segmented)
            field {
                TextField(identity.document == .bvn ? "11-digit BVN" : "11-digit NIN", text: $identity.number)
                    .keyboardType(.numberPad)
                    .onChange(of: identity.number) { _, typed in
                        let digits = String(typed.filter(\.isNumber).prefix(11))
                        if digits != typed { identity.number = digits }
                    }
            }
        }
    }

    private static var adultCutoff: Date { Calendar.current.date(byAdding: .year, value: -18, to: .now) ?? .now }

    private func field<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .font(.system(size: 16))
            .padding(.horizontal, 14)
            .frame(height: 50)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
    }
}

extension TopUpIdentity {
    static var blank: TopUpIdentity {
        TopUpIdentity(fullName: "", birthDate: Calendar.current.date(byAdding: .year, value: -25, to: .now) ?? .now, document: .bvn, number: "")
    }
}
