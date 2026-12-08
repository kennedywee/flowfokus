import { useState } from "react";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Icon, type IconName } from "@/components/ui/icon";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { PageActions } from "../../components/PageActions";
import { useToast } from "../../components/Toast";
import { Kbd } from "../../components/ui";
import { PRODUCT_KIND_LABEL, failureMessage, formatBenefitUsage, formatDuration, formatMoney, formatProgramScope } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import { useCan, useLocationName, useOrganization } from "../../lib/organization";
import { useShortcut } from "../../lib/shortcuts";
import { archiveVariant, updatePrice, updateProduct } from "../../lib/staff.functions";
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
import { AllowanceBar, TagChip, Tile, type DotTone } from "@/components/parts/marks";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, Section } from "../members/Section";
import { priceState, type PriceState } from "../programs/facts";
import {
  PRICE_STATUS_LABEL,
  SALE_STATE_LABEL,
  currentPrice,
  liveVariants,
  mainPrice,
  saleState,
  type Product,
  type SaleState,
} from "./facts";
import { PRODUCT_ICON } from "./kinds";

const icon = { "aria-hidden": true, focusable: false } as const;

const sendProduct = (input: Parameters<typeof updateProduct>[0]["data"]) => updateProduct({ data: input });
const sendPrice = (input: Parameters<typeof updatePrice>[0]["data"]) => updatePrice({ data: input });
const sendArchiveVariant = (input: Parameters<typeof archiveVariant>[0]["data"]) => archiveVariant({ data: input });

