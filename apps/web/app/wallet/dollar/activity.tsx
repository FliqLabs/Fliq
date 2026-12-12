"use client";

import { DollarActivityRows } from "./activity-list";
import { useDollarActivity } from "./queries";

export function DollarActivity() {
  const activity = useDollarActivity();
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
          {activity.data && <DollarActivityRows items={activity.data} />}
        </div>
      </section>
    </div>
  );
}
