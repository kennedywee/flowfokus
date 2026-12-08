# Models

Domain records and their rules. Fields are conceptual, not a migration spec. Identity models (User, Organization, OrganizationMembership, Member) are in [Identity](identity.md).

## Product stage

**Product.** The offer. Has one or more variants. Its kind is `membership`, `pass`, or `ticket`. A ticket is made from a program's page, keeps its program, and buys one spot at one time. The kind never changes.

**ProductVariant.** One choice within a product, such as "Gym only" or "Gym and classes". Owns its product benefits and prices.

- A product keeps at least one live variant, and at most ten.
- A variant name is needed when a product has more than one live variant. Live names differ within a product.
- A membership or pass variant has one current price. A new amount or length archives it and adds a new price; past sales keep the old one.
- A ticket has one unnamed variant. It can have several prices, such as Drop-in and Member guest.
- Never delete a variant. Archive it to stop new sales. Archiving also archives its prices.

**Price.** Belongs to one variant of one product. Has an amount, currency, availability, and commercial terms.

- Amount, currency, product, variant, and commercial terms are immutable. A change creates a new price.
- Only a ticket variant has more than one available price.
- Availability and labels can change.
- Archive a price to stop new sales. Never delete a price that a sale references.

This follows [Stripe's product and price model](https://docs.stripe.com/products-prices/manage-prices). Stripe is not required.

- A ticket price has no duration. Its validity comes from the time it is bought for.

**ProductBenefit.** Belongs to one variant. A promised benefit, such as gym access for a period or ten class bookings. A catalog template, not a usable right. `gym_access` is gym access that a product grants. No screen records a visit against it. `program_access` books programs: every program, every program of one kind, or selected programs.

## Program stage

Programs sit beside the cycle. They describe what people attend. They sell nothing.

**Program.** A group class, an event, or an appointment at one location. Has a default capacity, a length, a host name, and a published flag.

**Occurrence.** One dated time of a program, with its own capacity. A cancelled time keeps its reason. Times are entered in the gym's time zone.

## Purchase stage

**Sale.** Groups line items and payments. Belongs to an organization. Has a number such as `#1058`, taken from the organization's running counter and its prefix and suffix when the sale is created. The number never changes, and later settings changes do not renumber it. Records the buyer and the channel. A desk sale records the staff member and the sale location. An online sale has neither. A ticket sale names its occurrence.

**SaleLineItem.** Belongs to a sale. A sale has one or more lines. References the selected price. A ticket line can buy up to ten spots. A pass line with a limited use can buy up to ten passes. A membership line buys one. Keeps quantity, discounts, taxes, totals, a product name and variant name snapshot, and the benefit terms of the price's variant. A renewal keeps the same variant. Does not require a membership. Later catalog edits never change it.

**Payment.** Money received toward a sale: amount, currency, method, external reference. A sale can be partly paid or unpaid. Staff record cash and bank transfers. An `online` payment comes from a payment provider and has no staff actor.

**Checkout.** An online purchase waiting for the payment provider. It keeps the price and, for a ticket, holds a spot until it expires. Nothing is sold until the provider confirms payment. Then one transaction creates the sale, records the payment, delivers it, and confirms the spot.

**Refund.** Money returned against a payment: amount, reason, actor. It never edits the original payment. Refunding money and revoking benefits are separate actions.

## Fulfillment stage

**Fulfillment.** Delivers one line item's purchased terms. Keeps the line item, recipient, delivered records, and outcome. A retry must not duplicate periods or entitlements. A membership gets a period. A pass gets rights valid from the purchase for its days. A ticket gets a one-use right for its time and the booking that uses it.

**Membership.** A member's continuing membership. Has many periods. A renewal adds a period; it does not create a new membership. Default: one membership per member per organization.

**MembershipPeriod.** One covered period. Belongs to a membership and keeps its source fulfillment. Periods in a membership never overlap.

**BenefitGrant.** Records why a member received benefits: member, source fulfillment, period (for memberships), benefit origin, and time. Manual grants record the acting user and reason. Has one or more entitlements. A grant is not consumed.

## Entitlement stage

**Entitlement.** A usable right. Belongs to a grant. Has validity, location scope, and a usage limit (counted or unlimited). Access rules live here, not on memberships or grants.

**EntitlementUsage.** One authorization or consumption of an entitlement, linked to a booking. Older rows can link to a walk-in check-in. Unlimited access still records usage. Processing the same access twice must not consume twice.

**Walk-in check-in.** Left the scope on 21 November 2026 ([decisions](decisions.md), issue #81). Rails keeps the `check_ins` table and `entitlement_usages.check_in_id` as history. No endpoint or screen reads or writes them.

**Booking.** One spot in one occurrence. The holder is the member whose right pays for the spot; the attendee takes it, as a member or a guest known by name. They differ only when one ticket purchase booked several spots. A confirmed booking uses one entitlement when the spot is taken. Cancelling can return the use; the usage row keeps its return time. A held booking waits for a checkout and stops counting when the hold ends. One live booking per member attendee and occurrence. Staff mark attendance on the booking.

## Shared rules

**Time boundaries.** Periods and entitlements include the start and exclude the end: `start <= time < end`. Consecutive periods share a boundary instant. Overlap must still be prevented separately.

**Locations.** Three separate facts: where a sale happened (sale), where access happened (the booking's program), and where access is allowed (entitlement scope).

**History.**

- All linked records belong to the same organization.
- Sales keep their prices and purchased terms.
- Every period and grant traces back to a purchase or an authorized manual action.
- Refunds, revocations, adjustments, and removed staff access never erase history.
