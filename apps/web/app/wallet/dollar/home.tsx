"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "../../components/app/icons";
import { BigMoney } from "../../components/app/ui";
import { formatMoney } from "../../lib/money";
import { DollarActivityRows } from "./activity-list";
import { useDollarActivity, useDollarBalance } from "./queries";

function Balance() {
  const balance = useDollarBalance();
  const [hidden, setHidden] = useState(false);
  const usd = balance.data ? Number(balance.data.usd) : null;
  const home = balance.data?.home;
  const local = usd != null && home ? Math.floor(usd * Number(home.rate)) : null;
  const onTheWay = balance.data ? Number(balance.data.on_the_way_usd) : 0;

  return (
    <section className="card bal" aria-label="Balance">
      <div className="bal-top">
        <div className="bal-l">
          Your dollars
          <button
            type="button"
            className="iconbtn"
            onClick={() => setHidden((value) => !value)}
            aria-label={hidden ? "Show balance" : "Hide balance"}
            style={{ width: 30, height: 30 }}
          >
            <Icon name={hidden ? "eyeOff" : "eye"} size={17} />
          </button>
        </div>
      </div>
      <div>
        <div className="big">
          {hidden ? (
            <>
              <span className="cs">$</span>••••
            </>
          ) : usd == null ? (
            <span className="muted">···</span>
          ) : (
            <BigMoney value={usd} currency="USD" />
          )}
        </div>
        <div className="muted num" style={{ marginTop: 10 }}>
          {hidden
            ? "Hidden"
            : balance.isError
              ? balance.error.message
              : onTheWay > 0
                ? `${formatMoney(onTheWay, "USD")} on its way`
                : local != null && home
                  ? `About ${formatMoney(local, home.currency)} today`
                  : " "}
        </div>
      </div>
      <div className="acts3">
        <Link className="btn ink lg" href="/wallet/add">
          <Icon name="plus" size={18} />
          Add money
        </Link>
        <Link className="btn line lg" href="/wallet/send">
          <Icon name="send" size={18} />
          Send
        </Link>
        <Link className="btn line lg" href="/wallet/cash-out">
          <Icon name="bank" size={18} />
          Cash out
        </Link>
      </div>
    </section>
  );
}

function Recent() {
  const activity = useDollarActivity();
  return (
    <section className="card">
      <div className="card-h">
        <h2>Recent</h2>
        <Link href="/wallet/activity">See all</Link>
      </div>
      <div className="rows">
        {activity.isError && <div className="empty">{activity.error.message}</div>}
        {activity.data && <DollarActivityRows items={activity.data.slice(0, 5)} />}
      </div>
    </section>
  );
}

export function DollarHome() {
  return (
    <div className="page">
      <div className="head">
        <div>
          <h1>Your dollar account</h1>
          <p>Keep dollars. Send naira to any bank in seconds. Only your Face ID moves your money.</p>
        </div>
      </div>
      <div className="stack">
        <Balance />
        <Recent />
      </div>
    </div>
  );
}
