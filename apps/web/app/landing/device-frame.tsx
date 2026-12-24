import type { ReactNode } from "react";

export function DeviceFrame({
  children,
  className = "",
  island = true,
}: {
  children: ReactNode;
  className?: string;
  island?: boolean;
}) {
  return (
    <div
      className={`relative rounded-[48px] bg-[linear-gradient(145deg,#6d6d78_0%,#23232a_18%,#121217_55%,#4a4a55_100%)] p-[3px] shadow-[0_50px_90px_-30px_rgba(30,20,110,0.55),0_18px_36px_-18px_rgba(13,13,18,0.4)] ${className}`}
    >
      <div className="rounded-[45px] bg-black p-[7px]">
        <div className="relative overflow-hidden rounded-[38px] bg-black">
          {children}
          {island && (
            <span
              aria-hidden="true"
              className="absolute top-[11px] left-1/2 h-[22px] w-[30%] -translate-x-1/2 rounded-full bg-black"
            />
          )}
        </div>
      </div>
    </div>
  );
}
