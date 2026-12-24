export const landingContainer = "mx-auto w-full max-w-[1264px] px-5 sm:px-8";

export const sectionTitle =
  "text-[32px] leading-[1.06] font-medium tracking-[-0.045em] text-balance sm:text-[40px] lg:text-[50px]";

const pillBase =
  "inline-flex items-center justify-center rounded-full font-medium tracking-[-0.01em] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export const pill = {
  primary: `${pillBase} bg-ink text-white hover:bg-[#2b2b36]`,
  light: `${pillBase} bg-white text-ink hover:bg-white/85`,
  ghost: `${pillBase} border border-white/20 text-white hover:bg-white/10`,
  secondary: `${pillBase} border border-black/10 bg-white text-ink hover:border-black/25`,
};

export const pageTitle =
  "text-[clamp(42px,6.4vw,84px)] leading-[0.98] font-medium tracking-[-0.055em] text-balance";

export const lead = "text-[17px] leading-[1.55] tracking-[-0.01em] text-ink-soft";
