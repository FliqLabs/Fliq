// Plain words for fliq Plus and points. No imports, so tests can load it directly.

export type PlanWordsInput = {
  plan: "free" | "plus";
  pending: boolean;
  covered_sends: number;
  covered_sends_left: number;
};

// On Plus, or the payment for it is landing: both read as a member, like the iPhone app.
export const isMember = (plan: Pick<PlanWordsInput, "plan" | "pending">) => plan.plan === "plus" || plan.pending;

// "3 of 5 free sends left", or on Plus "47 of 50 covered sends left".
export function sendsLine(plan: PlanWordsInput) {
  return `${plan.covered_sends_left} of ${plan.covered_sends} ${plan.plan === "plus" ? "covered" : "free"} sends left`;
}

// "150 points" or "1 point".
export function points(count: number) {
  return count === 1 ? "1 point" : `${count.toLocaleString("en-US")} points`;
}

// "2 Jan", with the year only when it is not this year.
export function shortDate(iso: string, now = new Date()) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

// Share of the window's covered sends still left, for the bar.
export function leftShare(plan: PlanWordsInput) {
  if (plan.covered_sends <= 0) return 0;
  return Math.min(1, Math.max(0, plan.covered_sends_left / plan.covered_sends));
}
