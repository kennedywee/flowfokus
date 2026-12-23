# Domain

Flowfokus sells offers, delivers what was bought, and records how members use it. The tables in `apps/backend/src/organization/db/schema/` hold the exact fields. This page holds the rules.

## Benefit Delivery Cycle

**Product → Purchase → Fulfillment → Entitlement**

| Stage | Meaning | Records |
| --- | --- | --- |
| Product | What the business offers | Product, ProductVariant, Price, ProductBenefit |
| Purchase | What the customer bought | Sale, SaleLineItem, Payment, Refund, Checkout |
| Fulfillment | How Flowfokus delivers it | Fulfillment, Membership, MembershipPeriod, BenefitGrant |
| Entitlement | What the member can now use | Entitlement, EntitlementUsage, Booking |

- Catalog records grant nothing. A purchase grants nothing until it is fulfilled.
- Usage is part of the Entitlement stage. A booking is usage.
- Programs and their occurrences sit beside the cycle. They describe what people attend. They are never sold.
- New product kinds reuse the same sale, payment, and fulfillment flow. Do not build a general rules engine.

## Product

- A product's kind is `membership`, `pass`, or `ticket`. The kind never changes.
- A product has 1 to 10 live variants, such as "Gym only" and "Gym and classes". A name is required when a product has more than one live variant. Live names differ within a product.
- A variant owns its benefits and its prices. A product has no benefits or prices of its own. The API still returns product-level `benefits` and `prices`, built from the variants, for older clients.
- A membership or pass variant has one current price. A new amount or length archives the old price and adds a new one in the same request.
- A ticket has one unnamed variant and can have several prices, such as Drop-in and Member guest. A ticket is made from a program and keeps it. A ticket price has no duration.
- A price's amount, currency, variant, and terms never change. Only its label and availability can change.
- Never delete a price or a variant. Archive it to stop new sales. Archiving a variant archives its prices.
- A benefit is a template, not a usable right. `gym_access` grants general access. No screen records a visit against it. `program_access` books every program, every program of one kind, or selected programs.

## Program

- A program is a group class, an event, or an appointment at one location. It has a default capacity, a length, and a published flag.
- A program has zero or more hosts. A host is an active staff member of the business.
- An occurrence is one dated time of a program, with its own capacity. Staff enter times in the business's time zone, repeated weekly for up to 26 weeks. Existing times are skipped.
- A host has weekly working hours at a location, and time off. In those hours, each appointment program has open times: back to back from the start of the hours, one program length each.
- A session the host leads, or time off, closes every open time it touches. The other open times stay where they are.
- An open time is not stored. Booking it, or selling a ticket for it, creates the occurrence with that one host. Two people cannot take the same time. An undelivered ticket sale keeps its spots, so nobody else can be booked into them.
- When its booking is cancelled, or its ticket sale is void or revoked, that occurrence is cancelled and the time is open again.
- Time off and new working hours leave booked appointments in place.
- A program needs a ticket on sale before it can be published.
- Cancelling a time cancels every booking on it and returns each use. Ticket payments stay; staff refund them from each sale.

## Sale and payment

