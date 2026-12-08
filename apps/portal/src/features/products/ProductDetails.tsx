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
import { archivePrice, archiveVariant, updatePrice, updateProduct } from "../../lib/staff.functions";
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
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Empty, Section } from "../members/Section";
import { priceState, type PriceState } from "../programs/facts";
import {
  PRICE_STATUS_LABEL,
  SALE_STATE_LABEL,
  currentPrice,
  hasNamedVariants,
  liveVariants,
  mainPrice,
  productPrices,
  saleState,
  sortedPrices,
  type Product,
  type SaleState,
} from "./facts";
import { PRODUCT_ICON } from "./kinds";

const icon = { "aria-hidden": true, focusable: false } as const;

const sendProduct = (input: Parameters<typeof updateProduct>[0]["data"]) => updateProduct({ data: input });
const sendPrice = (input: Parameters<typeof updatePrice>[0]["data"]) => updatePrice({ data: input });
const sendArchive = (input: Parameters<typeof archivePrice>[0]["data"]) => archivePrice({ data: input });
const sendArchiveVariant = (input: Parameters<typeof archiveVariant>[0]["data"]) => archiveVariant({ data: input });

type Price = Schemas["Price"];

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
        {hasNamedVariants(product) ? <VariantsSection product={product} manage={manage} /> : <PricesSection product={product} manage={manage} />}
        <BenefitsSection product={product} programs={programs} manage={manage} />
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

const PRICE_COLUMNS: ListColumn[] = [
  { id: "name", label: "Name" },
  { id: "length", label: "Length", width: "136px" },
  { id: "status", label: "Status", width: "128px" },
  { id: "price", label: "Price", width: "112px", align: "end" },
  { id: "actions", label: "Actions", width: "32px", hideLabel: true },
];

const PRICE_TONE: Record<PriceState, DotTone> = { on_sale: "good", off_sale: "neutral", archived: "neutral" };

function PricesSection({ product, manage }: { product: Product; manage: boolean }) {
  const prices = sortedPrices(productPrices(product));
  return (
    <Section id="prices" title="Prices">
      {prices.length ? (
        <ListTable label="Prices" density="one-line" className="list-table--bare product-prices" columns={PRICE_COLUMNS}>
          <ListTableBody>
            {prices.map((price) => (
              <PriceRow key={price.id} price={price} manage={manage} />
            ))}
          </ListTableBody>
        </ListTable>
      ) : (
        <Empty>No price yet.</Empty>
      )}
    </Section>
  );
}

function VariantsSection({ product, manage }: { product: Product; manage: boolean }) {
  const variants = [...liveVariants(product), ...product.variants.filter((variant) => variant.archived_at)];
  return (
    <Section id="variants" title="Variants">
      <ListTable label="Variants" density="one-line" className="list-table--bare product-prices" columns={PRICE_COLUMNS}>
        <ListTableBody>
          {variants.map((variant) => (
            <VariantRow key={variant.id} product={product} variant={variant} manage={manage} />
          ))}
        </ListTableBody>
      </ListTable>
    </Section>
  );
}

function VariantRow({ product, variant, manage }: { product: Product; variant: Schemas["Variant"]; manage: boolean }) {
  const organization = useOrganization();
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const can = useCan();
  const change = useAction(sendPrice);
  const archive = useAction(sendArchiveVariant);
  const [confirming, setConfirming] = useState(false);
  const name = variant.name ?? "Variant";
  const price = variant.archived_at ? null : currentPrice(variant);
  const state: PriceState = price ? priceState(price) : "archived";
  const canSell = can("purchases:create") && state === "on_sale";
  const canToggle = manage && price !== null;
  const canArchive = manage && !variant.archived_at && liveVariants(product).length > 1;

  async function toggle() {
    if (!price) return;
    const result = await change.run({ slug: organization.slug, id: price.id, available: !price.available });
    if (result.ok) {
      toast.show({ tone: "success", title: price.available ? "Taken off sale" : "On sale again", body: name });
      void router.invalidate();
    } else {
      toast.show({ tone: "error", title: "The variant did not change", body: failureMessage(result.error) });
    }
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
    <ListTableRow className={state === "archived" ? "product-prices__row--archived" : undefined}>
      <ListTableCell className="product-prices__name">{name}</ListTableCell>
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
  );
}

