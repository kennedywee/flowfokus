import { forwardRef } from "react";
import { Link } from "@tanstack/react-router";
import { Icon } from "@/components/ui/icon";
import { initials } from "./ui";
import type { StaffOrganizationChoice } from "../lib/staff.functions";
import { buttonVariants } from "@/components/ui/button";

const icon = { "aria-hidden": true, focusable: false } as const;

export function signInHref(returnTo?: string): string {
  return returnTo && returnTo !== "/" ? `/sign-in?returnTo=${encodeURIComponent(returnTo)}` : "/sign-in";
}

export function SignInLink({ returnTo, label = "Sign in" }: { returnTo?: string; label?: string }) {
  return (
    <a href={signInHref(returnTo)} className={`${buttonVariants()} entry__action`}>
      {label}
    </a>
  );
}

export const SignOutForm = forwardRef<
  HTMLFormElement,
  { id?: string; showButton?: boolean;  variant?: "button" | "link" }
>(function SignOutForm({ id, showButton = true, variant = "button" }, ref) {
  return (
    <form ref={ref} id={id} method="post" action="/sign-out" hidden={!showButton} className={variant === "link" ? "entry__signout" : undefined}>
      {showButton ? (
        variant === "link" ? (
          <button type="submit" className="entry__link">
            Sign out
          </button>
        ) : (
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            <Icon name="checkIns" {...icon} />
            Sign out
          </button>
        )
      ) : null}
    </form>
  );
});

const ROLE_LABEL: Record<string, string> = {
  owner: "Owner",
  manager: "Manager",
  receptionist: "Receptionist",
};

export function roleLabel(role: string): string {
  return ROLE_LABEL[role] ?? role.charAt(0).toUpperCase() + role.slice(1);
}

export function OrganizationChoices({ organizations }: { organizations: StaffOrganizationChoice[] }) {
  return (
    <nav aria-label="Your organizations">
      <ul className="entry__list">
        {organizations.map((organization) => (
          <li key={organization.slug}>
            <Link to="/$org" params={{ org: organization.slug }} className="entry__choice">
              <span className="entry__tile" aria-hidden="true">
                {initials(organization.name).slice(0, 1)}
              </span>
              <span className="entry__choice-text">
                <span className="entry__choice-name">{organization.name}</span>
                <span className="entry__choice-detail">{roleLabel(organization.role)}</span>
              </span>
              <Icon name="chevronRight" {...icon} />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
