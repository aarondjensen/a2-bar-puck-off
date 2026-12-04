import { useEffect, useState } from "react";
import { formatDateTime } from "../lib/dates.js";
import { JoinPrompt } from "./Scores.jsx";

const MAX = 280;

export default function Quotes({ store, user, isAdmin, isMember, onSignIn }) {
  const [data, setData] = useState({ quotes: [], locked: false });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [removing, setRemoving] = useState(null);

  // Quotes are for league members, so listen only once the user is one (and again if that changes).
  useEffect(() => (isMember ? store.subscribeQuotes(setData) : undefined), [store, isMember]);

  async function add(e) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setBusy(true);
    const r = await store.addQuote(t);
    setBusy(false);
    if (r.ok) { setText(""); setError(null); } else setError(r.error);
  }

  async function remove(id) {
    const r = await store.removeQuote(id);
    setRemoving(null);
    setError(r.ok ? null : r.error);
  }

  if (!user) {
    return <button className="btn signprompt" onClick={onSignIn}>Sign in to read and add quotes</button>;
  }
  if (!isMember) return <JoinPrompt store={store} />;

  return (
    <>
      <h2 className="sub quotetitle">Tom&rsquo;s Quote Board</h2>
      <form className="card form" onSubmit={add}>
        <textarea className="field quotebox" rows={3} maxLength={MAX} placeholder="What did Tom say?"
          value={text} onChange={(e) => { setText(e.target.value); setError(null); }} />
        <button className="btn" disabled={busy || !text.trim()}>Add quote</button>
        {error && <p className="err">{error}</p>}
      </form>
      {data.quotes.length === 0 && <p className="muted center">No quotes yet</p>}
      {data.quotes.map((q) => (
        <section key={q.id} className="card quote">
          <p className="qtext">&ldquo;{q.text}&rdquo;</p>
          <div className="qmeta">
            <span>{q.at ? formatDateTime(q.at) : ""}</span>
            {isAdmin && (removing === q.id ? (
              <span className="rm">
                <button className="link danger" onClick={() => remove(q.id)}>Remove</button>
                <button className="link" onClick={() => setRemoving(null)}>Cancel</button>
              </span>
            ) : (
              <button className="link" onClick={() => setRemoving(q.id)}>Remove</button>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
