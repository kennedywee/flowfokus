import { createServerFn } from "@tanstack/react-start";
import type { Schemas } from "@flowfokus/api";
import { toPublicAccess, type PublicAccess } from "../server/access";
import { callStaff, currentOrganizationId, currentStaffAccess, signedInUser, staffMemberships } from "../server/api";
import type { Result } from "./result";
import { toOrganizationChoices, type StaffOrganizationChoice } from "./start";
import {
  addTicketInput,
  bookingOptionsInput,
  cancelBookingInput,
  cancelOccurrenceInput,
  createBookingInput,
  createProgramInput,
  scheduleProgramInput,
  scheduleRangeInput,
  updateProgramInput,
  type AddTicketInput,
  type BookingOptionsInput,
  type CancelBookingInput,
  type CancelOccurrenceInput,
  type CreateBookingInput,
  type CreateProgramInput,
  type ScheduleProgramInput,
  type ScheduleRangeInput,
  type UpdateProgramInput,
  invitationIdInput,
  inviteInput,
  memberRoleInput,
  type InvitationIdInput,
  type InviteInput,
  type MemberRoleInput,
  entryIdInput,
  entryInput,
  objectInput,
  type EntryIdInput,
  type EntryInput,
  type ObjectInput,
  recordFieldsIdInput,
  recordFieldsInput,
  screenFieldsInput,
  type RecordFieldsIdInput,
  type RecordFieldsInput,
  type ScreenFieldsInput,
  formInput,
  formRecordInput,
  type FormInput,
  type FormRecordInput,
  locationInput,
  updateOrganizationInput,
  featureStateInput,
  labsFeatureInput,
  type FeatureStateInput,
  type LabsFeatureInput,
  type LocationInput,
  type UpdateOrganizationInput,
  reasonInput,
  refundInput,
  type ReasonInput,
  type RefundInput,
  renewInput,
  type RenewInput,
  createProductInput,
  updatePriceInput,
  updateProductInput,
  type CreateProductInput,
  type UpdatePriceInput,
  type UpdateProductInput,
  createMemberInput,
  createSaleInput,
  fulfillInput,
  idInput,
  memberSearchInput,
  optionalMemberInput,
  recordPaymentInput,
  slugInput,
  updateMemberInput,
  type CreateMemberInput,
  type UpdateMemberInput,
  type CreateSaleInput,
  type FulfillInput,
  type IdInput,
  type MemberSearchInput,
  type OptionalMemberInput,
  type RecordPaymentInput,
  type SlugInput,
  hostHoursInput,
  openTimeOptionsInput,
  openTimesInput,
  timeOffIdInput,
  timeOffInput,
  type HostHoursInput,
  type OpenTimeOptionsInput,
  type OpenTimesInput,
  type TimeOffIdInput,
  type TimeOffInput,
} from "./validate";

export interface PortalSession {
  access: PublicAccess;
  user: { name: string; email: string } | null;
}

export const getAccess = createServerFn({ method: "GET" }).handler(async (): Promise<PortalSession> => {
  const access = toPublicAccess(currentStaffAccess());
  return { access, user: access.kind === "workos" ? signedInUser() : null };
});

export type { StaffOrganizationChoice };

export const listMyOrganizations = createServerFn({ method: "GET" }).handler(
  async (): Promise<Result<StaffOrganizationChoice[]>> => {
    const result = await staffMemberships();
    if (!result.ok) return result;
    // WHY: Read session org after staffMemberships() because an internal refresh can update it.
    return { ok: true, data: toOrganizationChoices(result.data, currentOrganizationId()) };
  },
);

export const getStaffOrganization = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["StaffOrganization"]>> =>
      callStaff(data.slug, (api) => api.GET("/staff/organization")),
  );

export const updateOrganization = createServerFn({ method: "POST" })
  .validator((input: UpdateOrganizationInput) => updateOrganizationInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["StaffOrganization"]>> => {
    const { slug, ...body } = data;
    return callStaff(slug, (api) => api.PATCH("/staff/organization", { body }));
  });

export const setLabsFeature = createServerFn({ method: "POST" })
  .validator((input: LabsFeatureInput) => labsFeatureInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["LabsFeature"]>> =>
    callStaff(data.slug, (api) =>
      api.PATCH("/staff/labs/{key}", { params: { path: { key: data.key } }, body: { enabled: data.enabled } }),
    ),
  );

