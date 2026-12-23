import { describe, expect, test } from "bun:test";
import { fieldMessage, gymSiteAddress, locationCount, locationFieldError, saleNumberChanges, saleNumberPreview, zoneChoices, zoneLabel } from "./facts";
import type { Failure } from "../../lib/result";
import { ABILITIES, reach } from "./abilities";
import { SETTINGS_PAGES, matchSettingsPages, onlySettingsChanged, readSettingsSearch, settingsFromOldLink, settingsPagesFor } from "./sections";
import { firstName, invitationLine, listedMembers, inviteFailure, memberStatus, roleChoices, roleName, staffChangeFailure, staffCount } from "./team";

const failure = (code: Failure["code"], message = ""): Failure => ({ status: 422, code, message });

describe("settings pages", () => {
  test("old settings links open their page in the dialog", () => {
    expect(settingsFromOldLink("Organization")).toBe("general");
    expect(settingsFromOldLink("team")).toBe("staff");
    expect(settingsFromOldLink("Locations")).toBe("locations");
    expect(settingsFromOldLink("roles")).toBe("roles");
    expect(settingsFromOldLink("notifications")).toBe("general");
    expect(settingsFromOldLink("integrations")).toBeUndefined();
    expect(settingsFromOldLink("billing")).toBeUndefined();
    expect(settingsFromOldLink(3)).toBeUndefined();
    expect(settingsFromOldLink("constructor")).toBeUndefined();
  });

  test("the address keeps only a real settings page", () => {
    expect(readSettingsSearch({ settings: "staff" })).toEqual({ settings: "staff" });
    expect(readSettingsSearch({ settings: "notifications" })).toEqual({});
    expect(readSettingsSearch({ settings: 1 })).toEqual({});
    expect(readSettingsSearch({})).toEqual({});
  });

  test("search finds pages by name and by other words", () => {
    expect(matchSettingsPages("").map((page) => page.slug)).toEqual(["appearance", "general", "sales", "gym-site", "locations", "forms", "objects", "apps", "labs", "staff", "roles", "features"]);
    expect(matchSettingsPages("theme").map((page) => page.slug)).toEqual(["appearance"]);
    expect(matchSettingsPages(" Staff ").map((page) => page.slug)).toEqual(["staff"]);
    expect(matchSettingsPages("permissions").map((page) => page.slug)).toEqual(["roles"]);
    expect(matchSettingsPages("billing")).toEqual([]);
  });

  test("shows Gym site, Forms, Labs, and Features only when the API says so", () => {
    const owner = ["settings:manage", "staff:manage"];
    const slugs = (reach: Parameters<typeof settingsPagesFor>[0]) => settingsPagesFor(reach).map((page) => page.slug);
    expect(slugs({ features: [], labs: [], permissions: owner })).toEqual(["appearance", "general", "sales", "locations", "staff", "roles"]);
    expect(slugs({ features: ["gym_site"], labs: [], permissions: owner })).toContain("gym-site");
    expect(slugs({ features: ["forms"], labs: [], permissions: owner })).toContain("forms");
    expect(slugs({ features: ["forms"], labs: [], permissions: owner })).not.toContain("objects");
    expect(slugs({ features: ["apps"], labs: [], permissions: owner })).toContain("apps");
    expect(slugs({ features: ["objects"], labs: [], permissions: owner })).toContain("objects");
    expect(slugs({ features: [], labs: [{ key: "gym_site" }], permissions: owner })).toEqual(
      ["appearance", "general", "sales", "locations", "labs", "staff", "roles"],
    );
    expect(slugs({ features: ["gym_site"], labs: [], permissions: [...owner, "features:manage"] })).toEqual(
      ["appearance", "general", "sales", "gym-site", "locations", "staff", "roles", "features"],
    );
    const pages = settingsPagesFor({ features: [], labs: [], permissions: owner });
    expect(matchSettingsPages("flags", pages)).toEqual([]);
    expect(matchSettingsPages("publish", pages)).toEqual([]);
  });

  test("leaves only pages that exist out of sample data", () => {
    const labels = SETTINGS_PAGES.map((page) => page.label);
    for (const missing of ["Profile", "Notifications", "Payments", "Booking rules"]) expect(labels).not.toContain(missing);
  });

  test("a form guard lets Settings open and close over the same page", () => {
    const page = { pathname: "/chainsaw/members/new", search: {} };
    expect(onlySettingsChanged(page, { ...page, search: { settings: "general" } })).toBe(true);
    expect(onlySettingsChanged({ ...page, search: { settings: "staff" } }, page)).toBe(true);
    expect(onlySettingsChanged(page, { pathname: "/chainsaw/members", search: { settings: "general" } })).toBe(false);
    expect(onlySettingsChanged({ pathname: "/chainsaw/sales/new", search: { member: "a" } }, { pathname: "/chainsaw/sales/new", search: { member: "b" } })).toBe(false);
  });
});