export function ProductDetails({ product, programs }: { product: Product; programs: Schemas["ProgramListItem"][] }) {
  const organization = useOrganization();
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const can = useCan();
  const changeProduct = useAction(sendProduct);
  const manage = can("products:update");
  const price = mainPrice(product);
  const canSell = can("purchases:create") && price !== null && priceState(price) === "on_sale";

  const sell = () => {
    if (price) void navigate({ to: "/$org/sales/new", params: { org: organization.slug }, search: { price: price.id } });
  };
  const edit = () => void navigate({ to: "/$org/products/$productId/edit", params: { org: organization.slug, productId: product.id } });
  useShortcut("s", sell, { enabled: canSell });
  useShortcut("e", edit, { enabled: manage });

  async function togglePublished() {
    const result = await changeProduct.run({ slug: organization.slug, id: product.id, published: !product.published });
    if (result.ok) {
      toast.show({ tone: "success", title: product.published ? "Product is staff only" : "Product published" });
      void router.invalidate();
    } else {
      toast.show({ tone: "error", title: "The product did not change", body: failureMessage(result.error) });
    }
  }

  return (
    <>
      <DetailLayout record="product" className="product-details" panel={<ProductPanel product={product} />}>
        <ProductHero product={product} />
        <PageActions>
          {canSell ? (
            <Button type="button" size="compact" className="product-head__sell" aria-keyshortcuts="S" onClick={sell}>
              Sell
              <Kbd>S</Kbd>
            </Button>
          ) : null}
          {manage ? (
            <Link
              to="/$org/products/$productId/edit"
              params={{ org: organization.slug, productId: product.id }}
              className={buttonVariants({ variant: "secondary", size: "compact" })}
              aria-keyshortcuts="E"
            >
              Edit
              <Kbd>E</Kbd>
            </Link>
          ) : null}
          {manage ? (
            <DropdownMenu>
              <DropdownMenuTrigger className={buttonVariants({ variant: "ghost", size: "icon-compact" })} aria-label="More actions" disabled={changeProduct.pending}>
                <Icon name="more" {...icon} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="sale-menu">
                <DropdownMenuItem onClick={() => void togglePublished()}>
                  {product.published ? <Icon name="visibility" {...icon} /> : <Icon name="gymSite" {...icon} />}
                  {product.published ? "Make staff only" : "Publish on the gym site"}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={edit}>
                  <Icon name="edit" {...icon} />
                  Edit product
                  <DropdownMenuShortcut>E</DropdownMenuShortcut>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </PageActions>
        <VariantsSection product={product} programs={programs} manage={manage} />
      </DetailLayout>
    </>
  );
}

const STATE_TONE: Record<SaleState, DotTone> = { on_sale: "good", staff_only: "info", not_sold: "neutral" };

function ProductHero({ product }: { product: Product }) {
  const state = saleState(product);
  return (
    <DetailHero tile={<HeroTile icon={PRODUCT_ICON[product.kind]} />} title={product.name} line={product.description ?? undefined}>
      <TagChip tone={STATE_TONE[state]}>{SALE_STATE_LABEL[state]}</TagChip>
    </DetailHero>
  );
}

const VARIANT_COLUMNS: ListColumn[] = [
  { id: "benefits", label: "Benefits", width: "28px", hideLabel: true },
  { id: "name", label: "Name" },
  { id: "length", label: "Length", width: "136px" },
  { id: "status", label: "Status", width: "128px" },
  { id: "price", label: "Price", width: "112px", align: "end" },
  { id: "actions", label: "Actions", width: "32px", hideLabel: true },
];

const PRICE_TONE: Record<PriceState, DotTone> = { on_sale: "good", off_sale: "neutral", archived: "neutral" };

function VariantsSection({ product, programs, manage }: { product: Product; programs: Schemas["ProgramListItem"][]; manage: boolean }) {
  const variants = [...liveVariants(product), ...product.variants.filter((variant) => variant.archived_at)];
  const single = variants.length === 1;
  const [shown, setShown] = useState<string | null>(variants[0]?.id ?? null);
  return (
    <Section id="variants" title="Variants">
      <ListTable label="Variants" density="one-line" className="list-table--bare product-variants" columns={VARIANT_COLUMNS}>
        <ListTableBody>
          {variants.map((variant) => (
            <VariantRow
              key={variant.id}
              product={product}
              variant={variant}
              programs={programs}
              manage={manage}
              open={single || shown === variant.id}
              onToggle={single ? undefined : () => setShown(shown === variant.id ? null : variant.id)}
            />
          ))}
        </ListTableBody>
      </ListTable>
    </Section>
  );
}

function VariantRow({
  product,
  variant,
  programs,
  manage,
  open,
  onToggle,
}: {
  product: Product;
  variant: Schemas["Variant"];
  programs: Schemas["ProgramListItem"][];
  manage: boolean;
  open: boolean;
  onToggle?: () => void;
}) {
  const organization = useOrganization();
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const can = useCan();
  const change = useAction(sendPrice);
  const archive = useAction(sendArchiveVariant);
  const [confirming, setConfirming] = useState(false);
  const price = variant.archived_at ? null : currentPrice(variant);
  const name = variant.name ?? price?.label ?? product.name;
  const panel = `variant-benefits-${variant.id}`;
  const state: PriceState = price ? priceState(price) : "archived";
  const canSell = can("purchases:create") && state === "on_sale";
  const canToggle = manage && price !== null;
  const canArchive = manage && !variant.archived_at && liveVariants(product).length > 1;

  async function toggle() {
    if (!price) return;
    const matching = variant.prices.filter((item) => !item.archived_at && item.available === price.available);
    let result = await change.run({ slug: organization.slug, id: price.id, available: !price.available });
    for (const item of matching.filter((other) => other.id !== price.id)) {
      if (!result.ok) break;
      result = await change.run({ slug: organization.slug, id: item.id, available: !price.available });
    }
    void router.invalidate();
    if (result.ok) toast.show({ tone: "success", title: price.available ? "Taken off sale" : "On sale again", body: name });
    else toast.show({ tone: "error", title: "The variant did not change", body: failureMessage(result.error) });
  }

  async function archiveNow() {
    const result = await archive.run({ slug: organization.slug, id: variant.id });
    setConfirming(false);
    if (result.ok) {
      toast.show({ tone: "success", title: `${name} archived` });
      void router.invalidate();
    } else {
      toast.show({ tone: "error", title: "The variant was not archived", body: failureMessage(result.error) });
    }
  }

  return (
    <>
      <ListTableRow className={state === "archived" ? "product-variants__row--archived" : undefined}>
        <ListTableCell>
          {onToggle ? (
            <button
              type="button"
              className={buttonVariants({ variant: "ghost", size: "icon-compact" })}
              aria-expanded={open}
              aria-controls={open ? panel : undefined}
              aria-label={`Benefits of ${name}`}
              onClick={onToggle}
            >
              <Icon name={open ? "chevronDown" : "chevronRight"} {...icon} />
            </button>
          ) : null}
        </ListTableCell>
        <ListTableCell className="product-variants__name">{name}</ListTableCell>
        <ListTableCell className="cell-muted">{price ? formatDuration(price.duration_days) : "—"}</ListTableCell>
        <ListTableCell>
          <span className="products-status">
            <i className="dot" data-tone={PRICE_TONE[state]} aria-hidden="true" />
            {variant.archived_at ? "Archived" : price ? PRICE_STATUS_LABEL[state] : "No price"}
          </span>
        </ListTableCell>
        <ListTableCell align="end" className="cell-figure">
          {price ? formatMoney(price.amount_minor, price.currency) : "—"}
        </ListTableCell>
        <ListTableCell align="end">
          {canSell || canToggle || canArchive ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={buttonVariants({ variant: "ghost", size: "icon-compact" })}
                aria-label={`Change ${name}`}
                disabled={change.pending || archive.pending}
              >
                <Icon name="more" {...icon} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="sale-menu">
                {canSell && price ? (
                  <DropdownMenuItem
                    onClick={() => void navigate({ to: "/$org/sales/new", params: { org: organization.slug }, search: { price: price.id } })}
                  >
                    <Icon name="sales" {...icon} />
                    Sell {name}
                  </DropdownMenuItem>
                ) : null}
                {canToggle && price ? (
                  <DropdownMenuItem onClick={() => void toggle()}>
                    <Icon name="products" {...icon} />
                    {price.available ? "Take off sale" : "Put on sale"}
                  </DropdownMenuItem>
                ) : null}
                {canArchive ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="menu__item--critical" onClick={() => setConfirming(true)}>
                      <Icon name="close" {...icon} />
                      Archive variant…
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          <ConfirmDialog
            open={confirming}
            tone="critical"
            title={`Archive ${name}?`}
            confirmLabel="Archive variant"
            pendingLabel="Archiving…"
            pending={archive.pending}
            onConfirm={() => void archiveNow()}
            onCancel={() => setConfirming(false)}
          />
        </ListTableCell>
      </ListTableRow>
      {open ? (
        <ListTableRow className="product-variants__open">
          <ListTableCell className="product-variants__panel">
            <div id={panel} className="product-variant" role="group" aria-label={`Benefits of ${name}`}>
              <div className="product-variant__head">
                <h3 className="product-variant__title">Benefits</h3>
              </div>
              <BenefitsTable benefits={variant.benefits} programs={programs} />
            </div>
          </ListTableCell>
        </ListTableRow>
      ) : null}
    </>
  );
}

const BENEFIT_COLUMNS: ListColumn[] = [
  { id: "benefit", label: "Benefit" },
  { id: "amount", label: "Amount", width: "232px" },
  { id: "location", label: "Location", width: "128px" },
];

function BenefitsTable({ benefits, programs }: { benefits: Schemas["Benefit"][]; programs: Schemas["ProgramListItem"][] }) {
  const locationName = useLocationName();
  const programName = (id: string) => programs.find((program) => program.id === id)?.name ?? "A program";
  if (!benefits.length) return <Empty>No benefits</Empty>;
  return (
    <ListTable label="Benefits" density="two-line" className="list-table--bare product-benefits" columns={BENEFIT_COLUMNS}>
      <ListTableBody>
        {benefits.map((benefit) => {
          const iconName: IconName = benefit.kind === "gym_access" ? "checkIns" : "schedule";
          const scope = formatProgramScope(benefit, programName);
          return (
            <ListTableRow key={benefit.id}>
              <ListTableCell>
                <CellStack
                  lead={
                    <Tile square>
                      <Icon name={iconName} size={16} {...icon} />
                    </Tile>
                  }
                  title={benefit.name}
                  sub={scope ?? undefined}
                />
              </ListTableCell>
              <ListTableCell>
                <span className="product-allowance">
                  <AllowanceBar limit={benefit.usage_limit} label={formatBenefitUsage(benefit)} />
                  <span>{formatBenefitUsage(benefit)}</span>
                </span>
              </ListTableCell>
              <ListTableCell className="cell-muted">{locationName(benefit.location_id)}</ListTableCell>
            </ListTableRow>
          );
        })}
      </ListTableBody>
    </ListTable>
  );
}

function ProductPanel({ product }: { product: Product }) {
  return (
    <PanelGroup title="Details">
      <PanelRows>
        <PanelRow label="Kind">
          <Icon name={PRODUCT_ICON[product.kind]} size={14} {...icon} />
          {PRODUCT_KIND_LABEL[product.kind]}
        </PanelRow>
        <PanelRow label="Visibility">
          <Icon name={product.published ? "gymSite" : "visibility"} size={14} {...icon} />
          {product.published ? "Gym site and desk" : "Staff only"}
        </PanelRow>
      </PanelRows>
    </PanelGroup>
  );
}

export function ProductLoading() {
  return (
    <DetailLayout
      record="product"
      className="product-details"
      panel={
        <PanelGroup title="Details">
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
      <div role="status" aria-busy="true" aria-label="Loading the product" className="sale-loading">
        <header className="hero">
          <span className="tile tile--hero skeleton" />
          <div className="hero__text">
            <span className="skeleton sale-loading__title" />
            <span className="skeleton sale-loading__line" />
          </div>
        </header>
        <section className="member-section">
          <div className="member-section__head">
            <h2>Variants</h2>
          </div>
          <ListTable label="Variants (loading)" density="one-line" className="list-table--bare" columns={VARIANT_COLUMNS}>
            <ListTableLoading rows={3} label="Loading variants" />
          </ListTable>
        </section>
      </div>
    </DetailLayout>
  );
}

export function ProductDidNotLoad({ notFound, message }: { notFound: boolean; message: string }) {
  const organization = useOrganization();
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);
  return (
    <div className="page product-details">
      <div className="list-state" role="alert">
        <p className="list-state__title">{notFound ? "This product was not found." : "This product did not load."}</p>
        {notFound ? null : <p className="list-state__text">{message}</p>}
        {notFound ? (
          <Link to="/$org/products" params={{ org: organization.slug }} className={buttonVariants({ variant: "secondary", size: "compact" })}>
            Back to Products
          </Link>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="compact"
            disabled={retrying}
            aria-busy={retrying || undefined}
            onClick={async () => {
              setRetrying(true);
              await router.invalidate();
              setRetrying(false);
            }}
          >
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}
