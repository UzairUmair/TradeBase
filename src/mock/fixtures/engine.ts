import type {
  Account, AccountAdjustment, AccountTransfer, Category, Customer, Dataset, Expense, ID, ISODate, Invoice,
  LineItem, Payment, PaymentAllocation, PaymentMethod, Product, Purchase, Quotation, ReturnDoc, ReturnItem,
  Service, StockAdjustment, StockTransfer, Supplier,
} from '@/types';
import { docTotals, returnTotals, roundMoney } from '@/utils/calc';
import { DEMO_TODAY, addDays, diffDays, parseISO } from '@/utils/format';
import { OPENING_DATE, SIM_START } from '../constants';
import { addMonths as addMonthsISO } from '../dates';
import { Rng, pad, snapTo } from '../rng';
import { defaultDevices, defaultRolePermissions, defaultUnits } from './shared';
import type { CustomerSpec, KindSpec, ProductSpec, SimSpec } from './types';

const TODAY = DEMO_TODAY;

const NETWORKS = ['300', '321', '333', '345', '311', '302'];
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
const phoneOf = (i: number) => `+92 ${NETWORKS[i % NETWORKS.length]} 555${pad((i * 37 + 101) % 10000, 4)}`;
const niceQty = (q: number) =>
  q >= 200 ? Math.round(q / 50) * 50 : q >= 60 ? Math.round(q / 10) * 10 : q >= 20 ? Math.round(q / 5) * 5 : Math.max(1, Math.round(q));
const stepFor = (p: number) => (p < 100 ? 1 : p < 1000 ? 5 : 10);
const snapPrice = (v: number, ref: number) => snapTo(v, stepFor(ref));

interface PInfo {
  spec: ProductSpec;
  product: Product;
  par: number;
  reorderAt: number;
  threshold: number;
  endTarget: number | null;
  supId: ID;
}

interface Receipt {
  date: ISODate;
  partyId: ID | null;
  method: PaymentMethod;
  accountId: ID;
  label?: string;
  allocs: PaymentAllocation[];
  amount: number;
  note: string;
  reversed?: boolean;
}

type Day = { ins: (() => void)[]; outs: (() => void)[] };

/**
 * Runs the whole business year chronologically so stock, accounts and
 * allocations are valid at every point in time, and emits raw facts only.
 */
