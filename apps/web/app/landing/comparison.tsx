import { checkedOn, compareRows, compareSources, competitors, type Cell } from "./compare";
import { ScrollTitle } from "./scroll-title";
import { landingContainer } from "./styles";

function Mark({ cell }: { cell: Cell }) {
  if (cell !== "yes") {
    return (
      <span className="text-[13px] text-ink-soft">{cell === "rate-only" ? "Rate only" : "Not listed"}</span>
    );
  }
  return (
    <span className="mx-auto grid size-7 place-items-center rounded-full bg-[#ebe6ff] text-accent">
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        role="img"
        aria-label="Yes"
      >
        <path d="M20 6 9 17l-5-5" />
      </svg>
    </span>
  );
}

function Sources() {
  return (
    <details className="mt-3 text-[13px] text-ink-soft">
      <summary className="w-fit cursor-pointer text-ink hover:underline">Sources</summary>
      <ul className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {compareSources.map(({ app, links }) => (
          <li key={app}>
            <p className="font-medium text-ink">{app}</p>
            <ul className="mt-1.5 space-y-1.5">
              {links.map(({ href, label }) => (
                <li key={href}>
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="underline decoration-black/20 underline-offset-2 hover:text-ink"
                  >
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function Comparison() {
  return (
    <section id="compare" className={`${landingContainer} scroll-mt-4 pt-24 lg:pt-36`}>
      <div className="reveal max-w-[640px]">
        <ScrollTitle>How fliq compares</ScrollTitle>
        <p className="mt-5 max-w-[500px] text-[17px] leading-[1.55] tracking-[-0.01em] text-ink-soft">
          Apps people in Nigeria use to hold dollars, checked against what each says on its own website.
        </p>
      </div>
      <div
        role="region"
        aria-label="Comparison table"
        tabIndex={0}
        className="reveal mt-12 overflow-x-auto rounded-[28px] border border-black/[0.08] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <table className="w-full min-w-[760px] text-[15px]">
          <thead>
            <tr className="border-b border-black/[0.08]">
              <th scope="col" className="w-[34%] px-6 py-5 text-left font-normal text-ink-soft">
                What matters
              </th>
              <th scope="col" className="bg-[#f6f4ff] px-4 py-5 font-medium text-accent">
                fliq
              </th>
              {competitors.map(({ key, name }) => (
                <th key={key} scope="col" className="px-4 py-5 font-medium">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.08] text-center">
            {compareRows.map((row) => (
              <tr key={row.label}>
                <th scope="row" className="px-6 py-5 text-left leading-[1.4] font-normal">
                  {row.label}
                </th>
                <td className="bg-[#f6f4ff] px-4">
                  <Mark cell={row.fliq} />
                </td>
                {competitors.map(({ key }) => (
                  <td key={key} className="px-4">
                    <Mark cell={row[key]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-5 text-[13px] leading-[1.5] text-ink-soft">
        Not listed means we could not find it on that company&apos;s own website or help center on {checkedOn}
        .
      </p>
      <Sources />
    </section>
  );
}
