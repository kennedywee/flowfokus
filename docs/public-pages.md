# Public pages of an app

An [app](apps.md) is private until a business adds a public page to it and applies the draft. The page is at `/pages/<app>/<page>` on the public site, with a link in the menu.

| Who | What they see |
| --- | --- |
| Visitor | The fields that the business chose, for the entries that fit the filter. A page for members only can show visitors no entries. |
| Signed-in member | Also the entries that point at them, with their own choice of fields. The filter does not apply. They can run the [actions](#actions) and send the [request](#requests) that the page offers. |

- A field that points at a member, a price, or a sale cannot be a column. The API refuses it.
- The name of a program shows only while the program is published.
- A public column cannot be a field that an automation fills with the name of a member or a program, now or in an earlier version.
- A page shows a table, or a [view](views.md#on-the-public-site) when it names one.

## What members can do

Nothing is offered until the business chooses it. A member must be signed in, and reaches only entries that point at them. Rules and automations work as they do for staff.

A member never answers with a member, a program, a price, or a sale. They also never write text that is a public column, because everyone would read it. A draft that asks for these is refused.

### Actions

- A page can offer `actions` on the member's own entries, such as Extend. Each save checks again that the entry points at the member.
- An action that makes a sale, runs code, or updates another record is for staff only.

### Requests

- A page can have one `request`: a button, what it asks for, and what it sets. It adds an entry, such as a request for a locker.
- The server fills in the member and the fixed values, such as the status New. The member cannot send any other field.
- A draft is refused when a required field is not asked for or set.
- A member can add 5 entries to one object in 24 hours.
