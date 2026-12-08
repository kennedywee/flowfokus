# Authorization

Every staff request passes three separate checks:

| Check | Question | Owner |
| --- | --- | --- |
| Permission | May this person attempt this action? | WorkOS RBAC, enforced by a Rails concern |
| Tenant scope | Does the record belong to the current organization? | Rails queries |
| Business rule | Is the action valid now? | Rails domain models |

Member requests skip the permission check. They are limited to the current member's own records.

## Permissions

WorkOS defines permissions and roles. Organizations can build custom roles from the central permission list. Rails has no role or permission tables.

Example permissions:

```text
products:read   products:create   products:update   products:delete
members:read    members:create    members:update
purchases:read  purchases:refund
staff:manage    settings:manage
```

### Implemented permissions

The API checks these permissions. `workos-emulate.config.yaml` gives the local Developer role all of them, and the local Owner role all except `features:manage`. The local Manager role can sell, deliver, book members, mark attendance, and manage staff, but not change offers, programs, settings, refunds, voids, or revocations. The local Receptionist role has the read permissions, `bookings:create`, and `bookings:manage`.

| Permission | Allows |
| --- | --- |
| `members:read`, `members:create` | List, view, and add members |
| `members:link` | Create a member's one-time link code, and unlink a sign-in |
| `products:read` | List offers and prices |
| `products:create` | Add an offer with its variants, their benefits, and their first prices |
| `products:update` | Edit an offer and its variants, change a variant's price, add prices, change a price label or sale status, archive a price or a variant |
| `purchases:read`, `purchases:create` | List, view, and record sales. `purchases:read` also adds the money figures to `/staff/overview`. |
| `purchases:fulfill` | Deliver a fully paid sale |
| `purchases:fulfill_unpaid` | Deliver before full payment, with a reason. Needs `purchases:fulfill` too. |
| `payments:create` | Record a manual payment |
| `purchases:refund` | Record a refund against one payment |
| `purchases:void` | Void a sale that delivered nothing and kept no money |
| `memberships:revoke` | Revoke the access delivered by one sale |
| `programs:read` | See programs, the schedule, rosters, and how a member could book |
| `programs:manage` | Add and change programs, add times, add ticket prices, and cancel a time |
| `bookings:create` | Book a member with a pass or membership they hold |
| `bookings:manage` | Cancel a booking and mark a member present |
| `settings:manage` | Change the time zone and gym site publication. Add and edit locations. Turn a Labs feature on or off. |
| `staff:manage` | See the team, invite staff, revoke invitations, change roles, and remove access |
| `features:manage` | List feature states and set a feature to Off, Labs, or On. See [Feature flags](feature-flags.md). |

Four roles ship by default: Developer, Owner, Manager, and Receptionist.

- Developer has every Owner permission plus `features:manage`. It is for Flowfokus staff. When a billing permission exists, Developer does not get it.
- Owners do not hold `features:manage`. The grant rule in [Staff management](#staff-management) then stops an Owner from giving anyone the Developer role, so a gym cannot switch its own features On. Flowfokus assigns Developer in WorkOS.

## Enforcement

`Current.permissions` comes from verified WorkOS session claims for the active organization. See [Identity](identity.md#request-context).

```ruby
module Authorization
  extend ActiveSupport::Concern

  class Forbidden < StandardError; end

  included do
    rescue_from(Forbidden) { head :forbidden }
  end

  private

  def require_permission!(permission)
    raise Forbidden unless Current.permissions.include?(permission)
  end
end
```

```ruby
class ProductsController < ApplicationController
  def create
    require_permission!("products:create")
    product = Current.organization.products.create!(product_params)
    render json: product, status: :created
  end
end
```

## Tenant isolation

- Load tenant-owned records through `Current.organization`, for example `Current.organization.sales`.
- Never link records from different organizations. Use database constraints where practical.
- A permission in one organization grants nothing in another.

## Business rules

Business rules live in models, not in permission checks.

```ruby
class Sale < ApplicationRecord
  def refundable?
    paid? && !refunded? && refundable_until.future?
  end
end
```

Enforce invariants of sensitive operations inside a database transaction.

## Staff management

Flowfokus has its own staff screens. They call the WorkOS API. WorkOS stays the authority.

Users with `staff:manage` can invite staff, change roles, remove access, and create custom roles. Custom roles are created in WorkOS for now. Flowfokus lists them with the environment roles.

1. The admin makes a change in Flowfokus.
2. Rails rejects privilege escalation and changes that break ownership rules.
3. Flowfokus calls WorkOS.
4. A WorkOS event updates the local copy. See [Identity](identity.md#workos-sync).

The `Team` model enforces these rules before it calls WorkOS:

- Nobody grants a role with a permission they do not hold.
- Nobody changes or removes a member whose role holds a permission they lack.
- Nobody changes their own role or removes themselves.
- At least one active member keeps `staff:manage`.

The checks read current memberships and roles from WorkOS. The actor's own permissions come from their verified token. Rails applies the WorkOS answer to the local copy at once. The webhook that follows then changes nothing.

Existing sessions can hold old permission claims after a role change. The design must account for this.
