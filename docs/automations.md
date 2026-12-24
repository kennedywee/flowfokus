# Automations

An automation does work without a person. A business builds its own on the Automations page. An app can also [bring some](apps.md#automations). [#246](https://github.com/kennedywee/flowfokus/issues/246) records why it works this way.

## Two kinds

| | Of the business | Of an app |
| --- | --- | --- |
| Built in | The canvas on the Automations page | The manifest of the app |
| Shape | A trigger, then steps with yes and no paths | A trigger and one step |
| Runs | After the save, from a job | In the same save, or at the start of a day |
| Changed by | Draft, publish, and on or off | Applying, restoring, or archiving the app |

Both kinds share the tables below. The page lists them together, with one history.

## Triggers

| Trigger | Starts once for |
| --- | --- |
| `member.created` | Each new member, added by staff or by joining online |
| `member.birthday` | Each member and year. 29 February is on 28 February in other years. |
| `membership.ending` | Each last period of a membership, 0 to 60 days before it ends |
| `session.upcoming` | Each confirmed booking of a member, 0 to 60 days before the session |

- The last three start at a chosen time in the business's time zone.
- A time before the automation was turned on, or before its live version was published, starts nothing. So longer notice does not email everyone at once.
- A period or a booking that was added after its time starts nothing.
- After a missed day, a reminder still starts while the end or the session is ahead. Birthday wishes do not.
- A second reminder for the same period or booking is a second automation.

## Steps

| Step | What it does |
| --- | --- |
| `send_email` | Writes an email to the member, with facts such as `{member_name}` |
| `wait` | Waits 1 to 365 days, and goes on at the same time of the day |
| `condition` | Goes to yes or no: `membership_renewed`, or `has_booking` since the run started |
| `add_entry` | Adds an entry to a [metaobject](domain.md#metaobjects) that no app owns |

- **No email is sent.** No email service is connected. The text is kept on the step, and the history says "Not sent".
- An email is `service` or `marketing`. A member who opted out gets no `marketing` email. A birthday email is always `marketing`.
- An automation never changes money, capacity, a booking, or access. A change by an automation does not start another one.

## Drafts and runs

- Every save goes to the draft. The live version keeps running until someone publishes. A draft can be unfinished, and publishing names what is missing on each step.
- A run is for one member. It finishes on the version that it started with.
- Turning an automation off, or archiving it, stops its runs. Turning it on again does not continue them.
- A step that fails ends the run, and the steps before it stay. An automation that cannot start never blocks a new member.
- Runs wait while the business is deleted. A run that ended is kept for 90 days, and a birthday run also until its year ends.
- One automation starts at most 50 runs at a time, then goes on at once.

## Who can do what

`settings:manage` builds automations. The history also needs `members:read`. `members:link` changes the birthday and the opt-out of a member. The assistant cannot use these routes.

A business has at most 50 automations. Each has at most 30 steps, with the trigger.

## Where it lives

| Part | Place |
| --- | --- |
| Rules and jobs | `apps/backend/src/organization/domain/automations/`, with the jobs `start_automation` and `advance_automation_run` |
| Automations of apps | `apps/backend/src/organization/domain/objects/` |
| Tables | `automations`, `automation_versions`, `automation_runs`, and `automation_run_steps` |
| Canvas | `apps/portal/src/features/automations/` |

`automations.app_id` is empty for an automation of the business. The canvas is the `graph` of a version: a tree of nodes and edges, checked in `graph.ts`.
