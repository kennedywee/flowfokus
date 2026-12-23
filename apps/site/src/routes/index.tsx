import { useState } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { describeBenefit, formatDuration, formatMoney } from "../lib/format";
import { useGym, useSession } from "../lib/site";
import { submitCheckout } from "../lib/site.functions";

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  const { organization, products } = useGym();

  return (
    <>
      <section className="opening" aria-labelledby="gym-name">
        <div className="wrap">
          <h1 id="gym-name">{organization.name}</h1>
          <div className="actions">
            <Link to="/schedule" className="button button--large">
              Schedule
            </Link>
            <a href="#offers" className="button button--quiet button--large">
              Memberships and passes
            </a>
            <Link to="/sign-in" className="button button--quiet button--large">
              Member sign-in
            </Link>
          </div>
        </div>
      </section>

      <section className="board" id="offers" aria-labelledby="offers-heading">
        <div className="wrap">
          <div className="board__head">
            <h2 id="offers-heading">Memberships and passes</h2>
          </div>
          {products.length ? (
            <ul className="offers">
              {products.map((product) => (
                <Offer key={product.id} product={product} />
              ))}
            </ul>
          ) : (
            <div className="empty">
              <p className="empty__title">Nothing listed yet</p>
            </div>
          )}

        </div>
      </section>

      <section className="locations" id="locations" aria-labelledby="locations-heading">
        <div className="wrap">
          <h2 id="locations-heading">{organization.locations.length === 1 ? "Location" : "Locations"}</h2>
          {organization.locations.length ? (
            <ul className="location-list">
              {organization.locations.map((location) => (
                <li key={location.name} className="plate location">
                  <h3>{location.name}</h3>
                  <address>{location.address ?? "Address not listed."}</address>
                </li>
              ))}
            </ul>
          ) : (
            <div className="empty">
              <p className="empty__title">No locations listed yet</p>
            </div>
          )}
        </div>
      </section>
    </>
  );
}

function Offer({ product }: { product: Schemas["PublicProduct"] }) {
  const only = product.variants.length === 1 && !product.variants[0]!.name ? product.variants[0]! : null;
  if (only) {
    return (
      <li className="offer">
        <div className="offer__text">
          <h3>{product.name}</h3>
          {product.description ? <p>{product.description}</p> : null}
          <Benefits benefits={only.benefits} />
        </div>
        <Prices prices={only.prices} label={product.name} />
      </li>
    );
  }
  return (
    <li className="offer">
      <div className="offer__text offer__text--wide">
        <h3>{product.name}</h3>
        {product.description ? <p>{product.description}</p> : null}
      </div>
      {product.variants.map((variant) => (
        <div key={variant.id} className="offer__variant">
          <div className="offer__text">
            <h4>{variant.name}</h4>
            <Benefits benefits={variant.benefits} />
          </div>
          <Prices prices={variant.prices} label={`${product.name}, ${variant.name}`} />
        </div>
      ))}
    </li>
  );
}

function Benefits({ benefits }: { benefits: Schemas["PublicBenefit"][] }) {
  return (
    <ul className="offer__benefits">
      {benefits.map((benefit, index) => (
        <li key={index}>
          <span className="lamp" aria-hidden="true" />
          {describeBenefit(benefit)}
        </li>
      ))}
    </ul>
  );
}

function Prices({ prices, label }: { prices: Schemas["PublicPrice"][]; label: string }) {
  return (
    <dl className="prices">
      {prices.map((price) => (
        <div key={price.id} className="price">
          <dt>{price.label}</dt>
          <dd className="price__amount">{formatMoney(price.amount_minor, price.currency)}</dd>
          <dd className="price__term">{formatDuration(price.duration_days)}{price.duration_days === null ? null : " from purchase"}</dd>
          <dd className="price__action">
            <BuyButton price={price} label={`${label}, ${price.label}`} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function BuyButton({ price, label }: { price: Schemas["PublicPrice"]; label: string }) {
  const { organization } = useGym();
  const session = useSession();
  const navigate = useNavigate();
  const [key] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<{ message: string; link: boolean } | null>(null);

  if (!organization.online_payments || !session.signInOn) return <span className="price__desk">Cash or bank transfer at the front desk</span>;
  if (!session.person) {
    return (
      <a className="button button--quiet price__buy" href="/auth/start?returnTo=/%23offers">
        Sign in to buy<span className="visually-hidden"> {label}</span>
      </a>
    );
  }

  async function buy() {
    setPending(true);
    setProblem(null);
    try {
      const result = await submitCheckout({ data: { key, priceId: price.id } });
      if (!result.ok) {
        setProblem({ message: result.message, link: ["member_not_linked", "join_refused", "email_not_verified"].includes(result.code) });
        setPending(false);
        return;
      }
      if (result.data.payment_url) {
        window.location.assign(result.data.payment_url);
        return;
      }
      await navigate({ to: "/checkout/$checkoutId", params: { checkoutId: result.data.id } });
    } catch {
      setProblem({ message: "The payment did not start. Reload the page and try again.", link: false });
      setPending(false);
    }
  }

  return (
    <>
      <button type="button" className="button price__buy" disabled={pending} aria-busy={pending || undefined} onClick={() => void buy()}>
        {pending ? "Starting…" : "Buy online"}
        <span className="visually-hidden"> {label}</span>
      </button>
      {problem ? (
        <span className="price__problem" role="alert">
          {problem.message} {problem.link ? <Link to="/account">Open your account</Link> : null}
        </span>
      ) : null}
    </>
  );
}
