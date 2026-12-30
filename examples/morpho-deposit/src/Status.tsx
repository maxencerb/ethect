import { type Activity, close } from "./activity.ts";

/** What the page is doing, and how it ended. */
export function Status({ activity }: { readonly activity: Activity }) {
  switch (activity.status) {
    case "idle":
      return null;
    case "checking":
      return <p role="status">Checking…</p>;
    case "sending":
      return <p role="status">{activity.doing}: confirm in your wallet</p>;
    case "pending":
      return <p role="status">{activity.doing}…</p>;
    case "open":
      return (
        <p role="status" className="failed">
          {activity.text}
          <br />
          <button onClick={() => close(activity.attempt, true)}>It is there</button>
          <button onClick={() => close(activity.attempt, false)}>It is not: start again</button>
        </p>
      );
    default:
      return (
        <p role="status" className={activity.status}>
          {activity.text}
        </p>
      );
  }
}
