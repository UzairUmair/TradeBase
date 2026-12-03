# Money, rates, and rounding

## Precision

- Accounting money: integer minor units, initially two decimal places (PKR 1.00 = 100 paisa).
- Quantity: integer milli-units (1.000 units = 1000). Reject input beyond supported precision at the input boundary.
- Tax/discount percentage: integer basis points (10000 = 100%).
- Unit prices and stored costs: minor currency units per whole unit; inventory valuation remains an integer total.
- Safe JavaScript boundary: all currency and quantity integers are checked against `Number.MAX_SAFE_INTEGER`; multiplication/division uses `BigInt` intermediates.

## Rounding policy

`src/domain/money` uses round-half-away-from-zero for integer ratios. Currency line extensions and percentage taxes round to the nearest minor unit. Invoice-level discount allocation uses largest remainder; equal remainders are resolved by stable line ID, so results repeat identically. Returns use cumulative allocation differences so multiple partial returns total exactly to original line snapshots.

## Calculation order

1. Extend quantity × unit price.
2. Apply each line's fixed minor-unit or percentage discount.
3. Allocate document discount proportionally over eligible lines, deterministically.
4. Calculate exclusive tax on the discounted taxable base; for inclusive prices extract embedded tax from the discounted inclusive amount.
5. Add shipping/additional charges with explicit, independent tax rates and inclusive/exclusive flags. Charges are non-taxable unless configured.
6. Sum the saved line/charge snapshots into the invoice total.
7. Store payments separately; outstanding = finalized total − valid allocations.

Tax-inclusive documents preserve the entered inclusive amount as line total and split the included tax using `tax = round(inclusive × rate / (10000 + rate))`. Tax-exclusive prices use `tax = round(base × rate / 10000)`.

Historical currency, rates, prices, discounts, taxes, and totals are transaction snapshots. Changing business currency or defaults must not re-interpret existing documents. Foreign-exchange accounting, statutory tax compliance, withholding, and jurisdiction-specific tax rules are not implemented.
