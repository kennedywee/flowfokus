# Flowfokus

A membership platform for service businesses, starting with gyms. The Rails API owns business rules. The staff portal and the gym site use TanStack Start on Cloudflare Workers.

Flowfokus runs locally and is not deployed yet. Payments are records only; no money moves.

## Start

```sh
docker compose build
docker compose run --rm server bin/rails db:prepare
docker compose up -d
```

Open the staff portal at `http://localhost:4001` and sign in as `kennedy@flowfokus.com` with password `123123qwe`. The gym site is at `http://chainsaw.localhost:4002`.

## Project

- `apps/server`: Rails 8 API and the OpenAPI contract.
- `apps/backend`: the Cloudflare Workers API that will replace `apps/server`.
- `apps/portal`: staff portal.
- `apps/site`: gym site, with public pages and the member area.
- `packages/api`: generated API types and the shared client.
- `docs`: how the system works. Start with [docs/README.md](docs/README.md).

Setup on the host, fake users, and checks are in [Development](docs/development.md). Work to do and decisions are [GitHub issues](https://github.com/kennedywee/flowfokus/issues).
