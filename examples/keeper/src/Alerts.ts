import { Clock, Context, Duration, Effect, Layer, Redacted, Ref } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

/** The same alert is not sent again for this long: a node that is down is one message. */
const QUIET = Duration.toMillis("10 minutes");

/** Tells a person that something needs a look. An alert that cannot be sent stops nothing. */
export class Alerts extends Context.Service<
  Alerts,
  {
    /** `topic` says which alerts are the same one. */
    readonly send: (topic: string, text: string) => Effect.Effect<void>;
  }
>()("keeper/Alerts") {
  /** In the log, and posted as `{ "text": … }` when there is a webhook. */
  static layer = (webhook: Redacted.Redacted<string> | undefined) =>
    Layer.effect(Alerts)(
      Effect.gen(function* () {
        const client = yield* HttpClient.HttpClient;
        const sent = yield* Ref.make(new Map<string, number>());

        const post = (url: string, text: string) =>
          HttpClientRequest.post(url).pipe(
            HttpClientRequest.bodyJsonUnsafe({ text }),
            HttpClient.filterStatusOk(client).execute,
            Effect.timeout("10 seconds"),
            Effect.provideService(HttpClient.TracerDisabledWhen, () => true), // a span has the URL
            // The error holds the URL, which is a secret: only its kind is logged.
            Effect.catch((error) => Effect.logError(`The alert was not posted: ${error._tag}`)),
          );

        return {
          send: Effect.fn("Alerts.send")(function* (topic, text) {
            yield* Effect.logWarning(text);
            const now = yield* Clock.currentTimeMillis;
            const isNew = yield* Ref.modify(sent, (all) => {
              const last = all.get(topic);
              if (last !== undefined && now - last < QUIET) return [false, all];
              return [true, new Map(all).set(topic, now)];
            });
            if (isNew && webhook !== undefined) yield* post(Redacted.value(webhook), text);
          }),
        };
      }),
    );
}