export const simulate = (spec: SimSpec): Dataset => {
  const rng = new Rng(spec.seed);
  const biz = spec.business;
  const taxRate = biz.defaultTaxRate;
  const mainWh = spec.warehouses.find((w) => w.isDefault)!.id;
  const godownWh = spec.warehouses.find((w) => !w.isDefault)?.id ?? null;

  // ---------- catalog ----------
  const total = spec.customers.length;
  const customers: Customer[] = spec.customers.map((c, i) => ({
    id: `cus-${pad(i + 1, 3)}`,
    code: `C-${pad(i + 1, 3)}`,
    name: c.name,
    contactPerson: c.contact,
    phone: phoneOf(i + 3),
    email: `${slug(c.contact)}@${slug(c.name.split(' ').slice(0, 2).join(' '))}.example.pk`,
    address: c.address,
    city: c.city,
    openingBalance: c.opening ?? 0,
    notes: c.notes ?? '',
    status: c.inactive ? 'inactive' : 'active',
    // The last few customers join during the sample year (feeds "new customers").
    createdAt: i >= total - 6 ? addDays(SIM_START, 40 + (i - (total - 6)) * 52) : addDays('2024-03-10', i * 17),
    category: c.cat,
    creditLimit: c.limit,
    creditDays: c.days,
  }));
  const custSpecOf = new Map<ID, CustomerSpec>(customers.map((c, i) => [c.id, spec.customers[i]]));

  const suppliers: Supplier[] = spec.suppliers.map((s, i) => ({
    id: `sup-${pad(i + 1, 3)}`,
    code: `S-${pad(i + 1, 3)}`,
    name: s.name,
    contactPerson: s.contact,
    phone: phoneOf(i + 61),
    email: `sales@${slug(s.name.split(' ').slice(0, 2).join(' '))}.example.pk`,
    address: s.address,
    city: s.city,
    openingBalance: s.opening ?? 0,
    notes: s.notes ?? '',
    status: s.inactive ? 'inactive' : 'active',
    createdAt: addDays('2023-06-01', i * 41),
    paymentTermsDays: s.terms,
  }));
  const supKeyToId = new Map(spec.suppliers.map((s, i) => [s.key, suppliers[i].id]));

  const sumPop = spec.products.reduce((s, p) => s + (p.inactive ? 0 : p.pop), 0);
  const cogsBudget = spec.monthlySales * spec.cogsRatio;
  const infos: PInfo[] = spec.products.map((s, i) => {
    const d = s.retail - s.cost;
    let min = snapPrice(s.cost + 0.2 * d, s.cost);
    let wholesale = snapPrice(s.cost + 0.6 * d, s.cost);
    const st = stepFor(s.cost);
    if (min <= s.cost) min = s.cost + st;
    if (wholesale <= min) wholesale = min + st;
    const demand = s.inactive || s.pop === 0 ? 0 : (cogsBudget * (s.pop / sumPop)) / s.cost;
    const par = s.inactive ? 12 : Math.max(10, niceQty(demand * 3));
    const threshold = s.inactive ? 3 : Math.max(3, Math.round(par * 0.14));
    const id = `prd-${pad(i + 1, 3)}`;
    const product: Product = {
      id,
      name: s.name,
      sku: s.sku,
      barcode: `89640${pad(i + 1, 8)}`,
      categoryId: s.cat,
      unitId: s.unit,
      description: s.desc ?? `${s.name} — genuine sample stock item.`,
      purchasePrice: s.cost,
      retailPrice: s.retail,
      wholesalePrice: wholesale,
      minPrice: min,
      taxRate: s.tax ?? taxRate,
      openingStock: s.inactive ? 12 : Math.round(par * 0.85),
      lowStockThreshold: threshold,
      status: s.inactive ? 'inactive' : 'active',
      image: s.image,
    };
    if (s.variants) {
      product.variants = s.variants.map((v, n) => ({
        id: `${id}-v${n + 1}`, name: v.name, sku: v.sku, retailPrice: v.price, stockShare: v.share,
      }));
    }
    return {
      spec: s,
      product,
      par,
      reorderAt: Math.round(par * 0.45),
      threshold,
      endTarget: s.end === 'out' ? 0 : s.end === 'low' ? Math.max(1, threshold - 1) : null,
      supId: supKeyToId.get(s.sup)!,
    };
  });
  const infoById = new Map(infos.map((i) => [i.product.id, i]));

  const services: Service[] = spec.services.map((s, i) => ({
    id: `svc-${pad(i + 1, 3)}`,
    name: s.name,
    code: s.code,
    categoryId: s.cat,
    rate: s.rate,
    rateUnit: s.rateUnit,
    taxRate,
    description: s.desc,
    status: s.inactive ? 'inactive' : 'active',
  }));
  const activeServices = services.filter((s) => s.status === 'active');

  const accounts: Account[] = spec.accounts.map((a) => ({
    id: a.id, name: a.name, type: a.type, provider: a.provider, maskedNumber: a.masked, openingBalance: a.opening,
  }));

  // ---------- stock state ----------
  const stock = new Map<string, number>();
  const key = (pid: ID, wid: ID) => `${pid}|${wid}`;
  const getStock = (pid: ID, wid: ID) => stock.get(key(pid, wid)) ?? 0;
  const addStock = (pid: ID, wid: ID, q: number) => stock.set(key(pid, wid), getStock(pid, wid) + q);
  infos.forEach((i) => addStock(i.product.id, mainWh, i.product.openingStock));
  let currentDay: ISODate = SIM_START;
  /** Units set aside for the large invoice between its stock-up and its date. */
  const reserved = new Map<ID, number>();
  // Shaped products stop at their end target; everything else keeps a cushion in the final days.
  const availFor = (i: PInfo, wid: ID) => {
    const floor = i.endTarget ?? (currentDay >= addDays(TODAY, -10) ? Math.ceil(i.threshold * 1.3) : 0);
    return getStock(i.product.id, wid) - floor - (wid === mainWh ? reserved.get(i.product.id) ?? 0 : 0);
  };

  // ---------- documents ----------
  const invoices: Invoice[] = [];
  const purchases: Purchase[] = [];
  const returns: ReturnDoc[] = [];
  const stockAdjustments: StockAdjustment[] = [];
  const stockTransfers: StockTransfer[] = [];
  let lineN = 0;
  const mkLine = (kind: 'product' | 'service', refId: ID, name: string, sku: string, qty: number, unitPrice: number, discountPct = 0): LineItem => ({
    id: `li-${pad(++lineN, 5)}`, kind, refId, name, sku, qty, unitPrice, discountPct,
  });

  const monthFactor = (day: ISODate) => {
    const d = parseISO(day);
    const idx = (d.getFullYear() - 2025) * 12 + d.getMonth() - 11;
    return spec.growth[Math.max(0, Math.min(spec.growth.length - 1, idx))];
  };
  const WEEKDAY = [0.25, 1.1, 1.1, 1.05, 1.0, 0.8, 1.35];

  const unitPrice = (i: PInfo, cat: CustomerSpec['cat'] | null) => {
    const { retailPrice, wholesalePrice } = i.product;
    if (cat === 'wholesale') return wholesalePrice;
    if (cat === 'corporate') return snapPrice(wholesalePrice + 0.35 * (retailPrice - wholesalePrice), i.product.purchasePrice);
    return retailPrice;
  };

  const pickCustomer = (kind: KindSpec, day: ISODate): Customer | null => {
    if (kind.id === 'walkin') return null;
    const pool = customers.filter((c) => c.status === 'active' && kind.cats.includes(c.category) && c.createdAt <= day);
    if (!pool.length) return null;
    return rng.weighted(pool, (c) => custSpecOf.get(c.id)?.weight ?? 1);
  };

  const buildLines = (kind: KindSpec, cust: Customer | null, wid: ID, target: number, capShare = 0.6): LineItem[] => {
    const n = rng.int(kind.lines[0], kind.lines[1]);
    const cands = infos.filter((i) => !i.spec.inactive && i.spec.pop > 0 && availFor(i, wid) >= 1);
    const chosen = rng.sample(cands, n, (i) => i.spec.pop);
    const lines: LineItem[] = [];
    for (const c of chosen) {
      const price = unitPrice(c, cust?.category ?? null);
      const avail = availFor(c, wid);
      const raw = Math.max(1, Math.round(target / chosen.length / price));
      const qty = Math.min(raw, Math.max(1, Math.floor(avail * capShare)), avail);
      if (qty < 1) continue;
      const disc = cust && cust.category !== 'retail' && rng.chance(0.07) ? 5 : rng.chance(0.02) ? 10 : 0;
      lines.push(mkLine('product', c.product.id, c.product.name, c.product.sku, qty, price, disc));
    }
    if (kind.serviceChance > 0 && activeServices.length && rng.chance(kind.serviceChance)) {
      const s = rng.pick(activeServices);
      lines.push(mkLine('service', s.id, s.name, s.code, 1, s.rate));
    }
    return lines;
  };

  let invN = 0;
  const cancelSet = new Set(spec.cancelledInvoiceIdx);
  const commitInvoice = (
    date: ISODate, cust: Customer | null, lines: LineItem[],
    o: { source: 'invoice' | 'pos'; wid: ID; keep?: boolean; state?: 'draft' | 'final'; discountPct?: number; shipping?: number; other?: number; notes?: string },
  ): Invoice => {
    invN += 1;
    const state = o.state === 'draft' ? 'draft' : cancelSet.has(invN) && !o.keep ? 'cancelled' : 'final';
    const inv: Invoice = {
      id: `inv-${pad(invN, 4)}`,
      number: `${biz.invoicePrefix}${pad(invN)}`,
      customerId: cust?.id ?? null,
      date,
      dueDate: addDays(date, cust ? cust.creditDays : 0),
      warehouseId: o.wid,
      notes: o.notes ?? '',
      terms: biz.terms,
      state,
      template: (['classic', 'minimal', 'emerald'] as const)[invN % 3],
      source: o.source,
      items: lines,
      discountPct: o.discountPct ?? 0,
      taxRate,
      shipping: o.shipping ?? 0,
      otherCharges: o.other ?? 0,
    };
    if (state === 'final') lines.forEach((l) => l.kind === 'product' && addStock(l.refId, o.wid, -l.qty));
    invoices.push(inv);
    return inv;
  };

  // Stratified kind mix keeps monthly sales steady instead of lumpy.
  const kindAcc = new Map<string, number>(spec.kinds.map((k) => [k.id, rng.float()]));
  const kindShareTotal = spec.kinds.reduce((s, k) => s + k.share, 0);
  const nextKind = (): KindSpec => {
    spec.kinds.forEach((k) => kindAcc.set(k.id, kindAcc.get(k.id)! + k.share / kindShareTotal));
    const best = spec.kinds.reduce((a, b) => (kindAcc.get(b.id)! > kindAcc.get(a.id)! ? b : a));
    kindAcc.set(best.id, kindAcc.get(best.id)! - 1);
    return best;
  };

  const makeRegularInvoice = (day: ISODate, forceKind?: KindSpec) => {
    const kind = forceKind ?? nextKind();
    const cust = pickCustomer(kind, day);
    const useGodown = godownWh && rng.chance(0.06);
    let wid = mainWh;
    if (useGodown && infos.some((i) => getStock(i.product.id, godownWh!) >= 4)) wid = godownWh!;
    const target = rng.int(kind.value[0], kind.value[1]);
    const lines = buildLines(kind, cust, wid, target);
    if (!lines.length) return;
    const bulk = kind.id === 'wholesale';
    commitInvoice(day, cust, lines, {
      source: cust === null && rng.chance(kind.posChance) ? 'pos' : 'invoice',
      wid,
      discountPct: bulk && rng.chance(0.05) ? rng.pick([2, 3, 5]) : 0,
      shipping: bulk && rng.chance(0.08) ? snapTo(rng.int(500, 2500), 250) : 0,
      other: rng.chance(0.03) ? snapTo(rng.int(200, 1000), 100) : 0,
      notes: bulk && rng.chance(0.2) ? 'Delivery to shop — please confirm receipt.' : '',
    });
  };

  let purN = 0;
  const commitPurchase = (
    date: ISODate, sup: Supplier, items: { info: PInfo; qty: number }[], wid: ID, state: 'draft' | 'final' = 'final',
  ): Purchase => {
    purN += 1;
    const supSpec = spec.suppliers[suppliers.indexOf(sup)];
    const lines = items.map((it) => mkLine('product', it.info.product.id, it.info.product.name, it.info.product.sku, it.qty, it.info.product.purchasePrice));
    const pur: Purchase = {
      id: `pur-${pad(purN, 4)}`,
      number: `PUR-${pad(purN)}`,
      supplierId: sup.id,
      billNo: `${supSpec.billPrefix}-${rng.int(1000, 9999)}`,
      date,
      dueDate: addDays(date, sup.paymentTermsDays),
      warehouseId: wid,
      notes: '',
      state,
      hasAttachment: rng.chance(0.55),
      items: lines,
      discountPct: rng.chance(0.15) ? 2 : 0,
      taxRate,
      shipping: rng.chance(0.2) ? snapTo(rng.int(800, 4000), 100) : 0,
      otherCharges: 0,
    };
    if (state === 'final') items.forEach((it) => addStock(it.info.product.id, wid, it.qty));
    purchases.push(pur);
    return pur;
  };

  const stopReorderFrom = addDays(TODAY, -110);
  const reorderItems = (sup: Supplier, day: ISODate, mode: 'normal' | 'guard') => {
    const mine = infos.filter((i) => i.supId === sup.id && !i.spec.inactive);
    const needs = mine.filter((i) => {
      if (i.endTarget !== null && day >= stopReorderFrom) return false;
      const s = getStock(i.product.id, mainWh);
      return mode === 'guard' ? s <= i.threshold * 2 : s <= i.reorderAt;
    });
    const items = needs.map((i) => ({ info: i, qty: Math.max(1, niceQty(i.par - getStock(i.product.id, mainWh))) }));
    if (mode === 'normal' && items.length && items.length < 2) {
      const extra = mine.filter((i) => !needs.includes(i) && !(i.endTarget !== null && day >= stopReorderFrom) && getStock(i.product.id, mainWh) <= i.par * 0.75);
      for (const e of extra.slice(0, 1)) items.push({ info: e, qty: Math.max(1, niceQty(e.par - getStock(e.product.id, mainWh))) });
    }
    return items;
  };

  const purchaseEvent = (day: ISODate) => {
    const scored = suppliers
      .filter((s) => s.status === 'active')
      .map((s) => ({ s, items: reorderItems(s, day, 'normal') }))
      .filter((x) => x.items.length)
      .sort((a, b) => b.items.reduce((t, i) => t + i.qty * i.info.product.purchasePrice, 0) - a.items.reduce((t, i) => t + i.qty * i.info.product.purchasePrice, 0));
    if (scored[0]) commitPurchase(day, scored[0].s, scored[0].items, mainWh);
  };
  const guardEvent = (day: ISODate) => {
    suppliers.forEach((s) => {
      const items = reorderItems(s, day, 'guard');
      if (items.length) commitPurchase(day, s, items, mainWh);
    });
  };

  // godown receipts, each followed by a partial transfer to the main warehouse
  const godownDays = new Map<ISODate, number>(spec.godownReceipts.map((d, k) => [addDays(TODAY, -d), k]));
  const transferDays = new Map<ISODate, { pid: ID; qty: number }[]>();
  const godownEvent = (day: ISODate, k: number) => {
    if (!godownWh) return;
    const bulky = infos.filter((i) => i.spec.godown && !i.spec.inactive);
    const supIds = [...new Set(bulky.map((i) => i.supId))];
    const supId = supIds[k % supIds.length];
    const sup = suppliers.find((s) => s.id === supId);
    const items = bulky.filter((i) => i.supId === supId).slice(0, 3).map((i) => ({ info: i, qty: Math.max(6, niceQty(i.par * 0.5)) }));
    if (!sup || !items.length) return;
    commitPurchase(day, sup, items, godownWh);
    const when = addDays(day, 2);
    if (when <= TODAY) transferDays.set(when, items.slice(0, 2).map((it) => ({ pid: it.info.product.id, qty: Math.floor(it.qty / 2) })));
  };

  let sa = 0;
  let st = 0;
  const applyTransfers = (day: ISODate) => {
    for (const t of transferDays.get(day) ?? []) {
      if (!godownWh || getStock(t.pid, godownWh) < t.qty) continue;
      st += 1;
      addStock(t.pid, godownWh, -t.qty);
      addStock(t.pid, mainWh, t.qty);
      stockTransfers.push({
        id: `st-${pad(st, 3)}`, number: `ST-${pad(st)}`, productId: t.pid, fromWarehouseId: godownWh, toWarehouseId: mainWh,
        qty: t.qty, date: day, note: 'Moving fast-selling stock to the shop floor.',
      });
    }
  };

  const adjustmentDays = new Map(spec.adjustments.map((a, k) => [addDays(TODAY, -a.daysAgo), { ...a, k }]));
  const applyAdjustment = (day: ISODate) => {
    const a = adjustmentDays.get(day);
    if (!a) return;
    const pool = infos.filter((i) => !i.spec.inactive && i.endTarget === null && getStock(i.product.id, mainWh) >= 20 && (a.reason !== 'expired' || i.spec.batched));
    if (!pool.length) return;
    const info = rng.pick(pool);
    const mag = rng.int(1, Math.max(2, Math.min(6, Math.floor(getStock(info.product.id, mainWh) * 0.1))));
    const qty = a.reason === 'found' ? mag : a.reason === 'count_correction' ? (a.k % 2 ? mag : -mag) : -mag;
    sa += 1;
    addStock(info.product.id, mainWh, qty);
    stockAdjustments.push({
      id: `sa-${pad(sa, 3)}`, number: `SA-${pad(sa)}`, productId: info.product.id, warehouseId: mainWh, qty,
      reason: a.reason, date: day, note: a.note, userId: spec.adjustUserId,
    });
  };

  // returns
  let srN = 0;
  let prN = 0;
  const saleReturnDays = new Map(spec.saleReturns.map((r) => [addDays(TODAY, -r.daysAgo), r]));
  const purchaseReturnDays = new Map(spec.purchaseReturns.map((r) => [addDays(TODAY, -r.daysAgo), r]));
  const returned = new Set<ID>();
  const applySaleReturn = (day: ISODate) => {
    const r = saleReturnDays.get(day);
    if (!r) return;
    const cands = invoices.filter((i) =>
      i.state === 'final' && !returned.has(i.id) && diffDays(day, i.date) >= 2 && diffDays(day, i.date) <= 45 &&
      i.discountPct === 0 && i.items.some((l) => l.kind === 'product' && l.qty >= 2 && l.discountPct === 0) &&
      (r.settlement === 'cash' ? true : i.customerId !== null));
    if (!cands.length) return;
    const inv = rng.pick(cands);
    const lines = inv.items.filter((l) => l.kind === 'product' && l.qty >= 2 && l.discountPct === 0).slice(0, 2);
    const items: ReturnItem[] = lines.map((l) => ({
      lineId: l.id, productId: l.refId, name: l.name, qty: Math.max(1, Math.floor(l.qty * rng.between(0.15, 0.4))),
      unitPrice: l.unitPrice, restock: r.reason !== 'defective' && r.reason !== 'damaged_in_transit',
    }));
    srN += 1;
    returned.add(inv.id);
    items.forEach((it) => it.restock && addStock(it.productId, inv.warehouseId, it.qty));
    returns.push({
      id: `ret-sr-${pad(srN, 3)}`, number: `SR-${pad(srN)}`, type: 'sale', originalId: inv.id, partyId: inv.customerId, date: day,
      items, taxRate: inv.taxRate, reason: r.reason, settlement: r.settlement,
      accountId: r.settlement === 'cash' ? spec.methodAccounts.cash[0].id : undefined,
      note: r.reason === 'defective' ? 'Customer reported fault within warranty window.' : 'Accepted by counter manager.',
    });
  };
  const applyPurchaseReturn = (day: ISODate) => {
    const r = purchaseReturnDays.get(day);
    if (!r) return;
    const cands = purchases.filter((p) =>
      p.state === 'final' && !returned.has(p.id) && diffDays(day, p.date) >= 4 && diffDays(day, p.date) <= 60 && p.discountPct === 0 &&
      p.items.some((l) => l.qty >= 6 && getStock(l.refId, p.warehouseId) >= 12 && (infoById.get(l.refId)?.endTarget ?? null) === null));
    if (!cands.length) return;
    const pur = rng.pick(cands);
    const line = pur.items.find((l) => l.qty >= 6 && getStock(l.refId, pur.warehouseId) >= 12 && (infoById.get(l.refId)?.endTarget ?? null) === null)!;
    const qty = Math.max(1, Math.min(Math.floor(line.qty * 0.2), getStock(line.refId, pur.warehouseId) - 8));
    prN += 1;
    returned.add(pur.id);
    addStock(line.refId, pur.warehouseId, -qty);
    returns.push({
      id: `ret-pr-${pad(prN, 3)}`, number: `PR-${pad(prN)}`, type: 'purchase', originalId: pur.id, partyId: pur.supplierId, date: day,
      items: [{ lineId: line.id, productId: line.refId, name: line.name, qty, unitPrice: line.unitPrice, restock: false }],
      taxRate: pur.taxRate, reason: r.reason, settlement: r.settlement,
      accountId: r.settlement === 'cash' ? spec.methodAccounts.bank[0].id : undefined,
      note: 'Returned to supplier against credit note.',
    });
  };

  // large-value invoice (layout test): stock is received a few days earlier
  const big = spec.bigInvoice;
  const bigDay = big ? addDays(TODAY, -big.daysAgo) : null;
  let bigLines: { info: PInfo; qty: number }[] = [];
  if (big) {
    const rich = infos.filter((i) => !i.spec.inactive && i.spec.pop > 0 && i.endTarget === null).sort((a, b) => b.product.retailPrice - a.product.retailPrice).slice(0, 14);
    const perLine = big.value / 1.16 / rich.length;
    bigLines = rich.map((i) => ({ info: i, qty: Math.max(2, Math.round(perLine / i.product.wholesalePrice)) }));
  }
  const bigBuyDay = bigDay ? addDays(bigDay, -4) : null;
  let bigInvId: ID | null = null;

  // end-of-period shaping: low / out-of-stock targets
  const shapeStart = addDays(TODAY, -9);
  const shapedInfos = infos.filter((i) => i.endTarget !== null);
  const wholesaleKind = spec.kinds.find((k) => k.id === 'wholesale') ?? spec.kinds[spec.kinds.length - 1];
  const forcedSales = (day: ISODate) => {
    const left = diffDays(TODAY, day) + 1;
    for (const i of shapedInfos) {
      const excess = getStock(i.product.id, mainWh) - (i.endTarget ?? 0);
      if (excess <= 0) continue;
      const qty = left <= 1 ? excess : Math.min(excess, Math.ceil(excess / left));
      const cust = pickCustomer(wholesaleKind, day);
      const price = unitPrice(i, cust?.category ?? null);
      commitInvoice(day, cust, [mkLine('product', i.product.id, i.product.name, i.product.sku, qty, price)], { source: 'invoice', wid: mainWh });
    }
  };

  // ---------- chronological pass ----------
  const walkinKind = spec.kinds.find((k) => k.id === 'walkin') ?? spec.kinds[0];
  const lastDay = diffDays(TODAY, SIM_START);
  let dayAcc = rng.float();
  for (let d = 0; d <= lastDay; d++) {
    const day = addDays(SIM_START, d);
    currentDay = day;
    if (d % 10 === 2) purchaseEvent(day);
    if (godownDays.has(day)) godownEvent(day, godownDays.get(day)!);
    if (day === bigBuyDay) {
      const bySup = new Map<ID, { info: PInfo; qty: number }[]>();
      bigLines.forEach((b) => bySup.set(b.info.supId, [...(bySup.get(b.info.supId) ?? []), b]));
      bySup.forEach((items, supId) => commitPurchase(day, suppliers.find((s) => s.id === supId)!, items, mainWh));
      bigLines.forEach((b) => reserved.set(b.info.product.id, b.qty));
    }
    if (day === addDays(TODAY, -3)) guardEvent(day);
    applyTransfers(day);
    applyAdjustment(day);

    if (day === bigDay && big) {
      reserved.clear();
      const cust = customers.find((c) => c.name === spec.customers.find((s) => s.key === big.customer)?.name)!;
      const lines = bigLines.map((b) => mkLine('product', b.info.product.id, b.info.product.name, b.info.product.sku, b.qty, unitPrice(b.info, cust.category)));
      bigInvId = commitInvoice(day, cust, lines, { source: 'invoice', wid: mainWh, keep: true, shipping: 15000, notes: 'Supply for new commercial complex — staged delivery.' }).id;
    }

    const recent = diffDays(TODAY, day);
    dayAcc += (spec.invoicesPerMonth / 30.4) * monthFactor(day) * WEEKDAY[parseISO(day).getDay()];
    let n = Math.floor(dayAcc);
    dayAcc -= n;
    if (recent <= 6 && n === 0) n = 1;
    if (recent === 0) n = Math.max(n, 3);
    for (let k = 0; k < n; k++) makeRegularInvoice(day, recent === 0 && k === 0 ? walkinKind : undefined);

    if (day >= shapeStart) forcedSales(day);
    if (recent < spec.drafts) {
      const cust = pickCustomer(wholesaleKind, day);
      const lines = buildLines(wholesaleKind, cust, mainWh, rng.int(40_000, 120_000));
      if (lines.length) commitInvoice(day, cust, lines, { source: 'invoice', wid: mainWh, state: 'draft', notes: 'Awaiting customer confirmation.' });
    }
    applySaleReturn(day);
    applyPurchaseReturn(day);
  }

  // one draft purchase, dated yesterday
  {
    const sup = suppliers.find((s) => s.status === 'active')!;
    const info = infos.find((i) => i.supId === sup.id && !i.spec.inactive)!;
    commitPurchase(addDays(TODAY, -1), sup, [{ info, qty: 24 }], mainWh, 'draft');
  }

  // ---------- quotations ----------
  const quotations = buildQuotations();
  function buildQuotations(): Quotation[] {
    const plan: { off: number; valid: number; status: Quotation['status'] }[] = [
      { off: 1, valid: 14, status: 'draft' },
      { off: 4, valid: 10, status: 'sent' },
      { off: 12, valid: 14, status: 'sent' }, // valid until today + 2
      { off: 40, valid: 30, status: 'sent' }, // lapsed, still stored as sent
      { off: 9, valid: 15, status: 'accepted' },
      { off: 24, valid: 21, status: 'accepted' },
      { off: 32, valid: 14, status: 'rejected' },
      { off: 75, valid: 30, status: 'expired' },
      { off: 0, valid: 15, status: 'converted' },
      { off: 2, valid: 15, status: 'sent' },
      { off: 3, valid: 15, status: 'draft' },
      { off: 58, valid: 21, status: 'rejected' },
    ];
    const chosen = spec.quoteCount >= plan.length ? plan : [plan[0], plan[1], plan[2], plan[8], plan[4]].slice(0, spec.quoteCount);
    const out: Omit<Quotation, 'id' | 'number'>[] = [];
    const bulkCustomers = customers.filter((c) => c.status === 'active' && c.category !== 'retail');
    const pool = bulkCustomers.length ? bulkCustomers : customers.filter((c) => c.status === 'active');
    for (const p of chosen) {
      const taxProducts = infos.filter((i) => !i.spec.inactive && i.spec.pop > 0);
      let cust = rng.pick(pool);
      let date = addDays(TODAY, -p.off);
      let items: LineItem[];
      let converted: ID | undefined;
      if (p.status === 'converted') {
        const src = invoices.filter((i) => i.state === 'final' && i.customerId && diffDays(TODAY, i.date) >= 20 && diffDays(TODAY, i.date) <= 120 && i.items.length >= 2);
        const inv = src[Math.floor(src.length / 2)] ?? invoices.find((i) => i.state === 'final' && i.customerId)!;
        cust = customers.find((c) => c.id === inv.customerId)!;
        date = addDays(inv.date, -5);
        items = inv.items.map((l) => mkLine(l.kind, l.refId, l.name, l.sku, l.qty, l.unitPrice, l.discountPct));
        converted = inv.id;
      } else {
        items = rng.sample(taxProducts, rng.int(2, 5), (i) => i.spec.pop).map((i) => {
          const price = unitPrice(i, cust.category);
          const qty = Math.max(1, Math.round(rng.int(30_000, 160_000) / price));
          return mkLine('product', i.product.id, i.product.name, i.product.sku, qty, price);
        });
      }
      out.push({
        customerId: cust.id, date, validUntil: p.off === 12 ? addDays(TODAY, 2) : addDays(date, p.valid),
        notes: 'Prices valid for the period stated; delivery within 3 working days.', terms: biz.terms,
        status: p.status, convertedInvoiceId: converted, items, discountPct: 0, taxRate, shipping: 0, otherCharges: 0,
      });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date)).map((q, n) => ({ ...q, id: `quo-${pad(n + 1, 3)}`, number: `QUO-${pad(n + 1)}` }));
  }

  // ---------- planned money movements ----------
  const finals = invoices.filter((i) => i.state === 'final');
  const balReturnOf = (docId: ID) =>
    returns.filter((r) => r.originalId === docId && r.settlement === 'balance').reduce((s, r) => s + returnTotals(r.items, r.taxRate).total, 0);

  const pickMethod = (w: Partial<Record<PaymentMethod, number>>): PaymentMethod =>
    rng.weighted(Object.entries(w) as [PaymentMethod, number][], ([, v]) => v)[0];
  const methodTarget = (m: PaymentMethod) => {
    const a = rng.pick(spec.methodAccounts[m]);
    const label = m === 'cheque' ? `Cheque #${pad(rng.int(4000, 9999), 6)}` : m === 'card' ? 'Debit / credit card' : m === 'bank' ? 'Bank transfer' : m === 'wallet' ? a.label : undefined;
    return { accountId: a.id, label };
  };

  const installments = (payable: number, ageDays: number, lagMax: number, partialBoost = 0, paidBoost = 0) => {
    const r = rng.float();
    const [base, partP0] = ageDays > 90 ? [0.93, 0.04] : ageDays > 30 ? [0.85, 0.08] : [0.55, 0.2];
    const fullP = base - partialBoost + paidBoost;
    const partP = Math.max(0, partP0 + partialBoost - paidBoost / 2);
    const lag = rng.int(0, lagMax);
    if (r < fullP) {
      if (payable > 20000 && rng.chance(0.15)) {
        const first = Math.floor((payable * rng.between(0.4, 0.6)) / 100) * 100;
        return { kind: 'split' as const, parts: [{ lag, amount: first }, { lag: lag + rng.int(8, 25), amount: payable - first }], mergeable: false };
      }
      return { kind: 'full' as const, parts: [{ lag, amount: payable }], mergeable: true };
    }
    if (r < fullP + partP) {
      const part = Math.floor((payable * rng.between(0.3, 0.7)) / 100) * 100;
      return part > 0 && part < payable ? { kind: 'partial' as const, parts: [{ lag: Math.min(lag, Math.max(1, ageDays - 1)), amount: part }], mergeable: false } : { kind: 'none' as const, parts: [], mergeable: false };
    }
    return { kind: 'none' as const, parts: [], mergeable: false };
  };

  const receipts: Receipt[] = [];
  const mergeable = new Map<ID, Receipt[]>();
  for (const inv of finals) {
    const t = docTotals(inv).total;
    if (inv.customerId === null) {
      const m = pickMethod(spec.walkinMethods);
      const tg = methodTarget(m);
      receipts.push({ date: inv.date, partyId: null, method: m, accountId: tg.accountId, label: tg.label, allocs: [{ docId: inv.id, amount: t }], amount: t, note: 'Counter sale — paid in full.' });
      continue;
    }
    const cust = customers.find((c) => c.id === inv.customerId)!;
    const payable = t - balReturnOf(inv.id);
    if (payable <= 0) continue;
    const plan = inv.id === bigInvId
      ? { kind: 'split' as const, mergeable: false, parts: [{ lag: 21, amount: Math.floor((payable * 0.55) / 1000) * 1000 }, { lag: 52, amount: payable - Math.floor((payable * 0.55) / 1000) * 1000 }] }
      : installments(payable, diffDays(TODAY, inv.date), Math.max(2, Math.min(cust.creditDays + 6, 40)));
    const m = pickMethod(spec.customerMethods[cust.category]);
    for (const part of plan.parts) {
      const date = addDays(inv.date, part.lag);
      if (date > TODAY) continue;
      const tg = methodTarget(m);
      const rc: Receipt = { date, partyId: cust.id, method: m, accountId: tg.accountId, label: tg.label, allocs: [{ docId: inv.id, amount: part.amount }], amount: part.amount, note: plan.kind === 'full' ? 'Payment against invoice.' : 'Part payment received.' };
      if (plan.mergeable && date <= TODAY) mergeable.set(cust.id, [...(mergeable.get(cust.id) ?? []), rc]);
      else receipts.push(rc);
    }
  }
  // merge a few same-customer full payments into one multi-invoice receipt
  mergeable.forEach((list) => {
    list.sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      const group = [a];
      while (group.length < 3 && list[i + 1] && diffDays(list[i + 1].date, a.date) <= 14 && rng.chance(0.4)) {
        group.push(list[i + 1]);
        i += 1;
      }
      if (group.length > 1) {
        receipts.push({ ...a, date: group[group.length - 1].date, allocs: group.flatMap((g) => g.allocs), amount: group.reduce((s, g) => s + g.amount, 0), note: 'Single payment covering multiple invoices.' });
      } else receipts.push(a);
    }
  });

  // opening-balance settlements and advances (unallocated amounts)
  const withOpening = customers.filter((c) => c.openingBalance > 0);
  withOpening.slice(0, 3).forEach((c, k) => {
    const amount = k === 1 ? c.openingBalance : snapTo(c.openingBalance * 0.5, 1000);
    const m: PaymentMethod = k === 0 ? 'bank' : 'cash';
    const tg = methodTarget(m);
    receipts.push({ date: addDays(SIM_START, [20, 55, 130][k]), partyId: c.id, method: m, accountId: tg.accountId, label: tg.label, allocs: [], amount, note: 'Settlement of old balance.' });
  });
  const advanceCusts = customers.filter((c) => c.openingBalance === 0 && c.category !== 'retail' && c.status === 'active' && c.createdAt < SIM_START);
  [[75, 25000], [40, 50000], [9, 100000]].forEach(([ago, amt], k) => {
    const c = advanceCusts[(k * 2 + 1) % Math.max(1, advanceCusts.length)];
    if (!c) return;
    const tg = methodTarget(k === 2 ? 'wallet' : 'bank');
    receipts.push({ date: addDays(TODAY, -ago), partyId: c.id, method: k === 2 ? 'wallet' : 'bank', accountId: tg.accountId, label: tg.label, allocs: [], amount: amt, note: 'Advance for upcoming order.' });
  });

  // a bounced cheque: reversed receipt plus the re-issued payment
  {
    const idx = receipts.findIndex((r) => r.partyId && r.allocs.length === 1 && r.amount >= 30000 && diffDays(TODAY, r.date) >= 14 && diffDays(TODAY, r.date) <= 75 && r.method !== 'cash');
    if (idx >= 0) {
      const orig = receipts[idx];
      const cheque = methodTarget('cheque');
      receipts.push({ ...orig, method: 'cheque', accountId: cheque.accountId, label: cheque.label, note: 'Cheque bounced — payment reversed.', reversed: true });
      const bank = methodTarget('bank');
      receipts[idx] = { ...orig, date: addDays(orig.date, 5) > TODAY ? TODAY : addDays(orig.date, 5), method: 'bank', accountId: bank.accountId, label: bank.label, note: 'Re-issued after bounced cheque.' };
    }
  }

  // supplier payments
  interface Disb { date: ISODate; supplierId: ID; allocs: PaymentAllocation[]; amount: number; method: PaymentMethod; note: string }
  const disbs: Disb[] = [];
  const merge2 = new Map<ID, Disb[]>();
  for (const pur of purchases.filter((p) => p.state === 'final')) {
    const t = docTotals(pur).total;
    const payable = t - balReturnOf(pur.id);
    const sup = suppliers.find((s) => s.id === pur.supplierId)!;
    const age = diffDays(TODAY, pur.date);
    const plan = pur.date === bigBuyDay
      ? { kind: 'full' as const, mergeable: false, parts: [{ lag: Math.max(1, sup.paymentTermsDays - 2), amount: payable }] }
      : installments(payable, age, sup.paymentTermsDays + 4, age <= 20 ? 0.25 : 0.03, age > 20 ? 0.05 : 0);
    const method = rng.weighted<PaymentMethod>(['bank', 'cheque', 'cash'], (m) => (m === 'bank' ? 6 : m === 'cheque' ? 3 : 1));
    for (const part of plan.parts) {
      const date = addDays(pur.date, Math.max(1, part.lag));
      if (date > TODAY) continue;
      const dsb: Disb = { date, supplierId: sup.id, allocs: [{ docId: pur.id, amount: part.amount }], amount: part.amount, method, note: plan.kind === 'full' ? `Against bill ${pur.billNo}.` : `Part payment — bill ${pur.billNo}.` };
      if (plan.mergeable) merge2.set(sup.id, [...(merge2.get(sup.id) ?? []), dsb]);
      else disbs.push(dsb);
    }
  }
  merge2.forEach((list) => {
    list.sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 0; i < list.length; i++) {
      const group = [list[i]];
      while (group.length < 2 && list[i + 1] && diffDays(list[i + 1].date, list[i].date) <= 12 && rng.chance(0.35)) {
        group.push(list[i + 1]);
        i += 1;
      }
      disbs.push(group.length > 1
        ? { ...group[0], date: group[1].date, allocs: group.flatMap((g) => g.allocs), amount: group.reduce((s, g) => s + g.amount, 0), note: 'Single payment covering multiple bills.' }
        : group[0]);
    }
  });
  suppliers.filter((s) => s.openingBalance > 0).slice(0, 2).forEach((s, k) => {
    disbs.push({ date: addDays(SIM_START, [12, 70][k]), supplierId: s.id, allocs: [], amount: snapTo(s.openingBalance * (k ? 0.6 : 1), 1000), method: 'bank', note: 'Settlement of old balance.' });
  });

  // ---------- chronological cash pass ----------
  const bal = new Map<ID, number>(accounts.map((a) => [a.id, a.openingBalance]));
  const accType = new Map(accounts.map((a) => [a.id, a.type]));
  const bump = (id: ID, v: number) => bal.set(id, (bal.get(id) ?? 0) + v);
  const days = new Map<ISODate, Day>();
  const dayOf = (date: ISODate): Day => {
    let d = days.get(date);
    if (!d) days.set(date, (d = { ins: [], outs: [] }));
    return d;
  };

  const payments: Payment[] = [];
  const expenses: Expense[] = [];
  const transfers: AccountTransfer[] = [];
  const accountAdjustments: AccountAdjustment[] = [];
  let rcvN = 0;
  let payN = 0;
  let adjN = 0;
  let trfN = 0;
  let expN = 0;

  const deposit = (accountId: ID, amount: number, date: ISODate, note: string) => {
    adjN += 1;
    accountAdjustments.push({ id: `adj-${pad(adjN, 3)}`, number: `ADJ-${pad(adjN)}`, accountId, type: 'deposit', amount, date, note });
    bump(accountId, amount);
  };
  /** Returns an account able to cover `amount`, topping up the preferred one with an owner deposit if none can. */
  const fund = (pref: ID, amount: number, date: ISODate): ID => {
    if ((bal.get(pref) ?? 0) >= amount) return pref;
    const alt = accounts.filter((a) => a.id !== pref && (bal.get(a.id) ?? 0) >= amount + 20000).sort((a, b) => (bal.get(b.id) ?? 0) - (bal.get(a.id) ?? 0))[0];
    if (alt) return alt.id;
    deposit(pref, Math.ceil((amount - (bal.get(pref) ?? 0) + 50000) / 50000) * 50000, date, 'Owner capital top-up');
    return pref;
  };
  const methodFor = (acct: ID, wanted: PaymentMethod): PaymentMethod => {
    const t = accType.get(acct);
    if (t === 'cash') return 'cash';
    if (t === 'wallet') return 'wallet';
    return wanted === 'cash' || wanted === 'wallet' ? 'bank' : wanted;
  };

  for (const r of receipts) {
    dayOf(r.date).ins.push(() => {
      rcvN += 1;
      payments.push({
        id: `rcv-${pad(rcvN, 4)}`, number: `RCV-${pad(rcvN)}`, direction: 'in', partyId: r.partyId, date: r.date, amount: r.amount,
        method: r.method, methodLabel: r.label, accountId: r.accountId, allocations: r.allocs, note: r.note,
        status: r.reversed ? 'reversed' : 'completed',
      });
      if (!r.reversed) bump(r.accountId, r.amount);
    });
  }
  for (const ret of returns) {
    if (ret.settlement !== 'cash' || !ret.accountId) continue;
    const amount = returnTotals(ret.items, ret.taxRate).total;
    if (ret.type === 'sale') dayOf(ret.date).outs.push(() => { const acct = fund(ret.accountId!, amount, ret.date); ret.accountId = acct; bump(acct, -amount); });
    else dayOf(ret.date).ins.push(() => bump(ret.accountId!, amount));
  }
  for (const d of disbs) {
    dayOf(d.date).outs.push(() => {
      const acct = fund(d.method === 'cash' ? spec.methodAccounts.cash[0].id : rng.pick(spec.methodAccounts.bank).id, d.amount, d.date);
      const method = methodFor(acct, d.method);
      payN += 1;
      payments.push({
        id: `pay-${pad(payN, 4)}`, number: `PAY-${pad(payN)}`, direction: 'out', partyId: d.supplierId, date: d.date, amount: d.amount,
        method, methodLabel: method === 'cheque' ? `Cheque #${pad(rng.int(4000, 9999), 6)}` : method === 'wallet' ? accounts.find((a) => a.id === acct)!.name : undefined,
        accountId: acct, allocations: d.allocs, note: d.note, status: 'completed',
      });
      bump(acct, -d.amount);
    });
  }

  // expenses
  const exp: { date: ISODate; e: Omit<Expense, 'id' | 'number'>; }[] = [];
  const monthsCount = 12;
  for (let m = 0; m < monthsCount; m++) {
    const first = addMonthsISO(SIM_START, m);
    const dim = new Date(parseISO(first).getFullYear(), parseISO(first).getMonth() + 1, 0).getDate();
    for (const t of spec.expenses) {
      const count = rng.int(t.perMonth[0], t.perMonth[1]);
      for (let k = 0; k < count; k++) {
        const dayNo = t.day ? Math.min(t.day, dim) : rng.int(1, dim);
        const date = addDays(first, dayNo - 1);
        if (date > TODAY) continue;
        const amount = snapTo(rng.int(t.amount[0], t.amount[1]), t.step ?? 100);
        exp.push({
          date,
          e: {
            title: t.title, categoryId: t.cat, amount, date, method: t.method, accountId: t.acct, payee: t.payee,
            notes: t.notes ?? '', hasReceipt: rng.chance(t.receiptChance),
            recurring: t.recurring ? { frequency: 'monthly', nextDate: addMonthsISO(date, 1) } : undefined,
          },
        });
      }
    }
  }
  spec.oneOffExpenses.forEach((o) => exp.push({
    date: o.date,
    e: { title: o.title, categoryId: o.cat, amount: o.amount, date: o.date, method: o.method, accountId: o.acct, payee: o.payee, notes: o.notes, hasReceipt: o.hasReceipt },
  }));
  exp.sort((a, b) => a.date.localeCompare(b.date));
  for (const x of exp) {
    dayOf(x.date).outs.push(() => {
      const acct = fund(x.e.accountId, x.e.amount, x.date);
      const method = acct === x.e.accountId ? x.e.method : methodFor(acct, x.e.method);
      expN += 1;
      expenses.push({ ...x.e, id: `exp-${pad(expN, 4)}`, number: `EXP-${pad(expN)}`, accountId: acct, method });
      bump(acct, -x.e.amount);
    });
  }

  // transfers between accounts, sized from the live balance
  for (let k = 0; k < 11; k++) {
    const date = addDays(SIM_START, 26 + k * 33);
    if (date > TODAY) break;
    const route = spec.transferRoutes[k % spec.transferRoutes.length];
    dayOf(date).outs.push(() => {
      const amount = snapTo(Math.max(0, ((bal.get(route.from) ?? 0) - route.keep) * 0.7), 5000);
      if (amount < 20000) return;
      trfN += 1;
      transfers.push({
        id: `trf-${pad(trfN, 3)}`, number: `TRF-${pad(trfN)}`, fromAccountId: route.from, toAccountId: route.to, amount, date,
        note: accType.get(route.from) === 'cash' ? 'Cash deposited at bank.' : accType.get(route.from) === 'wallet' ? 'Wallet balance withdrawn to bank.' : 'Moved to operating account.',
      });
      bump(route.from, -amount);
      bump(route.to, amount);
    });
  }
  for (const mv of spec.ownerMoves) {
    const date = addDays(TODAY, -mv.daysAgo);
    if (mv.type === 'deposit') dayOf(date).ins.push(() => deposit(mv.acct, mv.amount, date, mv.note));
    else {
      dayOf(date).outs.push(() => {
        const amount = Math.min(mv.amount, snapTo((bal.get(mv.acct) ?? 0) * 0.35, 5000));
        if (amount < 10000) return;
        adjN += 1;
        accountAdjustments.push({ id: `adj-${pad(adjN, 3)}`, number: `ADJ-${pad(adjN)}`, accountId: mv.acct, type: 'withdrawal', amount, date, note: mv.note });
        bump(mv.acct, -amount);
      });
    }
  }

  [...days.keys()].sort().forEach((date) => {
    const d = days.get(date)!;
    d.ins.forEach((f) => f());
    d.outs.forEach((f) => f());
  });

  // perishable products carry batches that sum to current stock
  const stockNow = (pid: ID) => spec.warehouses.reduce((s, w) => s + getStock(pid, w.id), 0);
  infos.forEach((i, n) => {
    if (!i.spec.batched) return;
    const qty = stockNow(i.product.id);
    if (qty <= 0) return;
    const soon = i.spec.batched === 'soon';
    const first = Math.ceil(qty * 0.4);
    i.product.batches = [
      { id: `${i.product.id}-b1`, batchNo: `B${pad(2600 + n, 4)}`, expiry: addDays(TODAY, soon ? 9 + (n % 4) * 4 : 70 + n * 5), qty: first },
      ...(qty - first > 0 ? [{ id: `${i.product.id}-b2`, batchNo: `B${pad(2650 + n, 4)}`, expiry: addDays(TODAY, soon ? 120 : 190 + n * 4), qty: qty - first }] : []),
    ];
  });

  const categories: Category[] = spec.categories;
  return {
    business: biz,
    categories,
    expenseCategories: spec.expenseCategories,
    units: defaultUnits(),
    warehouses: spec.warehouses,
    products: infos.map((i) => i.product),
    services,
    customers,
    suppliers,
    invoices,
    quotations,
    purchases,
    payments,
    expenses,
    accounts,
    transfers,
    accountAdjustments,
    stockAdjustments,
    stockTransfers,
    returns,
    notifications: [],
    syncQueue: [],
    syncHistory: [],
    syncConflicts: [],
    backups: [],
    audit: [],
    employees: [],
    devices: defaultDevices('Phone', biz.city),
    rolePermissions: defaultRolePermissions(),
  };
};

export { OPENING_DATE, roundMoney };
