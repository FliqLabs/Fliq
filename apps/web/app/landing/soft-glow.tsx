export function SoftGlow({ className }: { className: string }) {
  return (
    <div
      className={`absolute bg-[radial-gradient(closest-side,var(--glow),color-mix(in_srgb,var(--glow)_62%,transparent)_35%,color-mix(in_srgb,var(--glow)_18%,transparent)_70%,transparent)] ${className}`}
    />
  );
}
