"use client";

import { DollarActivityRows } from "./activity-list";
import { DollarWalletGate } from "./gate";
import { useAllDollarActivity } from "./queries";

export function DollarActivity() {
  return (
    <DollarWalletGate>
      <ActivityScreen />
    </DollarWalletGate>
  );
}

function ActivityScreen() {
  const activity = useAllDollarActivity();
  const items = activity.data?.pages.flatMap((page) => page.items);
  return (
    <div className="page">
      <div className="head">
        <div>
          <h1>Activity</h1>
        </div>
      </div>
      <section className="card">
        <div className="rows">
          {activity.isError && <div className="empty">{activity.error.message}</div>}
          {items && <DollarActivityRows items={items} />}
        </div>
        {activity.hasNextPage && (
          <div style={{ padding: "0 20px 18px" }}>
            <button
              type="button"
              className="btn line block"
              disabled={activity.isFetchingNextPage}
              onClick={() => activity.fetchNextPage()}
            >
              Show more
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
