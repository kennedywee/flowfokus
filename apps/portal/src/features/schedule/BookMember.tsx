import { useRef, useState, type ReactNode, type RefObject } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { SpotRow, Tile } from "@/components/parts/marks";
import { Icon } from "@/components/ui/icon";
import { useToast } from "../../components/Toast";
import { SubmitButton, initials } from "../../components/ui";
import { failureMessage } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import { useCan, useDeskLocation, useOrganization } from "../../lib/organization";
import type { Failure, Result } from "../../lib/result";
import { createBooking, createSale, getBookingOptions, getOpenTimeOptions, listMembers } from "../../lib/staff.functions";
import { Command, CommandInputPrimitive, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useMemberSearch } from "./useMemberSearch";
import { KIND_ICON } from "../programs/kinds";
import { AppointmentPicker, type AppointmentStart, type PickedTime } from "./AppointmentPicker";
import { SaleDialog } from "../sales/SaleDialogs";
import {
  clockRange,
  lengthLabel,
  missingSpot,
  resizeSpots,
  rightDetail,
  saleAttempt,
  sellLabel,
  sessionName,
  spotChoices,
  ticketAttendees,
  ticketPriceText,
  type SaleAttempt,
  type Spot,
} from "./facts";

const sendBooking = (input: Parameters<typeof createBooking>[0]["data"]) => createBooking({ data: input });
const sendSale = (input: Parameters<typeof createSale>[0]["data"]) => createSale({ data: input });
async function loadOptions({ slug, memberId, session }: { slug: string; memberId: string; session: SessionRef }): Promise<Result<MemberOptions>> {
  if ("occurrence_id" in session) return getBookingOptions({ data: { slug, memberId, id: session.occurrence_id } });
  const result = await getOpenTimeOptions({ data: { slug, memberId, open_time: session.open_time } });
  return result.ok ? { ok: true, data: { ...result.data, booking: null } } : result;
}

const icon = { "aria-hidden": true, focusable: false } as const;

type SessionRef = { occurrence_id: string } | { open_time: Schemas["OpenTimeInput"] };
type MemberOptions = Pick<Schemas["StaffBookingOptions"], "member" | "rights" | "ticket_prices" | "booking">;
type Choice = { kind: "right"; id: string } | { kind: "price"; id: string };

export type BookingSession = Pick<Schemas["Occurrence"], "id" | "starts_at" | "ends_at" | "capacity" | "spots_taken" | "spots_left">;
type BookingProgram = Pick<Schemas["Program"], "name" | "kind"> & { location_name: string };