- A sale takes its number from the organization's running counter when it is created, for example `#1058`. Settings set a prefix, a suffix, and the next number, which can only go up. A number never changes and is never reused, so a void leaves a gap.
- A sale line saves its price, terms, product name, and variant name. Later catalog edits never change it.
- A desk sale holds up to 20 lines of memberships and passes, each price once, and at most one membership at quantity 1. A pass with a limited use takes a quantity from 1 to 10, which multiplies its uses.
- A ticket sells on its own, for one time. One ticket purchase can book up to ten spots.
- Payments and refunds belong to the whole sale. Fulfill, revoke, and void act on every line together.
- Partial payment and pay later are allowed. Staff record cash and bank transfers. An `online` payment comes from the payment provider and has no staff actor.
- A refund belongs to one payment and cannot exceed it. `paid_minor` stays the total received; `refunded_minor` is separate, so a refund never reopens the balance.
- Only the local test payment provider exists. It moves no money, and production refuses to boot with it. A real provider waits on [#9](https://github.com/kennedywee/flowfokus/issues/9).

## Fulfillment

- Fulfill after full payment. Staff with `purchases:fulfill_unpaid` can fulfill earlier with a reason. The fulfillment keeps the reason, the actor, and the balance due at that moment.
- A retry must not duplicate periods or rights. If fulfillment fails, keep the payment and retry the same fulfillment.
- A membership gets a period. A pass gets rights valid from the purchase for its days. A ticket gets a one-use right for its time, and the booking that uses it.
- One membership per member per organization. A renewal adds a period to the same membership.
- Periods in a membership never overlap. A revoked period no longer blocks a new period over the same dates.
- Activation starts on the purchase date. Other modes wait on [#38](https://github.com/kennedywee/flowfokus/issues/38).
- A grant records why a member received benefits: the source fulfillment or an authorized manual action with its actor and reason.

## Renewal

- Renewal uses the agreed price: the line item behind the member's latest delivered period, even after that price is archived. Never switch to the current catalog price.
- Early renewal appends a period after the last one. It does not change the current period or the cycle.
- After expiry, the new period starts when it is delivered.
- Reject overlaps, including from concurrent renewals.

## Entitlement and booking

- Entitlements authorize access. Membership status alone grants nothing.
- A right with no usage limit is unlimited. A right with no location is valid at every location. Unlimited access still records usage.
- Processing the same access twice must not use it twice.
- A booking always uses one entitlement: from a pass, a membership, or a ticket.
- To book with a pass or membership, the backend checks the spot, scope, location, and validity, then books and records one use, all in one transaction.
- One live booking per member attendee and occurrence.
- In a group purchase, the buyer holds one right with a use per spot, and each attendee gets a booking. Attendees are members or guests by name. An online buyer can name only themself and guests. The hold and the delivery cover every spot or none.
- An online checkout holds the spot for 30 minutes. When the provider confirms payment, one transaction creates the sale, records the payment, delivers it, and confirms the spot.
- Members cancel pass and membership bookings before the start, and the use comes back. Staff change ticket bookings. Staff can cancel any live booking and choose whether the use comes back. An attended booking cannot be cancelled.
- Staff mark a booked member as here on Session details. This is the only check-in. Marking a member who is already here changes nothing. Walk-in check-in left the scope ([#81](https://github.com/kennedywee/flowfokus/issues/81)); the `check_ins` table stays as history.

## Forms

A business can define its own forms, such as a waiver or an intake form. They are behind the `forms` feature.

- A form has a name, optional text to read, and 1 to 20 questions. An answer's kind never changes after the question is saved.
- A form is filled in by staff only, once per member, or at every online booking. It can cover every program or selected ones.
- An online booking or checkout must carry the answers. They are saved in the same transaction as the spot, so a missing answer holds nothing.
- A form can also be part of adding a member in the portal. The member and the answers are saved together, or not at all.
- A question can be shown to staff. Its latest answer appears on the member page and beside the name on a session's roster. The roster also names the forms that a person still has to fill in.
- Answers name the version of the form that was read. If staff changed it meanwhile, the answers are refused and the new form is shown.
- The buyer answers for a group. A booking made by staff does not ask for forms.
- A record keeps the text, questions, and answers as they were. Records never change. Archiving a form keeps its records.
- A form never changes a price, a spot, or a right.

## Metaobjects

A business can define its own kinds of record, such as coach profiles or lockers. They are behind the `objects` feature. The API and the code call them objects.

- An object has a name, a type, and 1 to 20 fields. Its type never changes. A field's kind never changes after it is saved.
- An object needs at least one short text field. The first one names each entry.
- An entry has a handle that is unique in its object. The backend checks every value against the object's fields.
- A field can point at a member, a program, a price, or a sale of the same business. A form cannot have such a field.
- A change to an entry sends the `updated_at` it read. An older one gets `version_conflict`, so two people cannot undo each other's work.
- Staff with `members:read` see objects and entries. Staff with `members:create` change entries. Staff with `settings:manage` change objects.
- An [app](apps.md) owns its objects. They change only through the app.
- Objects and entries are archived, not deleted.
- Forms and objects share `object_definitions` and `object_records`. The `purpose` column separates them.
- An entry never changes a price, a spot, or a right.

### Custom fields and app sections on built-in screens

- A business can add up to 20 fields to the member, program, and sale screens. They use the same field kinds as metaobjects, and the same feature.
- Staff with `settings:manage` choose the fields. Reading and changing the values needs the permission of the record: `members:create`, `programs:manage`, or `purchases:create` to change them.
- Each member, program, or sale has one row of values in `object_records`. Its handle is the ID of the record.
- A change to the fields or the values sends the `updated_at` it read. An older one gets `version_conflict`.
- A removed field is hidden, and its values are kept.
- The [sections of apps](apps.md) follow the built-in parts, in the order the business chooses. Sections without a place come last, in the order their apps went live.
- The built-in parts of a screen stay in place. A custom field never changes a price, a payment, a spot, or a right.

## Refund, revoke, and void

- A refund never changes access. Revoking access is a separate action.
- Revoking a sale ends only that sale's periods and rights, at once. Other periods, payments, and recorded usage stay. Bookings that used those rights for times that have not started are cancelled.
- A sale can be voided only before delivery and when it keeps no money. A void sale takes no payments and cannot be fulfilled.
- Refunds, voids, and revocations record the actor, the time, and a required reason. Refunds are immutable.

## Shared rules

- **Time:** periods and rights include the start and exclude the end: `start <= time < end`. Store UTC. Show the organization's time zone.
- **Money:** integer minor units with a currency. No floating-point money.
- **Locations:** where a sale happened, where access happened, and where access is allowed are three separate facts.
- **History:** linked records belong to the same organization. Refunds, revocations, adjustments, and removed staff access never erase history. Every period and grant traces back to a purchase or an authorized manual action.
