"use client";

import { Chip } from "../../components/app/ui";
import { plainActivity } from "../../lib/dollar-words";
import type { DollarActivityItem } from "../../lib/dollar-api";
import { when } from "../activity-ui";

export function DollarActivityRows({ items }: { items: DollarActivityItem[] }) {
  if (items.length === 0) return <div className="empty">Nothing yet. Add money to get started.</div>;
  return (
    <>
      {items.map((item) => {
        const plain = plainActivity(item);
        return (
          <div key={item.activity_id} className="row">
            <div className="t">
              <b>{plain.title}</b>
              <span className="muted">{when(item.at)}</span>
            </div>
            <div className="r num" style={{ textAlign: "right" }}>
              <b
                style={{ color: plain.incoming && !plain.stopped ? "var(--confirmed, inherit)" : undefined }}
              >
                {plain.amount}
              </b>
              <div>
                <Chip tone={plain.stopped ? "bad" : plain.status === "Done" ? "good" : undefined}>
                  {plain.status}
                </Chip>
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}