export function BookMemberDialog({
  program,
  roster: fixed,
  sessions = [],
  appointment,
  mode = "book",
  onClose,
}: {
  program?: BookingProgram;
  roster?: BookingSession;
  sessions?: BookingSession[];
  appointment?: AppointmentStart;
  mode?: "book" | "sell";
  onClose: () => void;
}) {
  const organization = useOrganization();
  const desk = useDeskLocation();
  const can = useCan();
  const router = useRouter();
  const navigate = useNavigate();
  const toast = useToast();
  const options = useAction(loadOptions);
  const booking = useAction(sendBooking);
  const sale = useAction(sendSale);
  const canBook = can("bookings:create") && mode === "book";
  const canSell = can("purchases:create");
  const [sessionId, setSessionId] = useState(() => fixed?.id ?? sessions[0]?.id ?? "");
  const roster = fixed ?? sessions.find((session) => session.id === sessionId) ?? sessions[0];
  const [time, setTime] = useState<PickedTime | null>(null);
  const [timesVersion, setTimesVersion] = useState(0);
  const session: SessionRef | null = roster ? { occurrence_id: roster.id } : time && { open_time: time.openTime };
  const spotsLeft = roster?.spots_left ?? time?.capacity ?? 1;

  const [member, setMember] = useState<Schemas["Member"] | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [spots, setSpots] = useState<Spot[]>([]);
  const [otherMembers, setOtherMembers] = useState<Schemas["Member"][]>([]);
  const loadedOthersFor = useRef<string | null>(null);
  const [spotError, setSpotError] = useState<string | null>(null);
  const attempt = useRef<SaleAttempt | null>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  const choicesRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const full = spotsLeft === 0;
  const loaded = options.data;
  const rights = canBook && loaded ? loaded.rights : [];
  const prices = canSell && loaded ? loaded.ticket_prices : [];
  const count = Math.max(spots.length, 1);
  const pending = booking.pending || sale.pending;
  const chosenRight = choice?.kind === "right" ? rights.find((right) => right.id === choice.id) : undefined;
  const chosenPrice = choice?.kind === "price" ? prices.find((price) => price.id === choice.id) : undefined;
  const blocked = !session || full || !!loaded?.booking;

  async function choose(next: Schemas["Member"] | null, at: SessionRef | null = session, moveFocus = true) {
    setMember(next);
    setChoice(null);
    setSpots([]);
    setSpotError(null);
    attempt.current = null;
    booking.reset();
    sale.reset();
    options.reset();
    if (!next) {
      if (moveFocus) requestAnimationFrame(() => searchRef.current?.focus());
      return;
    }
    if (moveFocus) requestAnimationFrame(() => changeRef.current?.focus());
    if (!at) return;
    const result = await options.run({ slug: organization.slug, session: at, memberId: next.id });
    if (!result.ok) return;
    const firstRight = canBook ? result.data.rights[0] : undefined;
    const firstPrice = canSell ? result.data.ticket_prices[0] : undefined;
    setChoice(firstRight ? { kind: "right", id: firstRight.id } : firstPrice ? { kind: "price", id: firstPrice.id } : null);
    if (moveFocus) requestAnimationFrame(() => choicesRef.current?.querySelector<HTMLInputElement>("input[name='book-choice']:checked")?.focus());
  }

  function pickTime(next: PickedTime | null) {
    setTime(next);
    void choose(member, next && { open_time: next.openTime }, false);
  }

  function lost(error: Failure) {
    if (error.code === "occurrence_unavailable") setTimesVersion((version) => version + 1);
  }

  function edited() {
    booking.reset();
    sale.reset();
  }

  async function submit() {
    if (!member || !session || pending || blocked) return;
    if (chosenRight) {
      const result = await booking.run({ slug: organization.slug, ...session, member_id: member.id, entitlement_id: chosenRight.id });
      if (!result.ok) return lost(result.error);
      onClose();
      toast.show({ tone: "success", title: `${member.name} booked with ${chosenRight.name}` });
      void router.invalidate();
      return;
    }
    if (!chosenPrice || !desk) return;
    const missing = missingSpot(spots);
    if (missing >= 0) {
      setSpotError(`Choose a member or type a guest name for spot ${missing + 1}.`);
      return;
    }
    setSpotError(null);
    const attendees = ticketAttendees(spots);
    const request = {
      member_id: member.id,
      price_id: chosenPrice.id,
      location_id: desk.id,
      ...session,
      ...(attendees ? { quantity: attendees.length, attendees } : {}),
    };
    attempt.current = saleAttempt(request, attempt.current);
    const result = await sale.run({ slug: organization.slug, idempotencyKey: attempt.current.key, ...request });
    if (!result.ok) return lost(result.error);
    attempt.current = null;
    onClose();
    const saleId = result.data.id;
    toast.show({
      tone: "success",
      title: "Ticket sale recorded",
      action: { label: "Open sale", onClick: () => void navigate({ to: "/$org/sales/$saleId", params: { org: organization.slug, saleId } }) },
    });
    void router.invalidate();
  }

  const label = chosenRight ? `Book with ${chosenRight.name}` : chosenPrice ? sellLabel(chosenPrice, count) : "Book";
  return (
    <SaleDialog
      title={appointment ? "Book appointment" : mode === "sell" ? "Sell ticket" : "Book member"}
      wide
      className="book-dialog"
      initialFocus={searchRef}
      pending={pending}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={(shortcut) => (
        <SubmitButton
          compact
          pending={pending}
          pendingLabel={chosenPrice ? "Selling…" : "Booking…"}
          disabled={!member || !choice || blocked || options.pending || (!!chosenPrice && !desk)}
          aria-keyshortcuts="Meta+Enter Control+Enter"
        >
          {label}
          {shortcut}
        </SubmitButton>
      )}
    >
      {appointment ? (
        <AppointmentPicker key={timesVersion} start={time ? { ...appointment, ...time.at } : appointment} time={time} disabled={pending} onPick={pickTime} />
      ) : null}
      {roster && program ? (
      <div className="book-dialog__group">
        {fixed ? (
          <span className="book-dialog__label">Session</span>
        ) : (
          <label className="book-dialog__label" htmlFor="book-session">
            Session
          </label>
        )}
        <SessionCard session={roster} program={program} picker={!fixed}>
          {fixed ? null : (
            <Select
              id="book-session"
              searchable
              className="session-card__picker"
              value={roster.id}
              disabled={pending}
              options={sessions.map((session) => ({
                value: session.id,
                label: `${sessionName(session.starts_at, organization.timezone)} · ${spotsLeftText(session.spots_left)}`,
              }))}
              searchLabel="Search sessions"
              onValueChange={(id) => {
                setSessionId(id);
                if (member) void choose(member, { occurrence_id: id });
              }}
            />
          )}
        </SessionCard>
      </div>
      ) : null}
      <div className="book-dialog__group">
        <span className="book-dialog__label" id="book-member-label">
          Member
        </span>
        {member ? (
          <div className="book-dialog__chosen">
            <Tile size="small">{initials(member.name).slice(0, 2)}</Tile>
            <span className="book-dialog__name">{member.name}</span>
            <span className="book-dialog__email">{member.email}</span>
            <button ref={changeRef} type="button" className="book-dialog__change" disabled={pending} onClick={() => void choose(null)}>
              Change<span className="visually-hidden"> member</span>
            </button>
          </div>
        ) : (
          <MemberSearch inputRef={searchRef} onPick={(picked) => void choose(picked)} />
        )}
        {options.error ? (
          <Line tone="critical">Their passes did not load. Choose the member again to retry.</Line>
        ) : loaded?.booking ? (
          <Line tone="info">{`${loaded.member.name} is already booked.`}</Line>
        ) : member && full ? (
          <Line tone="warning">This session is full</Line>
        ) : null}
      </div>

      {member && options.pending ? <OptionsLoading canBook={canBook} /> : null}

      {member && loaded && !loaded.booking ? (
        <div className="book-dialog__options" ref={choicesRef}>
          {canBook ? (
            <fieldset className="book-dialog__group">
              <legend className="book-dialog__label">Book with a pass or membership</legend>
              {rights.length ? (
                <div className="book-choices">
                  {rights.map((right) => (
                    <label key={right.id} className="book-choice" data-disabled={full || undefined}>
                      <span className="book-choice__tile" aria-hidden="true">
                        {right.remaining === null ? <Icon name="payments" {...icon} /> : <Icon name="pass" {...icon} />}
                      </span>
                      <span className="book-choice__text">
                        <span className="book-choice__name">{right.name}</span>
                        <span className="book-choice__detail">{rightDetail(right, organization.timezone)}</span>
                      </span>
                      <input
                        type="radio"
                        name="book-choice"
                        className="book-radio"
                        checked={choice?.kind === "right" && choice.id === right.id}
                        disabled={full || pending}
                        onChange={() => {
                          setChoice({ kind: "right", id: right.id });
                          edited();
                        }}
                      />
                    </label>
                  ))}
                </div>
              ) : (
                <p className="book-dialog__note book-dialog__none">{loaded.member.name} has no pass or membership that covers this session.</p>
              )}
            </fieldset>
          ) : null}

          {prices.length ? (
            <fieldset className="book-dialog__group book-dialog__tickets" data-divided={canBook || undefined}>
              <div className="book-dialog__ticket-head">
                <legend className="book-dialog__label">{canBook ? "Or sell a ticket for this session" : "Sell a ticket for this session"}</legend>
                <label className="book-dialog__count-label" htmlFor="book-tickets">
                  Tickets
                </label>
                <Select
                  id="book-tickets"
                  className="sale-input book-dialog__count"
                  value={String(count)}
                  disabled={full || pending}
                  options={Array.from({ length: spotChoices(spotsLeft) }, (_, index) => ({ value: String(index + 1), label: String(index + 1) }))}
                  onValueChange={(next) => {
                    const nextCount = Number(next);
                    setSpots((list) => resizeSpots(list, nextCount, member.id));
                    setSpotError(null);
                    const firstPrice = prices[0];
                    if (choice?.kind !== "price" && firstPrice) setChoice({ kind: "price", id: firstPrice.id });
                    if (nextCount > 1 && loadedOthersFor.current !== organization.slug) {
                      loadedOthersFor.current = organization.slug;
                      listMembers({ data: { slug: organization.slug } })
                        .then((result) => {
                          if (result.ok) setOtherMembers(result.data);
                          else loadedOthersFor.current = null;
                        })
                        .catch(() => {
                          loadedOthersFor.current = null;
                        });
                    }
                    edited();
                  }}
                />
              </div>
              {spots.length > 1 ? (
                <WhoIsComing
                  buyer={member}
                  others={otherMembers.filter((item) => item.id !== member.id)}
                  spots={spots}
                  error={spotError}
                  disabled={pending}
                  onChange={(index, next) => {
                    setSpots((list) => list.map((item, at) => (at === index ? next : item)));
                    setSpotError(null);
                    edited();
                  }}
                />
              ) : null}
              <div className="book-choices">
                {prices.map((price) => (
                  <label key={price.id} className="book-choice book-choice--price" data-disabled={full || undefined}>
                    <span className="book-choice__name">{price.label}</span>
                    <span className="book-choice__price">{ticketPriceText(price, count)}</span>
                    <input
                      type="radio"
                      name="book-choice"
                      className="book-radio"
                      checked={choice?.kind === "price" && choice.id === price.id}
                      disabled={full || pending}
                      onChange={() => {
                        setChoice({ kind: "price", id: price.id });
                        edited();
                      }}
                    />
                  </label>
                ))}
              </div>
              {!desk ? <Line tone="warning">Add a location before selling tickets.</Line> : null}
            </fieldset>
          ) : null}

          {booking.error ? <Failed title="Not booked." error={booking.error} /> : null}
          {sale.error ? <Failed title="The ticket sale was not recorded." error={sale.error} /> : null}
        </div>
      ) : null}
    </SaleDialog>
  );
}