type DeveloperFeatures = Schemas["DeveloperFeaturesResponse"]["data"];

export const getDeveloperFeatures = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(async ({ data }): Promise<Result<DeveloperFeatures>> => callStaff(data.slug, (api) => api.GET("/staff/features")));

export const setFeatureState = createServerFn({ method: "POST" })
  .validator((input: FeatureStateInput) => featureStateInput(input))
  .handler(async ({ data }): Promise<Result<DeveloperFeatures>> =>
    callStaff(data.slug, (api) =>
      api.PATCH("/staff/features/{key}", { params: { path: { key: data.key } }, body: { state: data.state } }),
    ),
  );

export const saveLocation = createServerFn({ method: "POST" })
  .validator((input: LocationInput) => locationInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["Location"]>> => {
    const { slug, id, ...body } = data;
    return id
      ? callStaff(slug, (api) => api.PATCH("/staff/locations/{id}", { params: { path: { id } }, body }))
      : callStaff(slug, (api) => api.POST("/staff/locations", { body }));
  });

export const listForms = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["Form"][]>> => callStaff(data.slug, (api) => api.GET("/staff/forms")));

export const saveForm = createServerFn({ method: "POST" })
  .validator((input: FormInput) => formInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["Form"]>> => {
    const { slug, id, ...body } = data;
    return id
      ? callStaff(slug, (api) => api.PATCH("/staff/forms/{id}", { params: { path: { id } }, body }))
      : callStaff(slug, (api) => api.POST("/staff/forms", { body }));
  });

