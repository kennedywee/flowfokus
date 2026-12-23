# Flowfokus

A membership platform for businesses that work with bookings and members, such as gyms, studios, salons, and clinics. Everything runs on Cloudflare Workers. The backend owns business rules and keeps each business in its own database. The staff portal and the public site use TanStack Start.

Flowfokus runs locally and on staging. Production is not deployed yet. Payments are records only; no money moves.

## Start

```sh
docker compose build
docker compose run --rm backend bun run --cwd apps/backend db:prepare:local
docker compose up -d
```

Open the staff portal at `http://localhost:4001` and sign in as `kennedy@flowfokus.com` with password `123123qwe`. The public site is at `http://chainsaw.localhost:4002`.

## Project

- `apps/backend`: the API and business rules.
- `apps/portal`: staff portal.
- `apps/site`: public site, with public pages and the member area.
- `packages/api`: the OpenAPI contract, generated API types and the shared client.
- `docs`: how the system works. Start with [docs/README.md](docs/README.md).

Setup on the host, fake users, and checks are in [Development](docs/development.md). Work to do and decisions are [GitHub issues](https://github.com/kennedywee/flowfokus/issues).