function SessionCard({
  session,
  program,
  picker,
  children,
}: {
  session: BookingSession;
  program: BookingProgram;
  picker: boolean;
  children: ReactNode;
}) {
  const organization = useOrganization();
  const tz = organization.timezone;
  const start = new Date(session.starts_at);
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...options }).format(start);
  const full = session.spots_left === 0;
  return (
    <div className="session-card" data-picker={picker || undefined}>
      <span className="session-card__date" aria-hidden="true">
        <span className="session-card__month">{part({ month: "short" })}</span>
        <span className="session-card__day">{part({ day: "numeric" })}</span>
      </span>
      <span className="session-card__body">
        <span className="session-card__name">
          <Icon name={KIND_ICON[program.kind]} size={14} {...icon} />
          {program.name}
        </span>
        <span className="session-card__meta">
          {part({ weekday: "long" })}
          <span className="visually-hidden"> {part({ day: "numeric", month: "long" })}</span> · {clockRange(session.starts_at, session.ends_at, tz)} ·{" "}
          {lengthLabel(session.starts_at, session.ends_at)}
          {organization.locations.length > 1 ? ` · ${program.location_name}` : null}
        </span>
      </span>
      <span className="session-card__spots" data-full={full || undefined}>
        <SpotRow capacity={session.capacity} booked={session.spots_taken} />
        <span>{spotsLeftText(session.spots_left)}</span>
      </span>
      {picker ? <Icon name="chevronDown" size={14} className="session-card__chevron" {...icon} /> : null}
      {children}
    </div>
  );
}

