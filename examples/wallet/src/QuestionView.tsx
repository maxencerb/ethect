import { useEffect, useState } from "react";
import { Address } from "@ethect/core";
import type { Question } from "./questions.ts";
import { chainOf, who } from "./words.ts";

/** A second click on the question before is no answer to this one. */
const PAUSE = 700;

/** One question, and its two buttons. The title is ours: what the app wrote is in a box that says so. */
export function QuestionView({
  more,
  question: { answer, app, request, words },
}: {
  readonly question: Question;
  readonly more: number;
}) {
  const [isReady, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), PAUSE);
    return () => clearTimeout(timer);
  }, []);
  const { name, site } = who(app);
  const ask = request?.ask;
  return (
    <section className="question" role="dialog" aria-labelledby="question">
      <h2 id="question">{words.title}</h2>
      {words.warnings.map((warning) => (
        <p key={warning} className="warning">
          {warning}
        </p>
      ))}
      <dl>
        {request && (
          <>
            <Fact name="Asked by" value={`${name}, who says it is ${site}`} />
            <Fact name="On" value={chainOf(request.chainId)?.name ?? `chain ${request.chainId}`} />
          </>
        )}
        {ask && "from" in ask && (
          <Fact name="From your account" value={Address.checksum(ask.from)} />
        )}
        {words.facts.map(([name, value], index) => (
          <Fact key={index} name={name} value={value} />
        ))}
      </dl>
      {words.quote !== undefined && (
        <figure>
          <figcaption>Written by the app</figcaption>
          <pre>{words.quote}</pre>
        </figure>
      )}
      <div className="buttons">
        <button onClick={() => answer(false)} disabled={!isReady}>
          Refuse
        </button>
        {words.yes && (
          <button onClick={() => answer(true)} disabled={!isReady}>
            {words.yes}
          </button>
        )}
      </div>
      {more > 0 && <p>{more} more after this one</p>}
    </section>
  );
}

const Fact = ({ name, value }: { readonly name: string; readonly value: string }) => (
  <div>
    <dt>{name}</dt>
    <dd>{value}</dd>
  </div>
);
