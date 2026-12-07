import type { UnavailableReason } from "../server/access";
import { Blocked } from "./Blocked";

export function AccessUnavailable(_props: { reason: UnavailableReason }) {
  return (
    <Blocked
      title="Staff access is turned off"
      tone="warning"
      message="Staff sign-in is not set up yet, so staff pages stay closed. Ask the person who runs Flowfokus for your gym to finish the setup, then reload."
    />
  );
}
