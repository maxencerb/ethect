/** What a relay over a WebSocket fails with, and what each failure says of the relay. */
import { Schema } from "effect";
import * as Read from "../protocol/read.ts";
import { visible } from "../protocol/visible.ts";
import { LONGEST } from "./bounds.ts";
import { RelayError } from "./errors.ts";

/** An error as a relay writes it. */
const errorOf = Read.reading(
  Schema.Struct({ message: Read.field(Schema.String), data: Read.field(Schema.String) }),
);

/** A message no relay would take, whichever it is. */
export const tooLong = (length: number) =>
  new RelayError({
    reason: { _tag: "TooLong" },
    message: `This message is too long for a relay: ${length} characters once sealed, and ${LONGEST} at most`,
  });

/**
 * The failures of a relay, by the name messages give it. `hide` takes out of what the relay says what
 * it was asked with.
 */
export const make = (name: string, hide: (said: string) => string) => {
  const unreachable = (why: string) =>
    new RelayError({
      reason: { _tag: "Unreachable" },
      message: `The relay ${name} cannot be reached: ${why}`,
    });
  /** Of a message that went out. */
  const unconfirmed = (why: string) =>
    new RelayError({
      reason: { _tag: "Unconfirmed" },
      message: `The relay ${name} did not say that it has this message: ${why}. It went out, and the other side may have it`,
    });
  return {
    unreachable,
    unconfirmed,
    invalid: (why: string) =>
      new RelayError({
        reason: { _tag: "InvalidOption" },
        message: `${why}: the relay ${name} is not used, and nothing was sent`,
      }),
    closed: new RelayError({
      reason: { _tag: "Closed" },
      message: `The relay ${name} is closed: use it inside the program its layer is given to, or keep the layer open with a ManagedRuntime`,
    }),
    /** The relay answered a call with an error. `isAgain` is of a call it was sent before. */
    refused: (method: string, error: unknown, isAgain: boolean) => {
      const { message = "", data = "" } = errorOf(error);
      const said = hide([message, data].filter((text) => text !== "").join(", "));
      // refused each time it comes: it was never taken
      if (/PayloadSize/.test(said)) {
        return new RelayError({
          reason: { _tag: "TooLong" },
          message: `This message is too long for the relay ${name}, which says ${visible(said)}`,
        });
      }
      if (method === "irn_publish" && isAgain) {
        return unconfirmed(`it was sent twice, and refused the second time, ${visible(said)}`);
      }
      return new RelayError({
        reason: { _tag: "Refused" },
        message: said.includes("NotParticipant")
          ? `The relay ${name} refused ${method}: this topic already has its two sides. A session goes on under the identity it was made with, which is kept in the same KeyValueStore. Connect again`
          : `The relay ${name} refused ${method}: ${said === "" ? "it gave no reason" : visible(said)}`,
      });
    },
    /** The relay closed the socket, and does not want this client. */
    unwanted: (reason: string) => {
      const said = hide(reason);
      return /jwt|token/i.test(said)
        ? new RelayError({
            reason: { _tag: "Refused" },
            message: `The relay ${name} refused the token of this program: ${said}. A token is good for a day: the clock of this machine may be wrong`,
          })
        : new RelayError({
            reason: { _tag: "ProjectId" },
            message: `The relay ${name} refused the project id: ${said === "" ? "it gave no reason" : said}. Check the id, and that its project allows this site`,
          });
    },
  };
};
