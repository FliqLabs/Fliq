import Foundation

protocol WrappedAPI: Sendable {
    /// The signed-in user's year on fliq.
    func wrapped() async throws -> Wrapped
}

struct HTTPWrappedAPI: WrappedAPI {
    let client: HTTPClient

    func wrapped() async throws -> Wrapped {
        try await client.send("GET", "wrapped")
    }
}

/// The sample build: the fixture year.
struct FixtureWrappedAPI: WrappedAPI {
    var bundle: Bundle = .main

    func wrapped() async throws -> Wrapped {
        try FixtureClient(bundle: bundle).load("wrapped.year")
    }
}

/// No year to show: what a UI test gets unless it asks for the sample one.
struct NoWrappedAPI: WrappedAPI {
    func wrapped() async throws -> Wrapped {
        throw APIError.unexpected(status: 404)
    }
}