function PriceRow({ price, manage }: { price: Price; manage: boolean }) {
  const organization = useOrganization();
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const can = useCan();
  const change = useAction(sendPrice);
  const archive = useAction(sendArchive);
  const [confirming, setConfirming] = useState(false);
  const state = priceState(price);
  const canSell = can("purchases:create") && state === "on_sale";
  const canChange = manage && state !== "archived";

  async function toggle() {
    const result = await change.run({ slug: organization.slug, id: price.id, available: !price.available });
    if (result.ok) {
      toast.show({ tone: "success", title: price.available ? "Taken off sale" : "On sale again", body: `${price.label} · ${formatMoney(price.amount_minor, price.currency)}` });
      void router.invalidate();
    } else {
      toast.show({ tone: "error", title: "The price did not change", body: failureMessage(result.error) });
    }
  }

  async function archiveNow() {
    const result = await archive.run({ slug: organization.slug, id: price.id });
    setConfirming(false);
    if (result.ok) {
      toast.show({ tone: "success", title: "Price archived" });
      void router.invalidate();
    } else {
      toast.show({ tone: "error", title: "The price was not archived", body: failureMessage(result.error) });
    }
  }

  return (
    <ListTableRow className={state === "archived" ? "product-prices__row--archived" : undefined}>
      <ListTableCell className="product-prices__name">{price.label}</ListTableCell>
      <ListTableCell className="cell-muted">{formatDuration(price.duration_days)}</ListTableCell>
      <ListTableCell>
        <span className="products-status">
          <i className="dot" data-tone={PRICE_TONE[state]} aria-hidden="true" />
          {PRICE_STATUS_LABEL[state]}
        </span>
      </ListTableCell>
      <ListTableCell align="end" className="cell-figure">
        {formatMoney(price.amount_minor, price.currency)}
      </ListTableCell>
      <ListTableCell align="end">
        {canSell || canChange ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              className={buttonVariants({ variant: "ghost", size: "icon-compact" })}
              aria-label={`Change ${price.label}, ${formatMoney(price.amount_minor, price.currency)}`}
              disabled={change.pending || archive.pending}
            >
              <Icon name="more" {...icon} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="sale-menu">
              {canSell ? (
                <DropdownMenuItem
                  onClick={() => void navigate({ to: "/$org/sales/new", params: { org: organization.slug }, search: { price: price.id } })}
                >
                  <Icon name="sales" {...icon} />
                  Sell at this price
                </DropdownMenuItem>
              ) : null}
              {canChange ? (
                <DropdownMenuItem onClick={() => void toggle()}>
                  <Icon name="products" {...icon} />
                  {price.available ? "Take off sale" : "Put on sale"}
                </DropdownMenuItem>
              ) : null}
              {canChange ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="menu__item--critical" onClick={() => setConfirming(true)}>
                    <Icon name="close" {...icon} />
                    Archive price…
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <ConfirmDialog
          open={confirming}
          tone="critical"
          title={`Archive ${formatMoney(price.amount_minor, price.currency)}?`}
          confirmLabel="Archive price"
          pendingLabel="Archiving…"
          pending={archive.pending}
          onConfirm={() => void archiveNow()}
          onCancel={() => setConfirming(false)}
        />
      </ListTableCell>
    </ListTableRow>
  );
}

const BENEFIT_COLUMNS: ListColumn[] = [
  { id: "benefit", label: "Benefit" },
  { id: "amount", label: "Amount", width: "232px" },
  { id: "location", label: "Location", width: "128px" },
];

function BenefitsSection({ product, programs, manage }: { product: Product; programs: Schemas["ProgramListItem"][]; manage: boolean }) {
  const organization = useOrganization();
  const variants = liveVariants(product);
  const [shown, setShown] = useState(variants[0]?.id);
  const variant = variants.find((item) => item.id === shown) ?? variants[0];
  return (
    <Section
      id="benefits"
      title="Benefits"
      action={
        manage ? (
          <Link
            to="/$org/products/$productId/edit"
            params={{ org: organization.slug, productId: product.id }}
            className={buttonVariants({ variant: "secondary", size: "compact" })}
          >
            Edit benefits
          </Link>
        ) : null
      }
    >
      {variants.length > 1 ? (
        <SegmentedControl className="product-switch" aria-label="Variant" value={variant?.id} onValueChange={(id) => id && setShown(id)}>
          {variants.map((item) => (
            <SegmentedControlItem key={item.id} value={item.id}>
              {item.name}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      ) : null}
      <BenefitsTable benefits={variant?.benefits ?? []} programs={programs} />
    </Section>
  );
}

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
            <h2>Prices</h2>
          </div>
          <ListTable label="Prices (loading)" density="one-line" className="list-table--bare" columns={PRICE_COLUMNS}>
            <ListTableLoading rows={3} label="Loading prices" />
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
