"use client";

import Link from "next/link";
import { Icon } from "../../components/app/icons";
import { Avatar } from "../../components/app/ui";
import { counterparts, withRecent, type Counterpart } from "../../lib/dollar-threads";
import { useDollarActivity, useRecentPeople } from "./queries";

export const threadHref = (counterpart: Pick<Counterpart, "key">) =>
  `/wallet/person?who=${encodeURIComponent(counterpart.key)}`;

export function subtitle(counterpart: Counterpart) {
  if (counterpart.kind === "bank") return counterpart.bank ? `${counterpart.bank} account` : "Bank account";
  return `@${counterpart.handle}`;
}

export function usePeople() {
  const activity = useDollarActivity();
  const recent = useRecentPeople();
  const people = activity.data ? withRecent(counterparts(activity.data), recent.data ?? []) : null;
  return { ...activity, people };
}

export function PeopleRow() {
  const { people } = usePeople();
  return (
    <section className="card" aria-label="People">
      <div className="card-h">
        <h2>People</h2>
        <span className="muted" style={{ fontSize: 13 }}>
          Tap to send again
        </span>
      </div>
      <div className="people">
        {people?.map((person) => (
          <Link key={person.key} className="person" href={threadHref(person)}>
            <Avatar name={person.name} />
            <span>{person.name.split(" ")[0]}</span>
          </Link>
        ))}
        <Link className="person" href="/wallet/send">
          <span className="person-new">
            <Icon name="plus" size={18} />
          </span>
          <span>New</span>
        </Link>
      </div>
      {people?.length === 0 && (
        <p className="muted" style={{ margin: "0 20px 16px", fontSize: 13 }}>
          People you pay show up here, so paying them again is one tap.
        </p>
      )}
    </section>
  );
}