function spotsLeftText(left: number): string {
  if (left === 0) return "Full";
  return left === 1 ? "1 spot left" : `${left} spots left`;
}

function MemberSearch({ inputRef, onPick }: { inputRef: RefObject<HTMLInputElement | null>; onPick: (member: Schemas["Member"]) => void }) {
  const [query, setQuery] = useState("");
  const { search, onQueryChange, showAll, cleanupRef } = useMemberSearch();
  const members = search.state === "done" ? search.members : search.state === "loading" ? (search.members ?? []) : [];
  return (
    <Command
      filter={false}
      query={query}
      onQueryChange={(next) => {
        setQuery(next);
        onQueryChange(next);
      }}
      className="book-search"
    >
      <div className="book-search__field">
        <Icon name="search" className="book-search__icon" {...icon} />
        <CommandInputPrimitive
          className="book-search__input"
          placeholder="Search by name or email"
          ref={inputRef}
          aria-labelledby="book-member-label"
          onFocus={showAll}
          onClick={showAll}
        />
      </div>
      <div className="book-search__list" ref={cleanupRef} hidden={search.state === "idle"}>
        <CommandList className="command__items">
          {members.map((member) => (
            <CommandItem key={member.id} value={member.id} className="book-search__item" onSelect={() => onPick(member)}>
              <Tile size="small">{initials(member.name).slice(0, 2)}</Tile>
              <span className="book-dialog__name">{member.name}</span>
              <span className="book-dialog__email">{member.email}</span>
            </CommandItem>
          ))}
        </CommandList>
          {search.state === "loading" && !members.length ? (
            <p className="book-search__status" role="status">
              {search.q ? "Searching members…" : "Loading members…"}
            </p>
          ) : search.state === "failed" ? (
            <p className="book-search__status" role="alert">
              Search didn't load. Check the connection, then try again.
            </p>
          ) : search.state === "done" && !members.length ? (
            <p className="book-search__status" role="status">
              {search.q ? `No members match “${search.q}”` : "No members yet"}
            </p>
          ) : null}
      </div>
    </Command>
  );
}

