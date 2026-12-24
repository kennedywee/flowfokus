import { useState } from "react";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { Icon } from "@/components/ui/icon";
import type { Schemas } from "@flowfokus/api";
import { PageActions } from "../../components/PageActions";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useToast } from "../../components/Toast";
import { Kbd, initials } from "../../components/ui";
import {
  BOOKING_STATUS_LABEL,
  failureMessage,
  formatDate,
  formatDuration,
  formatMoney,
  formatTime,
  formatWhen,
} from "../../lib/format";
import { useAction, useIdempotencyKey } from "../../lib/hooks";
import { useCan, useDeskLocation, useLocationName, useOrganization } from "../../lib/organization";
import { useShortcut } from "../../lib/shortcuts";
import { useNow } from "../../lib/use-now";
import { useMonthYear, useShortDate } from "./dates";
import type { MemberRecord } from "../../lib/staff.functions";
import { allowSignIn, renewMembership, unlinkMember } from "../../lib/staff.functions";
import {
  balanceDue,
  formatSpan,
  holdRows,
  isUpcoming,
  memberActivity,
  saleMarks,
  totalPaid,
  visibleHolds,
  type HoldRow,
  type SaleMark,
} from "./facts";
import { answerText, formatDay } from "../forms/facts";
import { RecordPanels } from "../apps/RecordPanels";
import { RecordFields } from "../objects/RecordFields";
import { MemberForms } from "../forms/MemberForms";
import { EditMember } from "./EditMember";
import { Horizon } from "./Horizon";
import { Empty, Section } from "./Section";
import { horizonFor } from "./timeline";
import { lineName, paymentFact, paymentMethods, saleName } from "../sales/facts";
import { METHOD_ICON } from "../sales/SaleFacts";
import { ActivityFeed, type FeedItem } from "@/components/parts/Activity";
import { DetailHero, DetailLayout, HeroTile, PanelGroup, PanelRow, PanelRows } from "@/components/parts/DetailLayout";
import {
  CellStack,
  ListTable,
  ListTableBody,
  ListTableCell,
  ListTableLoading,
  ListTableRow,
  type ListColumn,
} from "@/components/parts/ListTable";
import { RecordSections } from "@/components/parts/RecordSections";
import { CreditRing, StatusMark, TimeMark } from "@/components/parts/marks";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const sendAllow = (input: Parameters<typeof allowSignIn>[0]["data"]) => allowSignIn({ data: input });
const sendUnlink = (input: Parameters<typeof unlinkMember>[0]["data"]) => unlinkMember({ data: input });
const sendRenewal = (input: Parameters<typeof renewMembership>[0]["data"]) => renewMembership({ data: input });

const icon = { "aria-hidden": true, focusable: false } as const;

const RECENT = 5;
const SALES_LIMIT = 100;

export function MemberDetails({ record, loadedAt }: { record: MemberRecord;  loadedAt: number }) {
  const { member, sales } = record;
  const now = useNow(loadedAt);
  const router = useRouter();
  return (
    <DetailLayout record="member" className="member-details" panel={<><Contact member={member} /><Highlights member={member} /><RecordFields screen="member" id={member.id} /></>}>
      <MemberHero record={record} />
      <MemberActions key={member.id} record={record} />
      <RecordSections
        page="member"
        sections={{
          timeline: <HorizonSection member={member} sales={sales} now={now} />,
          holds: <Holds member={member} sales={sales} now={now} />,
          sales: <RecentSales sales={sales} memberId={member.id} now={now} />,
          bookings: <Bookings bookings={member.bookings} now={now} />,
          apps: <RecordPanels screen="member" id={member.id} name={member.name} />,
          forms: <MemberForms key={`forms-${member.id}`} memberId={member.id} onRecorded={() => void router.invalidate()} />,
          activity: <Activity record={record} now={now} />,
        }}
      />
    </DetailLayout>
  );
}

function MemberHero({ record }: { record: MemberRecord }) {
  const { member, sales } = record;
  const organization = useOrganization();
  const monthYear = useMonthYear();
  const paid = totalPaid(sales);
  const due = balanceDue(sales);
  const zero = formatMoney(0, organization.currency);
  return (
    <DetailHero
      tile={<HeroTile initials={initials(member.name)} />}
      title={member.name}
      line={
        <>
          Member since{" "}
          <time dateTime={member.created_at}>{monthYear(member.created_at)}</time>
        </>
      }
      stats={
        sales.length >= SALES_LIMIT
          ? undefined
          : [
              { value: paid.length ? paid.join(" + ") : zero, label: "paid" },
              { value: due.length ? due.join(" + ") : zero, label: "balance due" },
            ]
      }
    />
  );
}

