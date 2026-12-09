import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Icon } from "@/components/ui/icon";
import { FormNotice } from "../../components/FormNotice";
import { DetailHero, DetailLayout, HeroTile } from "@/components/parts/DetailLayout";
import { Button } from "@/components/ui/button";
import { useCan, useOrganization } from "../../lib/organization";
import { Section } from "../members/Section";
import { KIND_ICON } from "./kinds";
import { SessionFields, TicketFields, useAddSessions, useNewTicket } from "./ProgramDialogs";
import { usePublishProgram } from "./publish";
import { SETUP_STEPS, firstOpenStep, setupState, stepDone, type SetupStep } from "./setup";

type Program = Schemas["ProgramDetail"];

const STEP_LABEL: Record<SetupStep, string> = { sessions: "Sessions", ticket: "Ticket", publish: "Publish" };

const icon = { "aria-hidden": true, focusable: false } as const;

function useStepNavigation(program: Program) {
  const organization = useOrganization();
  const navigate = useNavigate();
  return (step: SetupStep) =>
    navigate({ to: "/$org/programs/$programId/setup", params: { org: organization.slug, programId: program.id }, search: { step } });
}

function openProgram(program: Program, organizationSlug: string) {
  return { to: "/$org/programs/$programId" as const, params: { org: organizationSlug, programId: program.id } };
}

export function ProgramSetup({ program, step }: { program: Program; step?: SetupStep }) {
  const can = useCan();
  const state = setupState(program);
  const current = step ?? firstOpenStep(state) ?? "publish";
  if (!can("programs:manage")) {
    return (
      <DetailLayout record="program" className="program-form program-setup">
        <div className="list-state" role="status">
          <p className="list-state__title">Your role cannot change programs.</p>
        </div>
      </DetailLayout>
    );
  }
  return (
    <DetailLayout record="program" className="program-form program-setup">
      <DetailHero tile={<HeroTile icon={KIND_ICON[program.kind]} />} title={program.name} />
      <SetupSteps program={program} current={current} />
      {current === "sessions" ? <SessionsStep program={program} /> : null}
      {current === "ticket" ? <TicketStep program={program} /> : null}
      {current === "publish" ? <PublishStep program={program} /> : null}
    </DetailLayout>
  );
}

function SetupSteps({ program, current }: { program: Program; current: SetupStep }) {
  const organization = useOrganization();
  const state = setupState(program);
  return (
    <nav aria-label="Setup steps">
      <ol className="program-steps__list">
        {SETUP_STEPS.map((step, index) => {
          const done = stepDone(state, step);
          return (
            <li key={step}>
              <Link
                to="/$org/programs/$programId/setup"
                params={{ org: organization.slug, programId: program.id }}
                search={{ step }}
                className="program-steps__link"
                aria-current={current === step ? "step" : undefined}
                data-done={done || undefined}
              >
                <span className="program-steps__mark" aria-hidden="true">
                  {done ? <Icon name="check" size={12} {...icon} /> : index + 1}
                </span>
                <span>{STEP_LABEL[step]}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function SessionsStep({ program }: { program: Program }) {
  const goTo = useStepNavigation(program);
  const plan = useAddSessions(program, () => void goTo("ticket"));
  const { action } = plan;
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
        <div className="program-setup__actions">
          <Button type="submit" size="compact" disabled={action.pending} aria-busy={action.pending || undefined}>
            {action.pending ? "Adding…" : "Add sessions"}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function TicketStep({ program }: { program: Program }) {
  const goTo = useStepNavigation(program);
  const ticket = useNewTicket(program, () => void goTo("publish"));
  const { action } = ticket;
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
        <div className="program-form__fields">
          <TicketFields ticket={ticket} />
        </div>
        {action.error && action.error.code !== "validation_failed" ? <FormNotice title="The ticket price was not added" error={action.error} /> : null}
        <div className="program-setup__actions">
          <Button type="submit" size="compact" disabled={action.pending} aria-busy={action.pending || undefined}>
            {action.pending ? "Adding…" : "Add ticket"}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function PublishStep({ program }: { program: Program }) {
  const organization = useOrganization();
  const navigate = useNavigate();
  const publish = usePublishProgram();
  const [pending, setPending] = useState(false);

  async function publishNow() {
    if (pending) return;
    setPending(true);
    const ok = await publish(program.id, true);
    setPending(false);
    if (ok) void navigate(openProgram(program, organization.slug));
  }

  return (
    <Section id="setup-publish" title="Publish">
      <div className="program-setup__actions">
        {program.published ? null : (
          <Button type="button" size="compact" disabled={pending} aria-busy={pending || undefined} onClick={() => void publishNow()}>
            {pending ? "Publishing…" : "Publish"}
          </Button>
        )}
        <Link to="/$org/programs/$programId" params={{ org: organization.slug, programId: program.id }} className="program-form__link">
          Open program
        </Link>
      </div>
    </Section>
  );
}