describe("staff facts", () => {
  test("counts invitations as staff, as Paper does", () => {
    const members = [{ status: "active", email: "a@x.test" }, { status: "active", email: "b@x.test" }];
    expect(staffCount({ members, invitations: [{ email: "c@x.test" }] } as never)).toBe("3 staff");
  });

  test("lists an invited person once, as the invitation", () => {
    const team = {
      members: [
        { status: "active", email: "a@x.test" },
        { status: "pending", email: "New@x.test" },
        { status: "pending", email: "other@x.test" },
      ],
      invitations: [{ email: "new@x.test" }],
    } as never;
    expect(listedMembers(team).map((member: { email: string }) => member.email)).toEqual(["a@x.test", "other@x.test"]);
    expect(staffCount(team)).toBe("3 staff");
  });

  test("marks only members who are not active", () => {
    expect(memberStatus("active")).toBeNull();
    expect(memberStatus("pending")).toEqual({ label: "Not synced yet", tone: "warning" });
    expect(memberStatus("inactive")).toEqual({ label: "Inactive", tone: "muted" });
  });

  test("says when an invitation expires", () => {
    const now = new Date("2026-11-18T04:00:00Z");
    expect(invitationLine("2026-11-25T04:00:00Z", "Asia/Kuala_Lumpur", now)).toBe("Invite expires 25 Nov");
    expect(invitationLine("2026-11-17T04:00:00Z", "Asia/Kuala_Lumpur", now)).toBe("Invite expired 17 Nov");
    expect(invitationLine(null, "Asia/Kuala_Lumpur", now)).toBe("Invite sent");
  });

  test("names roles and first names", () => {
    const roles = [{ slug: "owner", name: "Owner", permissions: [], grantable: true }];
    expect(roleName(roles, "owner")).toBe("Owner");
    expect(roleName(roles, "receptionist")).toBe("Receptionist");
    expect(firstName("Daniel Wong")).toBe("Daniel");
    expect(firstName("siti@example.com")).toBe("siti@example.com");
  });

  test("offers only grantable roles, and none for a member the viewer cannot change", () => {
    const roles = [
      { slug: "owner", name: "Owner", permissions: ["staff:manage", "settings:manage"], grantable: false },
      { slug: "manager", name: "Manager", permissions: ["staff:manage"], grantable: true },
    ];
    const member = { manageable: true } as never;
    expect(roleChoices(member, roles).map((role) => role.slug)).toEqual(["manager"]);
    expect(roleChoices({ manageable: false } as never, roles)).toEqual([]);
  });

  test("never shows permission codes from a refusal", () => {
    const grant = staffChangeFailure(failure("staff_change_refused", "You cannot grant owner: it includes settings:manage, which you do not hold."), "Daniel Wong");
    expect(grant).toEqual({ text: "Daniel's access changed elsewhere. Reload the page.", reload: true });
    expect(staffChangeFailure(failure("staff_change_refused", "At least one active member must keep staff:manage."), "Daniel Wong").text).toBe(
      "Someone else must keep the right to manage staff.",
    );
    expect(staffChangeFailure(failure("not_found"), "Daniel Wong").reload).toBe(true);
    expect(staffChangeFailure(failure("forbidden"), "Daniel Wong").text).not.toContain(":");
    expect(staffChangeFailure(failure("workos_unavailable", "WorkOS is not available."), "Daniel Wong")).toEqual({
      text: "Staff sign-in is not answering. Try again in a moment.",
      reload: false,
    });
  });

  test("puts a refused email on the field", () => {
    expect(inviteFailure(failure("staff_change_refused", "Enter a valid email address.")).field).toBeDefined();
    expect(inviteFailure(failure("staff_change_refused", "You cannot grant owner: it includes x.")).text).not.toContain(":");
    expect(inviteFailure(failure("api_unreachable"))).toEqual({});
  });
});

