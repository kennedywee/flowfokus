import { type FormEvent, type ReactNode, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Icon } from "@/components/ui/icon";
import { FormNotice } from "../../components/FormNotice";
import { DetailHero, DetailLayout, HeroTile } from "@/components/parts/DetailLayout";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatMoney } from "../../lib/format";
import { useCan, useOrganization } from "../../lib/organization";
import { Section } from "../members/Section";
import { KIND_ICON } from "./kinds";
import { pricesOnSale } from "./facts";
import { SessionFields, TicketFields, useAddSessions, useNewTicket } from "./ProgramDialogs";
import { usePublishProgram } from "./publish";
import { SETUP_STEPS, reachableStep, setupState, stepDone, type SetupState, type SetupStep } from "./setup";

type Program = Schemas["ProgramDetail"];

const STEP_LABEL: Record<SetupStep, string> = { sessions: "Sessions", ticket: "Ticket", publish: "Publish" };

const icon = { "aria-hidden": true, focusable: false } as const;

function useGoTo(program: Program) {
  const organization = useOrganization();
  const navigate = useNavigate();
  return (step: SetupStep) =>
    navigate({ to: "/$org/programs/$programId/setup", params: { org: organization.slug, programId: program.id }, search: { step } });
}

export function ProgramSetup({ program, step }: { program: Program; step?: SetupStep }) {
  const can = useCan();
  const state = setupState(program);
  const current = reachableStep(step, state);
  if (!can("programs:manage")) {
    return (
      <DetailLayout record="program" className="program-form">
        <div className="list-state" role="status">
          <p className="list-state__title">Your role cannot change programs.</p>
        </div>
      </DetailLayout>
    );
  }
  return (
    <DetailLayout record="program" className="program-form">
      <DetailHero tile={<HeroTile icon={KIND_ICON[program.kind]} />} title={program.name} />
      <SetupProgress program={program} state={state} current={current} />
      {current === "sessions" ? <SessionsStep program={program} state={state} /> : null}
      {current === "ticket" ? <TicketStep program={program} state={state} /> : null}
      {current === "publish" ? <PublishStep program={program} /> : null}
    </DetailLayout>
  );
}

