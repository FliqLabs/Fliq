import CryptoKit
import XCTest
@testable import Fliq

final class DollarAppTests: XCTestCase {
    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try FliqJSON.decoder().decode(T.self, from: Data(json.utf8))
    }

    func testDecodesTheSpecBalance() throws {
        let balance = try decode(DollarBalance.self, #"{"usd":"50.00","on_the_way_usd":"0.00","home":null}"#)
        XCTAssertEqual(balance, DollarBalance(usd: "50.00", onTheWayUsd: "0.00", home: nil))
    }

    func testDecodesTheSpecDraftAndKeepsTheBodyByteForByte() throws {
        let body = #"{\"type\":\"ACTIVITY_TYPE_SOL_SEND_TRANSACTION_V2\",\"timestampMs\":\"1797030000000\"}"#
        let draft = try decode(DollarSendDraft.self, """
        {"send_id":"sos_01m9kd2x4c8t7q6n5r3w2y1z0a","to_name":"Tobi A.","usd":"50.00","fee_usd":"0.00",
         "receive":{"amount":"50.00","currency":"USD"},
         "approval":{"body":"\(body)","rp_id":"fliq.cash","credential_ids":["AAAAAAAAAAAAAAAAAAAAAA"]}}
        """)
        XCTAssertEqual(draft.toName, "Tobi A.")
        XCTAssertEqual(draft.approval.body, #"{"type":"ACTIVITY_TYPE_SOL_SEND_TRANSACTION_V2","timestampMs":"1797030000000"}"#)
        XCTAssertEqual(draft.approval.rpId, "fliq.cash")
    }

    func testDecodesTheSpecApproval() throws {
        let result = try decode(DollarSendResult.self, #"{"send_id":"sos_01m9kd2x4c8t7q6n5r3w2y1z0a","state":"sending"}"#)
        XCTAssertEqual(result.state, .sending)
    }

    func testTheChallengeIsTheHexDigestOfTheBodyAsText() {
        let body = #"{"a":1}"#
        let hex = SHA256.hash(data: Data(body.utf8)).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(PasskeyStamp.challenge(for: body), Data(hex.utf8))
        XCTAssertEqual(PasskeyStamp.challenge(for: body).count, 64)
    }

    func testTheStampCarriesTurnkeysFourFieldsInBase64URL() throws {
        let stamp = try PasskeyStamp.encode(
            authenticatorData: Data([0xfb, 0xff]), clientDataJSON: Data("{}".utf8), credentialID: Data([1, 2]), signature: Data([0xff])
        )
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(stamp.utf8)) as? [String: String])
        XCTAssertEqual(fields, ["authenticatorData": "-_8", "clientDataJson": "e30", "credentialId": "AQI", "signature": "_w"])
    }

    func testDollarsRoundToTheCentWithSeparators() {
        XCTAssertEqual(DollarWords.dollars("1234.5"), "$1,234.50")
        XCTAssertEqual(DollarWords.dollars("0.004999"), "$0.00")
        XCTAssertEqual(DollarWords.dollars("0.005"), "$0.01")
        XCTAssertEqual(DollarWords.dollars("junk"), "$0.00")
    }

    func testActivityReadsInPlainWordsWithoutCryptoNames() {
        let item = ActivityItem(
            activityId: "a", kind: .transferIn, status: "received", at: .now,
            party: .init(name: "olien.fliqaccount.near", nearAccount: nil, institution: nil, accountLast4: nil, photoUrl: nil),
            provider: nil, agent: nil, local: nil, usd: "5.00", token: "5 USDC", seconds: nil, reason: nil, refId: "r"
        )
        let line = DollarWords.line(item)
        XCTAssertEqual(line.title, "From someone")
        XCTAssertEqual(line.amount, "+$5.00")
        XCTAssertEqual(line.status, "Done")
        XCTAssertFalse(DollarWords.showsCrypto(line.title + line.amount + line.status))
    }

    func testAStoppedCashOutShowsNoSign() {
        let item = ActivityItem(
            activityId: "b", kind: .payout, status: "refunded", at: .now,
            party: .init(name: "Ada Obi", nearAccount: nil, institution: "GTBank", accountLast4: "1234", photoUrl: nil),
            provider: "paycrest", agent: nil, local: nil, usd: "20.00", token: nil, seconds: nil, reason: nil, refId: "r"
        )
        XCTAssertEqual(DollarWords.line(item), .init(title: "To Ada Obi at GTBank", amount: "$20.00", status: "Returned to you", incoming: false, stopped: true))
    }

    func testTheScreensSayNothingAboutChainsOrTokens() throws {
        let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Fliq/Features/Dollar")
        let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).filter { $0.pathExtension == "swift" }
        XCTAssertFalse(files.isEmpty)
        let quoted = try Regex(#""([^"\\]|\\.)*""#)
        for file in files {
            let source = try String(contentsOf: file, encoding: .utf8)
            for match in source.matches(of: quoted) {
                let text = String(source[match.range])
                XCTAssertFalse(DollarWords.showsCrypto(text), "\(file.lastPathComponent): \(text)")
            }
        }
    }

    @MainActor
    func testTheFlagIsOffByDefault() {
        XCTAssertNil(AppEnvironment(api: FixtureClient()).dollar)
        XCTAssertNil(AppEnvironment(api: FixtureClient(), dollarAPI: FixtureDollarAPI()).dollar, "The API alone keeps today's screens")
        XCTAssertNotNil(AppEnvironment(api: FixtureClient(), dollarAPI: FixtureDollarAPI(), dollarApp: true).dollar)
    }

    @MainActor
    func testTheFixtureBalanceShowsAfterARefresh() async {
        let model = DollarModel(api: FixtureDollarAPI(), fliq: FixtureClient(), defaults: UserDefaults(suiteName: "dollar-tests")!)
        model.forget()
        await model.refresh()
        XCTAssertEqual(model.available, TokenAmount(baseUnits: 50_000_000))
        XCTAssertNotNil(model.aboutNaira)
    }

    private func item(
        _ id: String, _ kind: ActivityItem.Kind, _ status: String = "sent", usd: String, minutesAgo: Double,
        name: String, account: String? = nil, institution: String? = nil, last4: String? = nil
    ) -> ActivityItem {
        ActivityItem(
            activityId: id, kind: kind, status: status, at: Date(timeIntervalSince1970: 1_797_000_000 - minutesAgo * 60),
            party: .init(name: name, nearAccount: account, institution: institution, accountLast4: last4, photoUrl: nil),
            provider: nil, agent: nil, local: nil, usd: usd, token: nil, seconds: nil, reason: nil, refId: id
        )
    }

    private let mum = VerifiedAccount(bank: "GTBank", number: "••••4821", accountName: "Mum", institution: "GTBINGLA", recipientId: "rcp_mum")

    private var history: [ActivityItem] {
        [
            item("a1", .transferOut, usd: "20.00", minutesAgo: 300, name: "Ada Obi", account: "ada.fliqaccount.near"),
            item("m1", .payout, "paid", usd: "30.00", minutesAgo: 200, name: "Mum", institution: "GTBINGLA", last4: "4821"),
            item("a2", .transferIn, "received", usd: "5.00", minutesAgo: 100, name: "ada.fliqaccount.near", account: "ada.fliqaccount.near"),
            item("a3", .transferOut, "failed", usd: "50.00", minutesAgo: 50, name: "Ada Obi", account: "ada.fliqaccount.near"),
            item("d1", .deposit, "received", usd: "100.00", minutesAgo: 10, name: "From your bank"),
        ]
    }

    func testPeopleAreEveryonePaidOrPaidByMostRecentFirstEachOnce() {
        let people = DollarPeople.recent(history, banks: [mum])
        XCTAssertEqual(people.map(\.id), ["person:ada", "bank:rcp_mum"])
        XCTAssertEqual(people.first?.recipient, .person("ada"))
        XCTAssertEqual(people.last?.recipient, .bank(recipientId: "rcp_mum"))
        XCTAssertEqual(people.last?.detail, "GTBank •••• 4821")
    }

    func testABankPayoutWithNoSavedAccountIsNotSomeoneToPayAgain() {
        XCTAssertEqual(DollarPeople.recent(history, banks: []).map(\.id), ["person:ada"])
    }

    func testAThreadIsOnePersonsPaymentsOldestFirst() throws {
        let ada = try XCTUnwrap(DollarPeople.recent(history, banks: [mum]).first)
        let thread = DollarPeople.thread(with: ada, in: history, banks: [mum])
        XCTAssertEqual(thread.map(\.id), ["a1", "a2", "a3"])
        XCTAssertEqual(thread.map(DollarPeople.bubbleStatus), ["Delivered", "Received", "Didn't go through"])
    }

    func testAgainIsTheLastAmountThatActuallyWentToThem() throws {
        let ada = try XCTUnwrap(DollarPeople.recent(history, banks: [mum]).first)
        let thread = DollarPeople.thread(with: ada, in: history, banks: [mum])
        XCTAssertEqual(DollarPeople.lastSent(in: thread), TokenAmount(baseUnits: 20_000_000))
    }

    func testTheAgainAmountComesFirstAndIsNotRepeated() {
        let quick = DollarPeople.quickAmounts(again: TokenAmount(baseUnits: 20_000_000))
        XCTAssertEqual(quick.map(\.label), ["$20 again", "$5", "$10", "$50"])
        XCTAssertEqual(DollarPeople.quickAmounts(again: nil).map(\.label), ["$5", "$10", "$20", "$50"])
        XCTAssertEqual(DollarPeople.quickAmounts(again: TokenAmount(baseUnits: 12_500_000)).first?.label, "$12.50 again")
    }

    func testATypedNameBecomesSomeoneNewToPay() {
        XCTAssertEqual(DollarPerson.handle(" @Ada ")?.recipient, .person("ada"))
        XCTAssertNil(DollarPerson.handle("  @ "))
    }
}
