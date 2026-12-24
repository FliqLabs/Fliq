import type { ReactNode } from "react";
import { landingContainer, pageTitle } from "../landing/styles";
import { PublicPage } from "./public-page";

export type LegalSection = { title: string; paragraphs?: string[]; items?: string[] };

const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-");

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      id={slug(title)}
      className="scroll-mt-28 border-t border-black/[0.08] py-9 text-[17px] leading-[1.65] text-[#3d3d47]"
    >
      <h2 className="text-[24px] leading-tight font-medium tracking-[-0.035em] text-ink">{title}</h2>
      {children}
    </section>
  );
}

export function LegalPage({
  title,
  updated,
  sections,
  contact,
}: {
  title: string;
  updated: string;
  sections: LegalSection[];
  contact: ReactNode;
}) {
  return (
    <PublicPage>
      <div className={`${landingContainer} pt-32 pb-28 lg:pt-40`}>
        <h1 className={pageTitle}>{title}</h1>
        <p className="mt-5 text-[15px] text-ink-soft">Last updated {updated}</p>
        <div className="mt-14 grid gap-14 lg:mt-20 lg:grid-cols-[280px_minmax(0,720px)] lg:gap-24">
          <nav
            aria-label="On this page"
            className="top-24 hidden max-h-[calc(100svh-120px)] self-start overflow-y-auto lg:sticky lg:block"
          >
            <ul className="space-y-2.5 text-[15px] text-ink-soft">
              {[...sections.map((section) => section.title), "Contact"].map((heading) => (
                <li key={heading}>
                  <a
                    href={`#${slug(heading)}`}
                    className="rounded hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                  >
                    {heading}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <article>
            {sections.map(({ title: heading, paragraphs, items }) => (
              <Section key={heading} title={heading}>
                {paragraphs?.map((text) => (
                  <p key={text} className="mt-4">
                    {text}
                  </p>
                ))}
                {items && (
                  <ul className="mt-4 list-disc space-y-2.5 pl-5 marker:text-accent">
                    {items.map((text) => (
                      <li key={text}>{text}</li>
                    ))}
                  </ul>
                )}
              </Section>
            ))}
            <Section title="Contact">
              <p className="mt-4">{contact}</p>
            </Section>
          </article>
        </div>
      </div>
    </PublicPage>
  );
}