function SetupProgress({ program, state, current }: { program: Program; state: SetupState; current: SetupStep }) {
  const goTo = useGoTo(program);
  const position = SETUP_STEPS.indexOf(current) + 1;
  return (
    <nav aria-label="Setup steps">
      <p className="program-steps__count">
        Step {position} of {SETUP_STEPS.length}: {STEP_LABEL[current]}
      </p>
      <ol className="program-steps__list">
        {SETUP_STEPS.map((step) => {
          const done = stepDone(state, step);
          const isCurrent = step === current;
          const label = (
            <>
              <span className="program-steps__mark" aria-hidden="true">
                {done ? <Icon name="check" size={12} {...icon} /> : SETUP_STEPS.indexOf(step) + 1}
              </span>
              <span>{STEP_LABEL[step]}</span>
            </>
          );
          return (
            <li key={step} className="program-steps__item" data-current={isCurrent || undefined} data-done={done || undefined}>
              {done && !isCurrent ? (
                <button type="button" className="program-steps__link" onClick={() => void goTo(step)}>
                  {label}
                </button>
              ) : (
                <span className="program-steps__link" aria-current={isCurrent ? "step" : undefined} aria-disabled={isCurrent ? undefined : true}>
                  {label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function StepFooter({ back, children }: { back: ReactNode; children: ReactNode }) {
  return (
    <div className="program-setup__footer">
      <div>{back}</div>
      <div className="program-setup__actions">{children}</div>
    </div>
  );
}

function BackLink({ children, onClick }: { children: string; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="compact" onClick={onClick}>
      <Icon name="chevronLeft" size={14} {...icon} />
      {children}
    </Button>
  );
}

function SessionsStep({ program, state }: { program: Program; state: SetupState }) {
  const organization = useOrganization();
  const goTo = useGoTo(program);
  const plan = useAddSessions(program, () => void goTo("ticket"));
  const { action } = plan;
  const done = state.sessions;
  return (
    <Section id="setup-sessions" title="Sessions">
      <form
        className="program-form__form"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          if (!action.pending) void plan.submit();
        }}
        noValidate
      >
        <div className="program-form__fields">
          <SessionFields program={program} plan={plan} />
        </div>
        {action.error ? <FormNotice title="No sessions were added" error={action.error} /> : null}
        <StepFooter back={<Link to="/$org/programs/$programId/edit" params={{ org: organization.slug, programId: program.id }} className={buttonVariants({ variant: "ghost", size: "compact" })}>Edit details</Link>}>
          {done ? (
            <>
              <Button type="submit" variant="secondary" size="compact" disabled={action.pending} aria-busy={action.pending || undefined}>
                {action.pending ? "Adding…" : "Add more sessions"}
              </Button>
              <Button type="button" size="compact" onClick={() => void goTo("ticket")}>
                Continue to Ticket
              </Button>
            </>
          ) : (
            <>
              <span className="program-setup__next">Next: Ticket</span>
              <Button type="submit" size="compact" disabled={action.pending} aria-busy={action.pending || undefined}>
                {action.pending ? "Adding…" : "Add sessions"}
              </Button>
            </>
          )}
        </StepFooter>
      </form>
    </Section>
  );
}

function TicketStep({ program, state }: { program: Program; state: SetupState }) {
  const goTo = useGoTo(program);
  const ticket = useNewTicket(program, () => void goTo("publish"));
  const { action } = ticket;
  const onSale = pricesOnSale(program);
  return (
    <Section id="setup-ticket" title="Ticket">
      <form
        className="program-form__form"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          if (!action.pending) void ticket.submit();
        }}
        noValidate
      >
        {onSale.length ? (
          <ul className="program-setup__prices" aria-label="Tickets on sale">
            {onSale.map((price) => (
              <li key={price.id}>
                {price.label} · {formatMoney(price.amount_minor, price.currency)}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="program-form__fields">
          <TicketFields ticket={ticket} />
        </div>
        {action.error && action.error.code !== "validation_failed" ? <FormNotice title="The ticket price was not added" error={action.error} /> : null}
        <StepFooter back={<BackLink onClick={() => void goTo("sessions")}>Back to Sessions</BackLink>}>
          {state.ticket ? (
            <>
              <Button type="submit" variant="secondary" size="compact" disabled={action.pending} aria-busy={action.pending || undefined}>
                {action.pending ? "Adding…" : "Add another ticket"}
              </Button>
              <Button type="button" size="compact" onClick={() => void goTo("publish")}>
                Continue to Publish
              </Button>
            </>
          ) : (
            <>
              <span className="program-setup__next">Next: Publish</span>
              <Button type="submit" size="compact" disabled={action.pending} aria-busy={action.pending || undefined}>
                {action.pending ? "Adding…" : "Add ticket"}
              </Button>
            </>
          )}
        </StepFooter>
      </form>
    </Section>
  );
}

function PublishStep({ program }: { program: Program }) {
  const goTo = useGoTo(program);
  const organization = useOrganization();
  const navigate = useNavigate();
  const publish = usePublishProgram();
  const [pending, setPending] = useState(false);
  const upcoming = program.occurrences.length;
  const onSale = pricesOnSale(program);

  async function publishNow() {
    if (pending) return;
    setPending(true);
    const ok = await publish(program.id, true);
    setPending(false);
    if (ok) void navigate({ to: "/$org/programs/$programId", params: { org: organization.slug, programId: program.id } });
  }

  return (
    <Section id="setup-publish" title="Publish">
      <dl className="program-setup__summary">
        <div>
          <dt>Sessions</dt>
          <dd>{upcoming ? `${upcoming} upcoming` : "None"}</dd>
        </div>
        <div>
          <dt>Tickets</dt>
          <dd>{onSale.map((price) => `${price.label} · ${formatMoney(price.amount_minor, price.currency)}`).join(", ") || "None on sale"}</dd>
        </div>
        <div>
          <dt>Visibility</dt>
          <dd>{program.published ? "Published" : "Staff only"}</dd>
        </div>
      </dl>
      <StepFooter back={<BackLink onClick={() => void goTo("ticket")}>Back to Ticket</BackLink>}>
        {program.published ? null : (
          <Link to="/$org/programs/$programId" params={{ org: organization.slug, programId: program.id }} className={buttonVariants({ variant: "secondary", size: "compact" })}>
            Keep as staff only
          </Link>
        )}
        {program.published ? (
          <Link to="/$org/programs/$programId" params={{ org: organization.slug, programId: program.id }} className={buttonVariants({ size: "compact" })}>
            Open program
          </Link>
        ) : (
          <Button type="button" size="compact" disabled={pending} aria-busy={pending || undefined} onClick={() => void publishNow()}>
            {pending ? "Publishing…" : "Publish"}
          </Button>
        )}
      </StepFooter>
    </Section>
  );
}
