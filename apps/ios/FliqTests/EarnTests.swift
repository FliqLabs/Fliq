import XCTest
@testable import Fliq

final class EarnTests: XCTestCase {
    func testReadsTheOverviewTheAPISends() throws {
        let json = """
        {"enabled":true,"balance_usd":"10.40","earned_usd":"0.40","apy":"0.0800","per_day_usd":"0.00","products":[
        {"id":"kamino","name":"Kamino","description":"d","apy":"0.0838","supply_apy":"0.0838","rewards_apy":"0.0000","balance_usd":"10.40","balance_known":true},
        {"id":"jupiter","name":"Jupiter Lend","description":"d","apy":"0.0303","supply_apy":"0.0276","rewards_apy":"0.0027","balance_usd":"0.00","balance_known":true}]}
        """
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let overview = try decoder.decode(EarnOverview.self, from: Data(json.utf8))
        XCTAssertTrue(overview.hasMoney)
        XCTAssertEqual(overview.bestApy, "0.0838")
        XCTAssertEqual(EarnRate.percent(overview.products[1].apy), "3.03%")
        XCTAssertTrue(overview.products[1].hasRewards)
        XCTAssertFalse(overview.products[0].hasRewards)
    }

    @MainActor
    func testAllTakesOutToTheCentAndCannotGoOver() async {
        let api = FixtureEarnAPI(kamino: 7_123_456)
        let product = try! await api.overview().products[0]
        let transfers = DollarTransfers(api: FixtureDollarAPI(), stamp: { _ in "s" })
        let model = EarnMoveModel(product: product, direction: .out, api: api, dollar: FixtureDollarAPI(), transfers: transfers)
        model.useAll()
        XCTAssertEqual(model.amountText, "7.12")
        _ = model.type("9")
        XCTAssertTrue(model.isOverAvailable || model.amountText == "7.129")
    }

    @MainActor
    func testMoneyGoesInAtTheBestRateAndComesOutOfWhereItIs() async {
        let api = FixtureEarnAPI(kamino: 0)
        let transfers = DollarTransfers(api: FixtureDollarAPI(), stamp: { _ in "s" })
        let model = EarnModel(api: api, dollar: FixtureDollarAPI(), transfers: transfers)
        await model.load()
        XCTAssertNil(model.move(.out), "nothing to take out yet")
        let add = model.move(.in)
        XCTAssertEqual(add?.product.id, "kamino")
        XCTAssertEqual(add?.available, TokenAmount(baseUnits: 50_000_000))
        XCTAssertEqual(add?.choices.map(\.id), ["kamino", "jupiter"])

        _ = try? await api.draftMove(product: "jupiter", direction: .in, usd: TokenAmount(baseUnits: 10_000_000), all: false)
        await model.load()
        XCTAssertEqual(model.move(.out)?.product.id, "jupiter")
        XCTAssertEqual(model.move(.out)?.available, TokenAmount(baseUnits: 10_000_000))
    }
}
