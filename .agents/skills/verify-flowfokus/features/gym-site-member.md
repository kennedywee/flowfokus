# Gym site member

The public gym site shows the gym's memberships, passes, and locations. A person signs
in or signs up with their email, and sees their access. With test payments on, a member can
buy online.

## Sub-features

- `site-catalog`: the home page lists published products and locations.
- `site-signin`: a member signs in through WorkOS Emulate.
- `site-join`: a verified email opens the member the gym already has, or creates a new one.
- `site-account`: the account page shows the membership and purchases the desk recorded.
- `site-checkout`: a linked member buys a product online and pays on the test payment page.

## How to reach it

- Open `http://chainsaw.localhost:4002/`. The banner and the hero both have `Member sign-in`.
- Open `http://chainsaw.localhost:4002/sign-in`, then choose `Sign in`.
- In the portal, the member page has `Edit member…`, `Unlink sign-in…`, and `Allow sign-in`.

## How to drive it

Preconditions:

- The doctor prints `READY`.
- For `site-checkout`, launch with `FLOWFOKUS_TEST_PAYMENTS=true`. The doctor prints
  `online test payments: true`.

Steps:

- **Catalog.** Open `/` and wait for `networkidle`. The heading reads `Chainsaw`. The region
  `Memberships and passes` lists `All-Access Membership` at `RM 199.00`, and the region `Locations` lists
  `Main Floor`. An unpublished product must not appear.
- **Sign in.** Open `/sign-in` and run `page.getByRole('link', { name: 'Sign in' }).click()`. On the
  emulator pages, enter `patrick@example.com`, choose `Continue`, enter `123123qwe`, and choose
  `Continue`. The URL becomes `http://chainsaw.localhost:4002/account`.
- **Known email.** The account page shows Patrick's membership, rights, and purchases at once.
- **New person.** Sign in as `ravi@flowfokus.com`. The heading reads `Join Chainsaw`, with the textbox
  `Your name` and the button `Join`. Choose `Join`. The account page shows the new name.
- **Blocked.** In the portal, choose `Unlink sign-in…` on that member. The site then shows
  `This email cannot open an account at Chainsaw. Ask the front desk.` `Allow sign-in` lifts it.
- **Checkout.** With test payments on, choose a product's buy button on the site, then pay on the
  clearly marked test payment page. The account lists the purchase. In the portal, Sales lists an
  online sale with no staff actor or location.
- **Confirm the stored rows.** Run:
  `docker exec flowfokus-backend node apps/backend/scripts/query.mjs chainsaw "select s.channel, s.total_minor, s.paid_minor, p.provider from sales s left join payments p on p.sale_id = s.id order by s.created_at desc limit 3"`.
  The newest row is the online sale, paid through the test provider.
- **Proof.** Screenshots of the catalog, the join page, the account page, the
  test payment page, and the portal sale, plus the query output.

## Gotchas

- Use the host `chainsaw.localhost`. `localhost:4002` has no gym, and `irongate.localhost:4002`
  shows the other tenant.
- `/member/join` allows 10 tries per minute per user.
- Without `FLOWFOKUS_TEST_PAYMENTS=true`, products show `Cash or bank transfer at the front desk` and
  no buy button. That is correct, not a failure.
- The test provider moves no money and has no real provider webhook. Report online checkout as
  verified against the test provider only.
- Checkout follows `docs/domain.md`. Its button names still need a first run.