describe("roles view", () => {
  const manager = { permissions: ["purchases:create", "purchases:read", "members:read", "staff:manage"] };
  const ability = (label: string) => ABILITIES.find((item) => item.label === label)!;

  test("reads each cell from the role's permissions", () => {
    expect(reach(manager, ability("Invite and change staff"))).toBe("all");
    expect(reach(manager, ability("Change settings and locations"))).toBe("none");
    expect(reach(manager, ability("Create sales and record payments"))).toBe("some");
  });
});

describe("general facts", () => {
  test("names a time zone with its offset, as in Paper", () => {
    const now = new Date("2026-11-18T04:00:00Z");
    expect(zoneLabel("Asia/Kuala_Lumpur", now)).toBe("Kuala Lumpur (GMT+8)");
    expect(zoneLabel("UTC", now)).toBe("UTC (GMT)");
    expect(zoneLabel("Europe/London", now)).toBe("London (GMT)");
  });

  test("keeps the organization's own zone in the list", () => {
    expect(zoneChoices("America/Lima")[0]).toBe("America/Lima");
    expect(zoneChoices("UTC")).not.toContain("America/Lima");
  });

  test("says a taken location name in Paper's words", () => {
    expect(locationFieldError(["has already been taken"], "Name", " Bangsar ")).toBe("Another location is already called Bangsar");
    expect(locationFieldError(["can't be blank"], "Name", "")).toBe("Enter a name");
    expect(locationFieldError(undefined, "Name", "x")).toBeUndefined();
    expect(locationCount(1)).toBe("1 location");
    expect(gymSiteAddress("chainsaw")).toBe("chainsaw.flowfokus.com");
  });
});

describe("sale numbers", () => {
  const saved = { prefix: "#", suffix: "", next: "1058" };

  test("previews the next number with the affixes trimmed", () => {
    expect(saleNumberPreview(" INV- ", "1058", "-KL")).toBe("INV-1058-KL");
  });

  test("sends only what changed, so a sale made meanwhile never lowers the counter", () => {
    expect(saleNumberChanges(saved, saved)).toEqual({ body: {}, dirty: false, invalidNext: false });
    expect(saleNumberChanges(saved, { ...saved, prefix: "INV-" }).body).toEqual({ sale_number_prefix: "INV-" });
    expect(saleNumberChanges(saved, { ...saved, next: "5000" }).body).toEqual({ next_sale_number: 5000 });
  });

  test("names the field in an API message", () => {
    expect(fieldMessage("Next number", ["can only go up."])).toBe("Next number can only go up.");
    expect(fieldMessage("Prefix", undefined)).toBeUndefined();
  });

  test("flags a next number that is not a whole number from 1", () => {
    expect(saleNumberChanges(saved, { ...saved, next: "" }).invalidNext).toBe(true);
    expect(saleNumberChanges(saved, { ...saved, next: "0" }).invalidNext).toBe(true);
    expect(saleNumberChanges(saved, { ...saved, next: "12.5" }).invalidNext).toBe(true);
  });
});
