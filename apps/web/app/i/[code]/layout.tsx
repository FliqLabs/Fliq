import { Suspense, type ReactNode } from "react";
import { RememberInvite } from "./remember-invite";

type Params = Promise<{ code: string }>;

async function Remember({ params }: { params: Params }) {
  const { code } = await params;
  return <RememberInvite code={code} />;
}

export default function InviteLayout({ children, params }: { children: ReactNode; params: Params }) {
  return (
    <>
      <Suspense fallback={null}>
        <Remember params={params} />
      </Suspense>
      {children}
    </>
  );
}