function MemberActions({ record }: { record: MemberRecord }) {
  const { member } = record;
  const organization = useOrganization();
  const can = useCan();
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const [renewing, setRenewing] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [editing, setEditing] = useState(false);
  const allow = useAction(sendAllow);
  const unlink = useAction(sendUnlink);
  const canSell = can("purchases:create");
  const canRenew = member.renewal !== null && canSell;
  const canLink = can("members:link");
  const linked = member.linked_email;
  const sell = () =>
    void navigate({ to: "/$org/sales/new", params: { org: organization.slug }, search: { member: member.id } });
  useShortcut("s", sell, { enabled: canSell });

  async function allowAgain() {
    const result = await allow.run({ slug: organization.slug, id: member.id });
    if (result.ok) {
      toast.show({ tone: "success", title: "Sign-in allowed" });
      void router.invalidate();
    } else toast.show({ tone: "error", title: "The sign-in is still blocked", body: failureMessage(result.error) });
  }

  return (
    <>
      <PageActions>
        {canSell ? (
          <Link
            to="/$org/sales/new"
            params={{ org: organization.slug }}
            search={{ member: member.id }}
            className={buttonVariants({ size: "compact" })}
            aria-keyshortcuts="S"
          >
            Sell
            <Kbd>S</Kbd>
          </Link>
        ) : null}
        {canRenew || canLink ? (
          <DropdownMenu>
            <DropdownMenuTrigger className="button button--ghost button--icon button--compact" aria-label="More actions">
              <Icon name="more" {...icon} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {canLink ? (
                <DropdownMenuItem onClick={() => setEditing(true)}>
                  <Icon name="edit" {...icon} />
                  Edit member…
                </DropdownMenuItem>
              ) : null}
              {canRenew ? (
                <DropdownMenuItem onClick={() => setRenewing(true)}>
                  <Icon name="sort" {...icon} />
                  Renew membership…
                </DropdownMenuItem>
              ) : null}
              {canLink && linked ? (
                <DropdownMenuItem onClick={() => setUnlinking(true)}>
                  <Icon name="profile" {...icon} />
                  Unlink sign-in…
                </DropdownMenuItem>
              ) : null}
              {canLink && member.sign_in_blocked ? (
                <DropdownMenuItem disabled={allow.pending} onClick={() => void allowAgain()}>
                  <Icon name="profile" {...icon} />
                  Allow sign-in
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </PageActions>
      {member.renewal && canRenew ? (
        <RenewDialog member={member} renewal={member.renewal} open={renewing} onClose={() => setRenewing(false)} />
      ) : null}
      {editing ? <EditMember member={member} onClose={() => setEditing(false)} /> : null}
      <ConfirmDialog
        open={unlinking}
        tone="critical"
        title={`Unlink ${member.name}'s sign-in?`}
        confirmLabel="Unlink"
        pendingLabel="Unlinking…"
        pending={unlink.pending}
        onConfirm={async () => {
          const result = await unlink.run({ slug: organization.slug, id: member.id });
          setUnlinking(false);
          if (result.ok) {
            toast.show({ tone: "success", title: "Sign-in unlinked" });
            void router.invalidate();
          } else {
            toast.show({ tone: "error", title: "The sign-in was not unlinked", body: failureMessage(result.error) });
          }
        }}
        onCancel={() => setUnlinking(false)}
      />
    </>
  );
}

function RenewDialog({
  member,
  renewal,
  open,
  onClose,
}: {
  member: Schemas["MemberDetail"];
  renewal: Schemas["RenewalTerms"];
  open: boolean;
  onClose: () => void;
}) {
  const organization = useOrganization();
  const location = useDeskLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const action = useAction(sendRenewal);
  const [key, renewKey] = useIdempotencyKey();
  const price = formatMoney(renewal.amount_minor, renewal.currency);

  async function renew() {
    if (!location) return;
    const result = await action.run({ slug: organization.slug, idempotencyKey: key, memberId: member.id, location_id: location.id });
    if (result.ok) {
      renewKey();
      onClose();
      toast.show({ tone: "success", title: "Renewal recorded" });
      void navigate({ to: "/$org/sales/$saleId", params: { org: organization.slug, saleId: result.data.id } });
    }
  }

  return (
    <ConfirmDialog
      open={open}
      title={`Renew ${member.name} for ${price}?`}
      confirmLabel={`Renew for ${price}`}
      pendingLabel="Recording…"
      pending={action.pending}
      onConfirm={() => void renew()}
      onCancel={() => {
        action.reset();
        onClose();
      }}
    >
      <p>
        {lineName(renewal)}, {renewal.price_label}: {formatDuration(renewal.duration_days)}. Starts{" "}
        {formatDate(renewal.starts_at, organization.timezone)}.
      </p>
      <p>{location ? `Sold at ${location.name}.` : "Add a location before you renew."}</p>
      {action.error ? <p role="alert">{failureMessage(action.error)}</p> : null}
    </ConfirmDialog>
  );
}

const HOLD_COLUMNS: ListColumn[] = [
  { id: "hold", label: "Hold" },
  { id: "status", label: "Status", width: "200px", align: "end" },
];

function HorizonSection({ member, sales, now }: { member: Schemas["MemberDetail"]; sales: Schemas["Sale"][]; now: number }) {
  const { timezone } = useOrganization();
  const productName = (saleId: string) => {
    const line = sales.find((sale) => sale.id === saleId)?.line_items.find((line) => line.terms.kind === "membership");
    return line ? lineName(line) : "Membership period";
  };
  const horizon = horizonFor(member, productName, now, timezone);
  if (horizon.events.length < 2) return null;
  return <Horizon horizon={horizon} timezone={timezone} />;
}

function HoldStatusMark({ status }: { status: HoldRow["status"] }) {
  if (status.kind === "credit") return <CreditRing left={status.left} total={status.total} />;
  if (status.kind === "time") {
    return (
      <TimeMark fraction={status.fraction} tone={status.tone}>
        {status.text}
      </TimeMark>
    );
  }
  return <span className="cell-muted">{status.text}</span>;
}

function Holds({ member, sales, now }: { member: Schemas["MemberDetail"]; sales: Schemas["Sale"][]; now: number }) {
  const organization = useOrganization();
  const locationName = useLocationName();
  const shortDate = useShortDate(now);
  const [all, setAll] = useState(false);
  const rows = holdRows(member, sales, now, shortDate, locationName);
  const shown = all ? rows : visibleHolds(rows);
  return (
    <Section id="holds" title="Holds" more={rows.length > shown.length || all ? { open: all, onToggle: () => setAll(!all) } : null}>
      {rows.length ? (
        <ListTable label="Holds" density="two-line" className="list-table--bare" columns={HOLD_COLUMNS}>
          <ListTableBody>
            {shown.map((row) => (
              <ListTableRow key={row.id}>
                <ListTableCell>
                  <CellStack
                    title={
                      row.saleId ? (
                        <Link to="/$org/sales/$saleId" params={{ org: organization.slug, saleId: row.saleId }} className="list-table__link">
                          {row.title}
                        </Link>
                      ) : (
                        row.title
                      )
                    }
                    sub={row.sub}
                  />
                </ListTableCell>
                <ListTableCell align="end" className="member-status">
                  <HoldStatusMark status={row.status} />
                </ListTableCell>
              </ListTableRow>
            ))}
          </ListTableBody>
        </ListTable>
      ) : (
        <Empty>No membership or pass yet.</Empty>
      )}
    </Section>
  );
}

const SALE_COLUMNS: ListColumn[] = [
  { id: "sale", label: "Sale" },
  { id: "payment", label: "Payment", width: "88px" },
  { id: "fulfillment", label: "Fulfillment", width: "120px" },
  { id: "method", label: "Method", width: "152px" },
  { id: "amount", label: "Amount", width: "112px", align: "end" },
];

function MarkOf({ mark }: { mark: SaleMark }) {
  return (
    <StatusMark kind={mark.kind} tone={mark.tone}>
      {mark.label}
    </StatusMark>
  );
}

function RecentSales({ sales, memberId, now }: { sales: Schemas["Sale"][]; memberId: string; now: number }) {
  const organization = useOrganization();
  const can = useCan();
  const shortDate = useShortDate(now);
  const [all, setAll] = useState(false);
  const shown = all ? sales : sales.slice(0, RECENT);
  return (
    <Section id="sales" title="Recent sales" more={sales.length > RECENT ? { open: all, onToggle: () => setAll(!all) } : null}>
      {sales.length ? (
        <ListTable label="Recent sales" density="two-line" className="list-table--bare member-sales" columns={SALE_COLUMNS}>
          <ListTableBody>
            {shown.map((sale) => {
              const marks = saleMarks(sale);
              const methods = paymentMethods(sale);
              const methodIcon = sale.payments[0] ? METHOD_ICON[sale.payments[0].method] : null;
              const payment = paymentFact(sale);
              return (
                <ListTableRow key={sale.id}>
                  <ListTableCell>
                    <CellStack
                      title={
                        <Link to="/$org/sales/$saleId" params={{ org: organization.slug, saleId: sale.id }} className="list-table__link">
                          {saleName(sale)}
                        </Link>
                      }
                      sub={`${sale.number} · Sold ${shortDate(sale.purchased_at)}`}
                    />
                  </ListTableCell>
                  <ListTableCell className="member-sales__payment">
                    <MarkOf mark={marks.payment} />
                  </ListTableCell>
                  <ListTableCell className="member-sales__fulfillment">
                    <MarkOf mark={marks.fulfillment} />
                  </ListTableCell>
                  <ListTableCell className="cell-muted member-sales__method">
                    <span className="member-method">
                      {methodIcon ? <Icon name={methodIcon} size={14} {...icon} /> : null}
                      <span title={methods ?? undefined}>{methods ?? "—"}</span>
                    </span>
                  </ListTableCell>
                  <ListTableCell align="end" className="member-sales__amount">
                    <span className="member-amount">
                      <span className="cell-figure">{formatMoney(sale.total_minor, sale.currency)}</span>
                      {!sale.voided_at && sale.balance_minor > 0 ? (
                        <span className="member-amount__note" data-state={payment.state}>
                          {formatMoney(sale.balance_minor, sale.currency)} due
                        </span>
                      ) : sale.refunded_minor > 0 ? (
                        <span className="member-amount__note">{formatMoney(sale.refunded_minor, sale.currency)} refunded</span>
                      ) : null}
                    </span>
                  </ListTableCell>
                </ListTableRow>
              );
            })}
          </ListTableBody>
        </ListTable>
      ) : (
        <Empty>
          No sales yet.
          {can("purchases:create") ? (
            <>
              {" "}
              <Link to="/$org/sales/new" params={{ org: organization.slug }} search={{ member: memberId }}>
                Sell a membership or pass
              </Link>
              .
            </>
          ) : null}
        </Empty>
      )}
    </Section>
  );
}

const BOOKING_COLUMNS: ListColumn[] = [
  { id: "booking", label: "Booking" },
  { id: "right", label: "Right used", width: "240px" },
  { id: "when", label: "When", width: "104px", align: "end" },
];

function useBookingTime() {
  const { timezone } = useOrganization();
  const day = new Intl.DateTimeFormat("en-MY", { timeZone: timezone, weekday: "short", day: "numeric", month: "short" });
  return (booking: Schemas["Booking"]) =>
    `${day.format(new Date(booking.starts_at))}, ${formatTime(booking.starts_at, timezone)} – ${formatTime(booking.ends_at, timezone)}`;
}

function Bookings({ bookings, now }: { bookings: Schemas["Booking"][]; now: number }) {
  const organization = useOrganization();
  const bookingTime = useBookingTime();
  const [all, setAll] = useState(false);
  const upcoming = bookings.filter((booking) => isUpcoming(booking, now));
  const earlier = bookings.filter((booking) => !isUpcoming(booking, now));
  const initial = upcoming.length ? upcoming.slice(0, RECENT) : earlier.slice(0, 3);
  const shown = all ? bookings : initial;
  return (
    <Section id="bookings" title="Bookings" more={bookings.length > initial.length ? { open: all, onToggle: () => setAll(!all) } : null}>
      {bookings.length ? (
        <ListTable label="Bookings" density="two-line" className="list-table--bare member-bookings" columns={BOOKING_COLUMNS}>
          <ListTableBody>
            {shown.map((booking) => (
              <ListTableRow key={booking.id}>
                <ListTableCell>
                  <CellStack
                    title={
                      <Link
                        to="/$org/calendar/$occurrenceId"
                        params={{ org: organization.slug, occurrenceId: booking.occurrence_id }}
                        className="list-table__link"
                      >
                        {booking.program.name}
                      </Link>
                    }
                    sub={
                      <time dateTime={booking.starts_at}>{bookingTime(booking)}</time>
                    }
                  />
                </ListTableCell>
                <ListTableCell className="cell-muted member-bookings__right">
                  <span className="member-bookings__text">
                    {booking.source === "ticket" ? "Ticket" : booking.entitlement ? `Uses ${booking.entitlement.name}` : "Held for payment"}
                  </span>
                </ListTableCell>
                <ListTableCell align="end" className="cell-figure member-bookings__when">
                  {isUpcoming(booking, now) ? `In ${formatSpan(Date.parse(booking.starts_at) - now)}` : BOOKING_STATUS_LABEL[booking.status]}
                </ListTableCell>
              </ListTableRow>
            ))}
          </ListTableBody>
        </ListTable>
      ) : (
        <Empty>No bookings yet.</Empty>
      )}
    </Section>
  );
}

function Activity({ record, now }: { record: MemberRecord; now: number }) {
  const organization = useOrganization();
  const locationName = useLocationName();
  const items = memberActivity(record, locationName).map(
    (event): FeedItem => ({ kind: "event", id: event.id, tone: event.tone, time: formatWhen(event.at, organization.timezone, new Date(now)), children: event.text }),
  );
  return <ActivityFeed items={items} visible={RECENT} />;
}

function siteLabel({ email, linked_email: linked, sign_in_blocked: blocked }: Schemas["MemberDetail"]): string {
  if (linked) return linked.toLowerCase() === email.toLowerCase() ? "Linked" : `Linked · ${linked}`;
  return blocked ? "Blocked" : "No sign-in yet";
}

function Contact({ member }: { member: Schemas["MemberDetail"] }) {
  return (
    <PanelGroup title="Contact">
      <PanelRows>
        <PanelRow label="Email">
          <a className="panel-link" href={`mailto:${member.email}`}>
            {member.email}
          </a>
        </PanelRow>
        {member.birthday ? <PanelRow label="Birthday">{formatDay(member.birthday)}</PanelRow> : null}
        {member.marketing_opt_out ? <PanelRow label="Marketing email">No</PanelRow> : null}
        <PanelRow label="Public site">{siteLabel(member)}</PanelRow>
      </PanelRows>
    </PanelGroup>
  );
}

function Highlights({ member }: { member: Schemas["MemberDetail"] }) {
  if (!member.highlights?.length) return null;
  return (
    <PanelGroup title="From forms">
      <PanelRows>
        {member.highlights.map((item) => (
          <PanelRow key={item.field_id} label={item.label}>
            {answerText(item.value, formatDay, item.kind)}
          </PanelRow>
        ))}
      </PanelRows>
    </PanelGroup>
  );
}

export function MemberDetailsLoading() {
  return (
    <DetailLayout
      record="member"
      className="member-details"
      panel={
        <PanelGroup title="Contact">
          <PanelRows>
            {[0, 1].map((row) => (
              <div key={row} className="panel-row">
                <dt className="skeleton panel-loading__label" />
                <dd className="skeleton panel-loading__value" />
              </div>
            ))}
          </PanelRows>
        </PanelGroup>
      }
    >
      <div role="status" aria-busy="true" aria-label="Loading member" className="member-loading">
        <header className="hero">
          <span className="tile tile--hero skeleton" />
          <div className="hero__text">
            <span className="skeleton member-loading__title" />
            <span className="skeleton member-loading__line" />
          </div>
        </header>
        {["Holds", "Recent sales"].map((title) => (
          <section key={title} className="member-section">
            <div className="member-section__head">
              <h2>{title}</h2>
            </div>
            <ListTable label={`${title} (loading)`} density="two-line" className="list-table--bare" columns={HOLD_COLUMNS}>
              <ListTableLoading rows={2} label={`Loading ${title.toLowerCase()}`} />
            </ListTable>
          </section>
        ))}
      </div>
    </DetailLayout>
  );
}
