import SwiftUI
import UIKit

/// The words above a receipt: a small line, then the headline in two short lines.
struct WrappedHeadline: View {
    let slide: WrappedStory.Slide
    var size: CGFloat = 36

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(slide.eyebrow)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(.white.opacity(0.68))
            Text(slide.title)
                .font(.system(size: size, weight: .bold, design: .rounded))
                .tracking(-1)
                .foregroundStyle(.white)
                .lineLimit(2)
                .minimumScaleFactor(0.6)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// One slide as it plays: the headline comes up, the receipt feeds out of a slot the way a till prints one, the
/// figure counts up, and on the last slide the stamp lands.
struct WrappedPage: View {
    let slide: WrappedStory.Slide
    let story: WrappedStory
    @State private var isPrinted = false
    @State private var count = 0.0
    @State private var isStamped = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Further than the tallest receipt, so every receipt starts fully inside the slot.
    private static let feed: CGFloat = 520

    var body: some View {
        VStack(alignment: .leading, spacing: 26) {
            WrappedHeadline(slide: slide)
                .opacity(isPrinted ? 1 : 0)
                .offset(y: isPrinted ? 0 : 12)
            WrappedTicket(slide: slide, story: story, count: count, isStamped: isStamped)
                .offset(y: isPrinted ? 0 : -Self.feed)
                .clipped()
                .overlay(alignment: .top) { slot }
        }
        .task {
            guard !reduceMotion else {
                isPrinted = true
                count = 1
                isStamped = true
                return
            }
            withAnimation(.smooth(duration: 0.85)) { isPrinted = true }
            withAnimation(.easeOut(duration: 1.1).delay(0.5)) { count = 1 }
            // The paper ticks out, a little softer each time.
            let paper = UIImpactFeedbackGenerator(style: .soft)
            for tick in 0..<6 {
                paper.impactOccurred(intensity: 0.55 - Double(tick) * 0.06)
                try? await Task.sleep(for: .milliseconds(105))
                if Task.isCancelled { return }
            }
            guard slide.scene == .summary else { return }
            try? await Task.sleep(for: .milliseconds(650))
            if Task.isCancelled { return }
            withAnimation(.spring(duration: 0.32, bounce: 0.5)) { isStamped = true }
            UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
        }
    }

    /// The slot the paper comes out of. It is gone once the receipt is out.
    private var slot: some View {
        Capsule()
            .fill(.black.opacity(0.6))
            .overlay(Capsule().strokeBorder(.white.opacity(0.14), lineWidth: 0.5))
            .frame(height: 8)
            .padding(.horizontal, -6)
            .offset(y: -4)
            .opacity(isPrinted ? 0 : 1)
            .animation(.easeOut(duration: 0.3).delay(isPrinted ? 0.75 : 0), value: isPrinted)
    }
}

/// A slide as a picture to send: the headline, the finished receipt and where it came from, 9 by 16 for a status or
/// a story. Still, and with the other person kept to a first name.
struct WrappedShareCard: View {
    let slide: WrappedStory.Slide
    let story: WrappedStory

    static let width: CGFloat = 360
    static let height: CGFloat = 640

    var body: some View {
        ZStack {
            WrappedGround(palette: .of(slide.scene), isMoving: false)
            VStack(alignment: .leading, spacing: 0) {
                WrappedHeadline(slide: slide, size: 34)
                Spacer(minLength: 14)
                WrappedTicket(slide: slide, story: story, isForSharing: true)
                Spacer(minLength: 14)
                WrappedFooter(year: story.year)
            }
            .padding(.horizontal, 24)
            .padding(.top, 44)
            .padding(.bottom, 24)
        }
        .frame(width: Self.width, height: Self.height)
        .environment(\.colorScheme, .dark)
    }
}

/// The line at the bottom of a slide and of every shared picture.
struct WrappedFooter: View {
    let year: Int

    var body: some View {
        HStack {
            Wordmark(size: 17)
            Spacer()
            Text("fliq.cash · \(String(year))")
                .font(.system(size: 12))
                .foregroundStyle(.white.opacity(0.6))
        }
    }
}

@MainActor
enum WrappedPictures {
    /// The slide as a sharp PNG in the temporary folder.
    static func picture(of slide: WrappedStory.Slide, in story: WrappedStory) throws -> URL {
        let renderer = ImageRenderer(content: WrappedShareCard(slide: slide, story: story))
        renderer.scale = 3
        guard let data = renderer.uiImage?.pngData() else { throw CocoaError(.fileWriteUnknown) }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("wrapped", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appendingPathComponent("fliq-wrapped-\(story.year)-\(slide.scene.rawValue).png")
        try data.write(to: url, options: .atomic)
        return url
    }

    static func caption(_ story: WrappedStory) -> String {
        "My \(story.year) on fliq. Get yours at fliq.cash"
    }

    /// Opens the iPhone's own share sheet over whatever is on screen. False when there is nothing to open it over.
    static func present(_ items: [Any], onDone: @escaping @MainActor () -> Void) -> Bool {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        guard var top = scene?.keyWindow?.rootViewController else { return false }
        while let next = top.presentedViewController { top = next }
        let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
        sheet.completionWithItemsHandler = { _, _, _, _ in
            Task { @MainActor in onDone() }
        }
        // An iPad shows it as a popover, which needs somewhere to point.
        sheet.popoverPresentationController?.sourceView = top.view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.maxY - 120, width: 1, height: 1)
        top.present(sheet, animated: true)
        return true
    }
}