export const archiveForm = createServerFn({ method: "POST" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Form"]>> =>
      callStaff(data.slug, (api) => api.POST("/staff/forms/{id}/archive", { params: { path: { id: data.id } } })),
  );

export const listFormRecords = createServerFn({ method: "GET" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["FormRecord"][]>> =>
      callStaff(data.slug, (api) => api.GET("/staff/members/{id}/form_records", { params: { path: { id: data.id } } })),
  );

export const saveFormRecord = createServerFn({ method: "POST" })
  .validator((input: FormRecordInput) => formRecordInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["FormRecord"]>> => {
    const { slug, id, ...body } = data;
    return callStaff(slug, (api) =>
      api.POST("/staff/members/{id}/form_records", { params: { path: { id } }, body }),
    );
  });

export const listObjects = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["ObjectDefinition"][]>> => callStaff(data.slug, (api) => api.GET("/staff/objects")),
  );

export const saveObject = createServerFn({ method: "POST" })
  .validator((input: ObjectInput) => objectInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["ObjectDefinition"]>> => {
    const { slug, id, ...body } = data;
    return id
      ? callStaff(slug, (api) => api.PATCH("/staff/objects/{id}", { params: { path: { id } }, body }))
      : callStaff(slug, (api) => api.POST("/staff/objects", { body }));
  });

export const archiveObject = createServerFn({ method: "POST" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["ObjectDefinition"]>> =>
      callStaff(data.slug, (api) => api.POST("/staff/objects/{id}/archive", { params: { path: { id: data.id } } })),
  );

export const listScreenFields = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["ScreenFields"][]>> => callStaff(data.slug, (api) => api.GET("/staff/screen-fields")),
  );

export const saveScreenFields = createServerFn({ method: "POST" })
  .validator((input: ScreenFieldsInput) => screenFieldsInput(input))
  .handler(
    async ({ data: { slug, screen, fields, sectionOrder, updatedAt } }): Promise<Result<Schemas["ScreenFields"]>> =>
      callStaff(slug, (api) =>
        api.PUT("/staff/screen-fields/{screen}", { params: { path: { screen } }, body: { fields, ...(sectionOrder ? { section_order: sectionOrder } : {}), updated_at: updatedAt } }),
      ),
  );

export const getRecordFields = createServerFn({ method: "GET" })
  .validator((input: RecordFieldsIdInput) => recordFieldsIdInput(input))
  .handler(
    async ({ data: { slug, screen, id } }): Promise<Result<Schemas["RecordFields"]>> =>
      callStaff(slug, (api) =>
        api.GET("/staff/screen-fields/{screen}/{id}", { params: { path: { screen, id } } }),
      ),
  );

export const saveRecordFields = createServerFn({ method: "POST" })
  .validator((input: RecordFieldsInput) => recordFieldsInput(input))
  .handler(
    async ({ data: { slug, screen, id, values, updatedAt } }): Promise<Result<Schemas["RecordFields"]>> =>
      callStaff(slug, (api) =>
        api.PUT("/staff/screen-fields/{screen}/{id}", {
          params: { path: { screen, id } },
          body: { values, updated_at: updatedAt },
        }),
      ),
  );

export const listEntries = createServerFn({ method: "GET" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["ObjectEntry"][]>> =>
      callStaff(data.slug, (api) => api.GET("/staff/objects/{id}/entries", { params: { path: { id: data.id } } })),
  );

export const saveEntry = createServerFn({ method: "POST" })
  .validator((input: EntryInput) => entryInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["ObjectEntry"]>> => {
    const { slug, id, entryId, updatedAt, values } = data;
    return entryId
      ? callStaff(slug, (api) =>
          api.PATCH("/staff/objects/{id}/entries/{entryId}", { params: { path: { id, entryId } }, body: { values, updated_at: updatedAt } }),
        )
      : callStaff(slug, (api) => api.POST("/staff/objects/{id}/entries", { params: { path: { id } }, body: { values } }));
  });

export const archiveEntry = createServerFn({ method: "POST" })
  .validator((input: EntryIdInput) => entryIdInput(input))
  .handler(
    async ({ data: { slug, id, entryId } }): Promise<Result<Schemas["ObjectEntry"]>> =>
      callStaff(slug, (api) => api.POST("/staff/objects/{id}/entries/{entryId}/archive", { params: { path: { id, entryId } } })),
  );

export const listMembers = createServerFn({ method: "GET" })
  .validator((input: MemberSearchInput) => memberSearchInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Member"][]>> =>
      callStaff(data.slug, (api) =>
        api.GET("/staff/members", { params: { query: data.q ? { q: data.q } : {} } }),
      ),
  );

export const createMember = createServerFn({ method: "POST" })
  .validator((input: CreateMemberInput) => createMemberInput(input))
  .handler(
    async ({ data: { slug, ...body } }): Promise<Result<Schemas["Member"]>> =>
      callStaff(slug, (api) => api.POST("/staff/members", { body })),
  );

export const updateMember = createServerFn({ method: "POST" })
  .validator((input: UpdateMemberInput) => updateMemberInput(input))
  .handler(
    async ({ data: { slug, id, ...body } }): Promise<Result<Schemas["MemberDetail"]>> =>
      callStaff(slug, (api) => api.PATCH("/staff/members/{id}", { params: { path: { id } }, body })),
  );

export interface MemberRecord {
  member: Schemas["MemberDetail"];
  sales: Schemas["Sale"][];
}

export const getMemberRecord = createServerFn({ method: "GET" })
  .validator((input: IdInput) => idInput(input))
  .handler(async ({ data }): Promise<Result<MemberRecord>> => {
    const path = { params: { path: { id: data.id } } };
    const byMember = { params: { query: { member_id: data.id } } };
    const [member, sales] = await Promise.all([
      callStaff(data.slug, (api) => api.GET("/staff/members/{id}", path)),
      callStaff(data.slug, (api) => api.GET("/staff/sales", byMember)),
    ]);
    if (!member.ok) return member;
    if (!sales.ok) return sales;
    return { ok: true, data: { member: member.data, sales: sales.data } };
  });

export const listOfferedPrices = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["OfferedPrice"][]>> =>
      callStaff(data.slug, (api) => api.GET("/staff/prices")),
  );

export const listProducts = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["StaffProduct"][]>> =>
      callStaff(data.slug, (api) => api.GET("/staff/products")),
  );

export const createProduct = createServerFn({ method: "POST" })
  .validator((input: CreateProductInput) => createProductInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["StaffProduct"]>> => {
    const { slug, ...body } = data;
    return callStaff(slug, (api) => api.POST("/staff/products", { body }));
  });

export const updateProduct = createServerFn({ method: "POST" })
  .validator((input: UpdateProductInput) => updateProductInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["StaffProduct"]>> => {
    const { slug, id, ...body } = data;
    return callStaff(slug, (api) => api.PATCH("/staff/products/{id}", { params: { path: { id } }, body }));
  });