function WhoIsComing({
  buyer,
  others,
  spots,
  error,
  disabled,
  onChange,
}: {
  buyer: Schemas["Member"];
  others: Schemas["Member"][];
  spots: Spot[];
  error: string | null;
  disabled: boolean;
  onChange: (index: number, spot: Spot) => void;
}) {
  const missing = missingSpot(spots);
  return (
    <div className="book-spots">
      <p className="book-dialog__note">Who is coming</p>
      <ol className="book-spots__list">
        {spots.map((spot, index) => {
          const id = `book-spot-${index}`;
          const invalid = error !== null && index === missing;
          return (
            <li key={index} className="book-spot">
              <label className="book-spot__label" htmlFor={`${id}-who`}>
                Spot {index + 1}
              </label>
              <Select
                id={`${id}-who`}
                searchable
                className="sale-input book-spot__who"
                value={spot.kind === "guest" ? "guest" : spot.memberId}
                disabled={disabled}
                options={[
                  { value: buyer.id, label: buyer.name },
                  { value: "guest", label: "Guest" },
                  ...others.map((member) => ({ value: member.id, label: member.name })),
                ]}
                searchLabel="Search members"
                onValueChange={(who) =>
                  onChange(index, who === "guest" ? { ...spot, kind: "guest", memberId: "" } : { ...spot, kind: "member", memberId: who })
                }
              />
              {spot.kind === "guest" ? (
                <>
                  <Input
                    id={`${id}-name`}
                    className="sale-input book-spot__input"
                    aria-label={`Spot ${index + 1}: guest name`}
                    aria-invalid={invalid || undefined}
                    aria-describedby={invalid ? "book-spots-error" : undefined}
                    placeholder="Guest name"
                    maxLength={200}
                    value={spot.name}
                    disabled={disabled}
                    onChange={(event) => onChange(index, { ...spot, name: event.target.value })}
                  />
                  <Input
                    id={`${id}-email`}
                    className="sale-input book-spot__input"
                    aria-label={`Spot ${index + 1}: guest email, optional`}
                    placeholder="Email (optional)"
                    type="email"
                    maxLength={320}
                    value={spot.email}
                    disabled={disabled}
                    onChange={(event) => onChange(index, { ...spot, email: event.target.value })}
                  />
                </>
              ) : null}
            </li>
          );
        })}
      </ol>
      {error ? (
        <p id="book-spots-error" className="book-dialog__line book-spots__error" data-tone="critical" role="alert">
          <Icon name="notifications" {...icon} />
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Line({ tone, children }: { tone: "critical" | "warning" | "info"; children: string }) {
  return (
    <p className="book-dialog__line" data-tone={tone} role={tone === "critical" ? "alert" : "status"}>
      {tone === "critical" ? <Icon name="notifications" {...icon} /> : <span className="book-dialog__dot" aria-hidden="true" />}
      {children}
    </p>
  );
}

function Failed({ title, error }: { title: string; error: Failure }) {
  return (
    <p className="book-dialog__line" data-tone="critical" role="alert">
      <Icon name="notifications" {...icon} />
      {title} {failureMessage(error)}
    </p>
  );
}

function OptionsLoading({ canBook }: { canBook: boolean }) {
  return (
    <div className="book-dialog__group" role="status" aria-label="Loading their passes">
      {canBook ? <span className="book-dialog__label">Book with a pass or membership</span> : null}
      {[0, 1].map((index) => (
        <div key={index} className="book-choice book-choice--skeleton" aria-hidden="true">
          <span className="book-choice__tile skeleton-block" />
          <span className="book-choice__text">
            <span className="skeleton-line" style={{ width: 104 }} />
            <span className="skeleton-line" style={{ width: 66 }} />
          </span>
        </div>
      ))}
    </div>
  );
}
