"use client";

import { useState } from "react";
import { pill } from "../landing/styles";

export function CopyLink({ url }: { url: string }) {
  const [label, setLabel] = useState("Copy link");
  const copy = () =>
    navigator.clipboard.writeText(url).then(
      () => setLabel("Copied"),
      () => setLabel("Could not copy"),
    );

  return (
    <button type="button" onClick={copy} className={`${pill.secondary} h-10 px-4 text-sm`}>
      <span aria-live="polite">{label}</span>
    </button>
  );
}
