import { useState, type FormEvent } from "react";
import { useRouter } from "@tanstack/react-router";
import { LogOut } from "lucide-react";
import { submitJoin } from "../lib/site.functions";
import type { Joining } from "../server/site";

export function SignOut({ email, label = "Sign out" }: { email: string; label?: string }) {
  return (
    <form method="post" action="/sign-out" className="account__signout">
      <span className="field__hint">Signed in as {email}</span>
      <button type="submit" className="button button--quiet">
        <LogOut aria-hidden="true" />
        {label}
      </button>
    </form>
  );
}

export function Join({ joining: { person, refusal } }: { joining: Joining }) {
  return (
    <>
      {refusal ? (
        <div className="notice" data-tone="error" role="alert">
          <span className="lamp" data-state="denied" aria-hidden="true" />
          <p className="notice__title">{refusal}</p>
        </div>
      ) : (
        <JoinForm name={person.name === person.email ? "" : person.name} />
      )}
      <SignOut email={person.email} label="Use a different email" />
    </>
  );
}

function JoinForm({ name: known }: { name: string }) {
  const router = useRouter();
  const [name, setName] = useState(known);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) {
      setError("Enter your name.");
      document.getElementById("join-name")?.focus();
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await submitJoin({ data: { name } });
      if (result.ok) await router.invalidate();
      else setError(result.code === "rate_limited" ? "Too many tries. Wait a minute, then try again." : result.message);
    } catch {
      setError("Nothing was sent. Reload the page and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="account__join" onSubmit={onSubmit} noValidate>
      <label htmlFor="join-name">Your name</label>
      <input
        id="join-name"
        className="input"
        value={name}
        autoComplete="name"
        maxLength={200}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "join-name-error" : undefined}
        onChange={(event) => setName(event.target.value)}
      />
      {error ? (
        <p id="join-name-error" className="account__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="actions">
        <button type="submit" className="button" disabled={pending} aria-busy={pending || undefined}>
          {pending ? "Joining…" : "Join"}
        </button>
      </div>
    </form>
  );
}