export const updatePrice = createServerFn({ method: "POST" })
  .validator((input: UpdatePriceInput) => updatePriceInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["StaffProduct"]>> => {
    const { slug, id, ...body } = data;
    return callStaff(slug, (api) => api.PATCH("/staff/prices/{id}", { params: { path: { id } }, body }));
  });

export const archivePrice = createServerFn({ method: "POST" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["StaffProduct"]>> =>
      callStaff(data.slug, (api) => api.POST("/staff/prices/{id}/archive", { params: { path: { id: data.id } } })),
  );

export const archiveVariant = createServerFn({ method: "POST" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["StaffProduct"]>> =>
      callStaff(data.slug, (api) => api.POST("/staff/variants/{id}/archive", { params: { path: { id: data.id } } })),
  );

export const listSales = createServerFn({ method: "GET" })
  .validator((input: OptionalMemberInput) => optionalMemberInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Sale"][]>> =>
      callStaff(data.slug, (api) =>
        api.GET("/staff/sales", {
          params: { query: data.memberId ? { member_id: data.memberId } : {} },
        }),
      ),
  );

export const getSale = createServerFn({ method: "GET" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Sale"]>> =>
      callStaff(data.slug, (api) => api.GET("/staff/sales/{id}", { params: { path: { id: data.id } } })),
  );

export const createSale = createServerFn({ method: "POST" })
  .validator((input: CreateSaleInput) => createSaleInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Sale"]>> =>
      callStaff(data.slug, (api) =>
        api.POST("/staff/sales", {
          params: { header: { "Idempotency-Key": data.idempotencyKey } },
          body: {
            member_id: data.member_id,
            ...(data.lines ? { lines: data.lines } : { price_id: data.price_id }),
            location_id: data.location_id,
            quantity: data.quantity ?? 1,
            ...(data.occurrence_id ? { occurrence_id: data.occurrence_id } : {}),
            ...(data.open_time ? { open_time: data.open_time } : {}),
            ...(data.attendees ? { attendees: data.attendees } : {}),
          },
        }),
      ),
  );

export const renewMembership = createServerFn({ method: "POST" })
  .validator((input: RenewInput) => renewInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Sale"]>> =>
      callStaff(data.slug, (api) =>
        api.POST("/staff/members/{id}/renewals", {
          params: { path: { id: data.memberId }, header: { "Idempotency-Key": data.idempotencyKey } },
          body: { location_id: data.location_id },
        }),
      ),
  );

export const recordPayment = createServerFn({ method: "POST" })
  .validator((input: RecordPaymentInput) => recordPaymentInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Sale"]>> =>
      callStaff(data.slug, (api) =>
        api.POST("/staff/sales/{id}/payments", {
          params: { path: { id: data.saleId }, header: { "Idempotency-Key": data.idempotencyKey } },
          body: { amount_minor: data.amount_minor, method: data.method, reference: data.reference ?? null },
        }),
      ),
  );

export const fulfillSale = createServerFn({ method: "POST" })
  .validator((input: FulfillInput) => fulfillInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Sale"]>> =>
      callStaff(data.slug, (api) =>
        api.POST("/staff/sales/{id}/fulfill", {
          params: { path: { id: data.saleId } },
          body: {
            ...(data.early_reason ? { early_reason: data.early_reason } : {}),
            ...(data.line_item_ids ? { line_item_ids: data.line_item_ids } : {}),
          },
        }),
      ),
  );

export const recordRefund = createServerFn({ method: "POST" })
  .validator((input: RefundInput) => refundInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Sale"]>> =>
      callStaff(data.slug, (api) =>
        api.POST("/staff/sales/{id}/refunds", {
          params: { path: { id: data.saleId }, header: { "Idempotency-Key": data.idempotencyKey } },
          body: { payment_id: data.payment_id, amount_minor: data.amount_minor, reason: data.reason },
        }),
      ),
  );

export const voidSale = createServerFn({ method: "POST" })
  .validator((input: ReasonInput) => reasonInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Sale"]>> =>
      callStaff(data.slug, (api) =>
        api.POST("/staff/sales/{id}/void", { params: { path: { id: data.saleId } }, body: { reason: data.reason } }),
      ),
  );

export const revokeSale = createServerFn({ method: "POST" })
  .validator((input: ReasonInput) => reasonInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Sale"]>> =>
      callStaff(data.slug, (api) =>
        api.POST("/staff/sales/{id}/revoke", { params: { path: { id: data.saleId } }, body: { reason: data.reason } }),
      ),
  );

export const getTeam = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["Team"]>> => callStaff(data.slug, (api) => api.GET("/staff/team")));

export const inviteStaff = createServerFn({ method: "POST" })
  .validator((input: InviteInput) => inviteInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Team"]>> =>
      callStaff(data.slug, (api) => api.POST("/staff/team/invitations", { body: { email: data.email, role: data.role } })),
  );

export const revokeInvitation = createServerFn({ method: "POST" })
  .validator((input: InvitationIdInput) => invitationIdInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Team"]>> =>
      callStaff(data.slug, (api) =>
        api.POST("/staff/team/invitations/{invitation_id}/revoke", { params: { path: { invitation_id: data.invitationId } } }),
      ),
  );

export const changeStaffRole = createServerFn({ method: "POST" })
  .validator((input: MemberRoleInput) => memberRoleInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Team"]>> =>
      callStaff(data.slug, (api) =>
        api.PATCH("/staff/team/members/{id}", { params: { path: { id: data.id } }, body: { role: data.role } }),
      ),
  );

export const removeStaff = createServerFn({ method: "POST" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Team"]>> =>
      callStaff(data.slug, (api) => api.DELETE("/staff/team/members/{id}", { params: { path: { id: data.id } } })),
  );

export const unlinkMember = createServerFn({ method: "POST" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["MemberDetail"]>> =>
      callStaff(data.slug, (api) => api.DELETE("/staff/members/{id}/link", { params: { path: { id: data.id } } })),
  );

export const allowSignIn = createServerFn({ method: "POST" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["MemberDetail"]>> =>
      callStaff(data.slug, (api) => api.POST("/staff/members/{id}/allow_sign_in", { params: { path: { id: data.id } } })),
  );

export const listPrograms = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["ProgramListItem"][]>> => callStaff(data.slug, (api) => api.GET("/staff/programs")),
  );

export const listHosts = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["ProgramHost"][]>> => callStaff(data.slug, (api) => api.GET("/staff/hosts")));

export const getProgram = createServerFn({ method: "GET" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["ProgramDetail"]>> =>
      callStaff(data.slug, (api) => api.GET("/staff/programs/{id}", { params: { path: { id: data.id } } })),
  );

export const createProgram = createServerFn({ method: "POST" })
  .validator((input: CreateProgramInput) => createProgramInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["ProgramDetail"]>> => {
    const { slug, idempotencyKey, ...body } = data;
    return callStaff(slug, (api) => api.POST("/staff/programs", { params: { header: { "Idempotency-Key": idempotencyKey } }, body }));
  });

export const updateProgram = createServerFn({ method: "POST" })
  .validator((input: UpdateProgramInput) => updateProgramInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["ProgramDetail"]>> => {
    const { slug, id, ...body } = data;
    return callStaff(slug, (api) => api.PATCH("/staff/programs/{id}", { params: { path: { id } }, body }));
  });

export const scheduleProgram = createServerFn({ method: "POST" })
  .validator((input: ScheduleProgramInput) => scheduleProgramInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["ProgramDetail"]>> => {
    const { slug, id, ...body } = data;
    return callStaff(slug, (api) => api.POST("/staff/programs/{id}/occurrences", { params: { path: { id } }, body }));
  });

export const addTicket = createServerFn({ method: "POST" })
  .validator((input: AddTicketInput) => addTicketInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["ProgramDetail"]>> => {
    const { slug, id, idempotencyKey, ...body } = data;
    return callStaff(slug, (api) =>
      api.POST("/staff/programs/{id}/tickets", { params: { path: { id }, header: { "Idempotency-Key": idempotencyKey } }, body }),
    );
  });

export const listSchedule = createServerFn({ method: "GET" })
  .validator((input: ScheduleRangeInput) => scheduleRangeInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["ScheduleEntry"][]>> =>
      callStaff(data.slug, (api) =>
        api.GET("/staff/occurrences", {
          params: { query: { ...(data.from ? { from: data.from } : {}), ...(data.days ? { days: data.days } : {}) } },
        }),
      ),
  );

export const getRoster = createServerFn({ method: "GET" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Roster"]>> =>
      callStaff(data.slug, (api) => api.GET("/staff/occurrences/{id}", { params: { path: { id: data.id } } })),
  );

export const cancelOccurrence = createServerFn({ method: "POST" })
  .validator((input: CancelOccurrenceInput) => cancelOccurrenceInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Roster"]>> =>
      callStaff(data.slug, (api) =>
        api.POST("/staff/occurrences/{id}/cancel", { params: { path: { id: data.id } }, body: { reason: data.reason } }),
      ),
  );

export const getBookingOptions = createServerFn({ method: "GET" })
  .validator((input: BookingOptionsInput) => bookingOptionsInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["StaffBookingOptions"]>> =>
      callStaff(data.slug, (api) =>
        api.GET("/staff/occurrences/{id}/options", { params: { path: { id: data.id }, query: { member_id: data.memberId } } }),
      ),
  );

export const listFreeTimes = createServerFn({ method: "GET" })
  .validator((input: ScheduleRangeInput) => scheduleRangeInput(input))
  .handler(
    async ({ data: { slug, ...query } }): Promise<Result<Schemas["FreeTime"][]>> =>
      callStaff(slug, (api) => api.GET("/staff/free_times", { params: { query } })),
  );

export const listOpenTimes = createServerFn({ method: "GET" })
  .validator((input: OpenTimesInput) => openTimesInput(input))
  .handler(
    async ({ data: { slug, programId, ...query } }): Promise<Result<Schemas["OpenTime"][]>> =>
      callStaff(slug, (api) => api.GET("/staff/open_times", { params: { query: { ...query, program_id: programId } } })),
  );

export const getOpenTimeOptions = createServerFn({ method: "GET" })
  .validator((input: OpenTimeOptionsInput) => openTimeOptionsInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["OpenTimeOptions"]>> =>
      callStaff(data.slug, (api) =>
        api.GET("/staff/open_times/options", { params: { query: { ...data.open_time, member_id: data.memberId } } }),
      ),
  );

export const listAvailability = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["HostAvailability"][]>> => callStaff(data.slug, (api) => api.GET("/staff/availability")),
  );

export const saveHostHours = createServerFn({ method: "POST" })
  .validator((input: HostHoursInput) => hostHoursInput(input))
  .handler(
    async ({ data: { slug, id, hours } }): Promise<Result<Schemas["HostAvailability"]>> =>
      callStaff(slug, (api) => api.PUT("/staff/hosts/{id}/hours", { params: { path: { id } }, body: { hours } })),
  );

export const addTimeOff = createServerFn({ method: "POST" })
  .validator((input: TimeOffInput) => timeOffInput(input))
  .handler(
    async ({ data: { slug, id, ...body } }): Promise<Result<Schemas["HostAvailability"]>> =>
      callStaff(slug, (api) => api.POST("/staff/hosts/{id}/time_off", { params: { path: { id } }, body })),
  );

export const removeTimeOff = createServerFn({ method: "POST" })
  .validator((input: TimeOffIdInput) => timeOffIdInput(input))
  .handler(
    async ({ data: { slug, id, timeOffId } }): Promise<Result<Schemas["HostAvailability"]>> =>
      callStaff(slug, (api) =>
        api.DELETE("/staff/hosts/{id}/time_off/{time_off_id}", { params: { path: { id, time_off_id: timeOffId } } }),
      ),
  );

export const createBooking = createServerFn({ method: "POST" })
  .validator((input: CreateBookingInput) => createBookingInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["Roster"]>> => {
    const { slug, ...body } = data;
    return callStaff(slug, (api) => api.POST("/staff/bookings", { body }));
  });

export const cancelBooking = createServerFn({ method: "POST" })
  .validator((input: CancelBookingInput) => cancelBookingInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["Roster"]>> => {
    const { slug, id, reason, return_use } = data;
    return callStaff(slug, (api) =>
      api.POST("/staff/bookings/{id}/cancel", { params: { path: { id } }, body: { reason, return_use: return_use ?? true } }),
    );
  });

export const attendBooking = createServerFn({ method: "POST" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["Roster"]>> =>
      callStaff(data.slug, (api) => api.POST("/staff/bookings/{id}/attend", { params: { path: { id: data.id } } })),
  );
