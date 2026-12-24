import { LandingFooter } from "../landing/landing-footer";
import { LandingHeader } from "../landing/landing-header";
import { SmoothScroll } from "../landing/smooth-scroll";
import "../landing/motion.css";

export function PublicPage({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-white text-ink">
      <SmoothScroll />
      <LandingHeader />
      <main className="flex-1">{children}</main>
      <LandingFooter />
    </div>
  );
}
