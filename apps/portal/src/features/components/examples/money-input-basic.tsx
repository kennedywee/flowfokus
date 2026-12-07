import { MoneyInput, MoneyInputAction, MoneyInputHint } from "@/components/ui/money-input";

export default function Example() {
  return (
    <div className="gallery-stack">
      <MoneyInput aria-label="Price" currency="MYR" defaultValue="120.00" />
      <MoneyInput
        aria-label="Amount"
        currency="MYR"
        defaultValue="40.00"
        end={<MoneyInputAction aria-pressed="true">Full</MoneyInputAction>}
      />
      <MoneyInput aria-label="Refund amount" currency="MYR" placeholder="0.00" end={<MoneyInputHint>Up to RM 40.00</MoneyInputHint>} />
      <MoneyInput aria-label="Invalid amount" currency="MYR" defaultValue="abc" invalid />
    </div>
  );
}
