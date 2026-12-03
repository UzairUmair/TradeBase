import type { LucideIcon } from 'lucide-react-native';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  FileText,
  Plus,
  TriangleAlert,
} from 'lucide-react-native';
import { Children, Fragment, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { ProductThumb } from '@/components/brand/ProductThumb';
import { useIsRTL } from '@/stores/appStore';
import { colors, radius, spacing } from '@/theme';
import type { ProductImageKey } from '@/types';

import { AppText } from './AppText';
import { StatusBadge, StockIndicator, type StatusKey } from './Feedback';
import { FinancialAmount } from './Financial';
import { AppSwitch } from './Inputs';
import { IconButton, PressableScale } from './Pressables';
import { Avatar, Divider, IconTile } from './Surfaces';

/** Card that stacks rows with hairline dividers between them. */
export function ListGroup({ children, inset = 68, style }: { children: ReactNode; inset?: number; style?: StyleProp<ViewStyle> }) {
  const items = Children.toArray(children).filter(Boolean);
  return (
    <View style={[styles.group, style]}>
      {items.map((child, i) => (
        <Fragment key={i}>
          {i > 0 ? <Divider inset={inset} /> : null}
          {child}
        </Fragment>
      ))}
    </View>
  );
}

function Chevron() {
  const isRTL = useIsRTL();
  return <ChevronRight size={18} color={colors.textDisabled} strokeWidth={2} style={isRTL ? { transform: [{ scaleX: -1 }] } : undefined} />;
}

export interface ListRowProps {
  title: string;
  subtitle?: string;
  /** Third line / secondary metadata. */
  caption?: string;
  leading?: ReactNode;
  icon?: LucideIcon;
  iconTone?: 'brand' | 'neutral' | 'warning' | 'danger' | 'info';
  trailing?: ReactNode;
  chevron?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

/** Generic two-line row: leading visual, title/subtitle, trailing value. */
export function ListRow({ title, subtitle, caption, leading, icon, iconTone = 'neutral', trailing, chevron, onPress, accessibilityLabel, style }: ListRowProps) {
  const content = (
    <>
      {leading ?? (icon ? <IconTile icon={icon} tone={iconTone} /> : null)}
      <View style={styles.rowBody}>
        <AppText variant="title" numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="label" weight="regular" color="textSecondary" numberOfLines={1}>
            {subtitle}
          </AppText>
        ) : null}
        {caption ? (
          <AppText variant="caption" color="textMuted" numberOfLines={1}>
            {caption}
          </AppText>
        ) : null}
      </View>
      {trailing ? <View style={styles.rowTrailing}>{trailing}</View> : null}
      {chevron ? <Chevron /> : null}
    </>
  );
  return onPress ? (
    <PressableScale onPress={onPress} pressedScale={0.99} accessibilityLabel={accessibilityLabel ?? title} style={[styles.row, style]}>
      {content}
    </PressableScale>
  ) : (
    <View style={[styles.row, style]}>{content}</View>
  );
}

export type FlowDirection = 'in' | 'out' | 'neutral';

const FLOW: Record<FlowDirection, { icon: LucideIcon; tone: 'brand' | 'neutral' | 'info' }> = {
  in: { icon: ArrowDownLeft, tone: 'brand' },
  out: { icon: ArrowUpRight, tone: 'neutral' },
  neutral: { icon: ArrowLeftRight, tone: 'info' },
};

export interface TransactionRowProps {
  title: string;
  subtitle?: string;
  amount: number;
  /** Money in, money out, or a movement between own accounts. */
  direction: FlowDirection;
  /** Overrides the default direction arrow. */
  icon?: LucideIcon;
  meta?: string;
  status?: StatusKey;
  onPress?: () => void;
}

/** Money movement. Direction is shown by arrow, sign and colour together. */
export function TransactionRow({ title, subtitle, amount, direction, icon, meta, status, onPress }: TransactionRowProps) {
  const flow = FLOW[direction];
  const signed = direction === 'in' ? Math.abs(amount) : direction === 'out' ? -Math.abs(amount) : Math.abs(amount);
  return (
    <ListRow
      title={title}
      subtitle={subtitle}
      icon={icon ?? flow.icon}
      iconTone={flow.tone}
      onPress={onPress}
      trailing={
        <>
          <FinancialAmount
            value={signed}
            signed={direction === 'in'}
            color={direction === 'in' ? 'success' : 'textPrimary'}
            showCurrency={false}
            align="right"
          />
          {status ? <StatusBadge status={status} style={{ alignSelf: 'flex-end' }} /> : meta ? (
            <AppText variant="caption" color="textMuted" align="right">
              {meta}
            </AppText>
          ) : null}
        </>
      }
    />
  );
}

export interface InvoiceCardProps {
  number: string;
  partyName: string;
  date: string;
  total: number;
  /** Outstanding balance; shown when it differs from the total and is non-zero. */
  balance?: number;
  status: StatusKey;
  balanceLabel?: string;
  icon?: LucideIcon;
  onPress?: () => void;
}

/** Document row for invoices, quotations and purchases. */
export function InvoiceCard({ number, partyName, date, total, balance, status, balanceLabel, icon = FileText, onPress }: InvoiceCardProps) {
  const { t } = useTranslation();
  const showBalance = balance !== undefined && balance > 0 && balance !== total;
  return (
    <PressableScale
      onPress={onPress}
      pressedScale={0.99}
      accessibilityLabel={`${number}, ${partyName}, ${t(`status.${status}`)}`}
      style={styles.row}>
      <IconTile icon={icon} tone={status === 'overdue' ? 'danger' : status === 'draft' || status === 'cancelled' ? 'neutral' : 'brand'} />
      <View style={styles.rowBody}>
        <AppText variant="title" tabular numberOfLines={1}>
          {number}
        </AppText>
        <AppText variant="label" weight="regular" color="textSecondary" numberOfLines={1}>
          {partyName}
        </AppText>
        <AppText variant="caption" color="textMuted" tabular>
          {date}
        </AppText>
      </View>
      <View style={styles.rowTrailing}>
        <FinancialAmount value={total} align="right" color={status === 'cancelled' ? 'textMuted' : 'textPrimary'} />
        <StatusBadge status={status} style={{ alignSelf: 'flex-end' }} />
        {showBalance ? (
          <AppText variant="caption" color="textMuted" tabular align="right">
            {balanceLabel ?? t('totals.balance')}{' '}
            <FinancialAmount value={balance} variant="caption" showCurrency={false} color="textSecondary" />
          </AppText>
        ) : null}
      </View>
    </PressableScale>
  );
}

export interface ProductCardProps {
  name: string;
  sku: string;
  price: number;
  stock: number;
  threshold: number;
  unit?: string;
  image: ProductImageKey | null;
  layout?: 'list' | 'grid';
  inactive?: boolean;
  /** Quick-add button (POS, item pickers). */
  onAdd?: () => void;
  /** Quantity already in the cart; shown on the add button. */
  inCart?: number;
  /** Services have no stock line. */
  hideStock?: boolean;
  onPress?: () => void;
}

export function ProductCard({ name, sku, price, stock, threshold, unit, image, layout = 'list', inactive, onAdd, inCart, hideStock, onPress }: ProductCardProps) {
  const { t } = useTranslation();
  const out = stock <= 0 && !hideStock;
  const add = onAdd ? (
    <View>
      <IconButton
        icon={Plus}
        label={`${t('actions.add')} ${name}`}
        variant={inCart ? 'filled' : 'tonal'}
        size={40}
        disabled={out}
        haptic="light"
        onPress={onAdd}
      />
      {inCart ? (
        <View style={styles.cartCount}>
          <AppText variant="overline" tabular color="onPrimary" align="center">
            {inCart}
          </AppText>
        </View>
      ) : null}
    </View>
  ) : null;

  if (layout === 'grid') {
    return (
      <PressableScale onPress={onPress ?? onAdd} pressedScale={0.98} accessibilityLabel={name} style={[styles.gridCard, inactive && { opacity: 0.6 }]}>
        <View style={styles.gridThumb}>
          <ProductThumb image={image} size={72} />
        </View>
        <AppText variant="label" weight="semibold" numberOfLines={2} style={{ minHeight: 36 }}>
          {name}
        </AppText>
        {hideStock ? null : <StockIndicator qty={stock} threshold={threshold} unit={unit} />}
        <View style={styles.gridFoot}>
          <FinancialAmount value={price} variant="amountSm" style={{ flex: 1 }} />
          {add}
        </View>
      </PressableScale>
    );
  }
  return (
    <PressableScale onPress={onPress ?? onAdd} pressedScale={0.99} accessibilityLabel={name} style={[styles.row, inactive && { opacity: 0.6 }]}>
      <ProductThumb image={image} size={48} />
      <View style={styles.rowBody}>
        <AppText variant="title" numberOfLines={1}>
          {name}
        </AppText>
        <AppText variant="caption" color="textMuted" tabular numberOfLines={1}>
          {sku}
        </AppText>
        {hideStock ? null : <StockIndicator qty={stock} threshold={threshold} unit={unit} />}
      </View>
      <View style={styles.rowTrailing}>
        <FinancialAmount value={price} align="right" />
      </View>
      {add}
    </PressableScale>
  );
}

export interface PartyCardProps {
  name: string;
  code: string;
  /** Amount owed: by the customer (receivable) or to the supplier (payable). */
  balance: number;
  /** Unapplied advance / credit held. */
  advance?: number;
  overdue?: boolean;
  /** e.g. "Last invoice 24 Nov". */
  meta?: string;
  balanceLabel: string;
  onPress?: () => void;
}

function PartyCard({ name, code, balance, advance = 0, overdue, meta, balanceLabel, shape, onPress }: PartyCardProps & { shape: 'round' | 'square' }) {
  const { t } = useTranslation();
  const settled = balance <= 0 && advance <= 0;
  return (
    <PressableScale onPress={onPress} pressedScale={0.99} accessibilityLabel={`${name}, ${balanceLabel}`} style={styles.row}>
      <Avatar name={name} shape={shape} />
      <View style={styles.rowBody}>
        <AppText variant="title" numberOfLines={1}>
          {name}
        </AppText>
        <AppText variant="caption" color="textMuted" tabular numberOfLines={1}>
          {code}
          {meta ? ` · ${meta}` : ''}
        </AppText>
      </View>
      <View style={styles.rowTrailing}>
        {settled ? (
          <StatusBadge status="settled" style={{ alignSelf: 'flex-end' }} />
        ) : balance > 0 ? (
          <>
            <FinancialAmount value={balance} align="right" color={overdue ? 'danger' : 'textPrimary'} />
            {overdue ? (
              <View style={styles.overdue}>
                <TriangleAlert size={12} color={colors.danger} strokeWidth={2.4} />
                <AppText variant="captionMedium" color="danger">
                  {t('status.overdue')}
                </AppText>
              </View>
            ) : (
              <AppText variant="caption" color="textMuted" align="right">
                {balanceLabel}
              </AppText>
            )}
          </>
        ) : (
          <>
            <FinancialAmount value={advance} align="right" color="info" />
            <AppText variant="caption" color="textMuted" align="right">
              {t('status.advance')}
            </AppText>
          </>
        )}
      </View>
    </PressableScale>
  );
}

/** Customer row: round avatar, receivable balance. */
export function CustomerCard(props: PartyCardProps) {
  return <PartyCard {...props} shape="round" />;
}

/** Supplier row: square avatar, payable balance — visually distinct from customers. */
export function SupplierCard(props: PartyCardProps) {
  return <PartyCard {...props} shape="square" />;
}

export interface LedgerRowProps {
  date: string;
  refNumber: string;
  description: string;
  debit: number;
  credit: number;
  balance: number;
  /** Extra detail revealed when the row is expanded. */
  children?: ReactNode;
  onOpen?: () => void;
  openLabel?: string;
}

/**
 * Mobile ledger entry. Instead of a five-column table, each entry reads as:
 * what happened (left) → its debit or credit and the running balance (right).
 */
export function LedgerRow({ date, refNumber, description, debit, credit, balance, children, onOpen, openLabel }: LedgerRowProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const isDebit = debit > 0;
  const amount = isDebit ? debit : credit;
  const expandable = !!children || !!onOpen;
  return (
    <View>
      <PressableScale
        disabled={!expandable}
        pressedScale={0.995}
        onPress={() => setOpen((v) => !v)}
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${date}, ${refNumber}, ${description}`}
        style={styles.ledger}>
        <View style={styles.rowBody}>
          <AppText variant="title" tabular numberOfLines={1}>
            {refNumber}
          </AppText>
          <AppText variant="caption" color="textMuted" tabular numberOfLines={1}>
            {date} · {description}
          </AppText>
        </View>
        <View style={styles.rowTrailing}>
          {amount > 0 ? (
            <View style={styles.ledgerAmount}>
              <AppText variant="overline" color={isDebit ? 'textMuted' : 'success'}>
                {isDebit ? t('totals.debit') : t('totals.credit')}
              </AppText>
              <FinancialAmount value={amount} showCurrency={false} color={isDebit ? 'textPrimary' : 'success'} />
            </View>
          ) : null}
          <AppText variant="caption" color="textMuted" tabular align="right">
            {t('totals.balance')}{' '}
            <FinancialAmount value={balance} variant="captionMedium" showCurrency={false} color="textSecondary" />
          </AppText>
        </View>
        {expandable ? (
          <ChevronDown size={16} color={colors.textDisabled} strokeWidth={2} style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }} />
        ) : null}
      </PressableScale>
      {open && expandable ? (
        <Animated.View entering={FadeIn.duration(160)} style={styles.ledgerDetail}>
          {children}
          {onOpen ? (
            <PressableScale onPress={onOpen} hitSlop={8} style={{ alignSelf: 'flex-start', paddingVertical: spacing.xs }}>
              <AppText variant="labelStrong" color="primary">
                {openLabel ?? t('actions.view')}
              </AppText>
            </PressableScale>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
}

export interface SettingsRowProps {
  label: string;
  description?: string;
  icon?: LucideIcon;
  /** Current value shown before the chevron. */
  value?: string;
  /** Renders a switch instead of navigation. */
  toggle?: { value: boolean; onChange: (v: boolean) => void };
  right?: ReactNode;
  destructive?: boolean;
  onPress?: () => void;
}

export function SettingsRow({ label, description, icon: Icon, value, toggle, right, destructive, onPress }: SettingsRowProps) {
  const body = (
    <>
      {Icon ? <IconTile icon={Icon} size={36} tone={destructive ? 'danger' : 'neutral'} /> : null}
      <View style={styles.rowBody}>
        <AppText variant="bodyMedium" color={destructive ? 'danger' : 'textPrimary'} numberOfLines={1}>
          {label}
        </AppText>
        {description ? (
          <AppText variant="caption" color="textMuted" numberOfLines={2}>
            {description}
          </AppText>
        ) : null}
      </View>
      {value ? (
        <AppText variant="label" color="textSecondary" numberOfLines={1} style={{ maxWidth: '40%' }}>
          {value}
        </AppText>
      ) : null}
      {right}
      {toggle ? <AppSwitch value={toggle.value} onValueChange={toggle.onChange} label={label} /> : onPress ? <Chevron /> : null}
    </>
  );
  if (toggle || !onPress) return <View style={[styles.row, styles.settingsRow]}>{body}</View>;
  return (
    <PressableScale onPress={onPress} pressedScale={0.99} accessibilityLabel={label} style={[styles.row, styles.settingsRow]}>
      {body}
    </PressableScale>
  );
}

/** Permission line: name, plain-language description, switch. */
export function PermissionToggle({
  label,
  description,
  value,
  onChange,
  locked,
}: {
  label: string;
  description?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  /** Owner permissions cannot be changed. */
  locked?: boolean;
}) {
  return (
    <View style={[styles.row, styles.settingsRow]}>
      <View style={styles.rowBody}>
        <AppText variant="bodyMedium">{label}</AppText>
        {description ? (
          <AppText variant="caption" color="textMuted">
            {description}
          </AppText>
        ) : null}
      </View>
      <AppSwitch value={value} onValueChange={onChange} label={label} disabled={locked} />
    </View>
  );
}

export interface NotificationCardProps {
  title: string;
  body: string;
  time: string;
  icon: LucideIcon;
  tone?: 'brand' | 'neutral' | 'warning' | 'danger' | 'info';
  unread?: boolean;
  onPress?: () => void;
}

export function NotificationCard({ title, body, time, icon, tone = 'neutral', unread, onPress }: NotificationCardProps) {
  return (
    <PressableScale
      onPress={onPress}
      pressedScale={0.99}
      accessibilityLabel={`${unread ? 'Unread. ' : ''}${title}. ${body}`}
      style={[styles.row, { alignItems: 'flex-start' }, unread && { backgroundColor: colors.mintSoft }]}>
      <IconTile icon={icon} tone={tone} />
      <View style={styles.rowBody}>
        <View style={styles.notifTop}>
          <AppText variant="title" numberOfLines={1} style={{ flex: 1 }}>
            {title}
          </AppText>
          <AppText variant="caption" color="textMuted" tabular>
            {time}
          </AppText>
        </View>
        <AppText variant="label" weight="regular" color="textSecondary" numberOfLines={2}>
          {body}
        </AppText>
      </View>
      {unread ? <View style={styles.unreadDot} /> : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  group: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 64,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  settingsRow: { minHeight: 56, paddingVertical: spacing.sm + 2 },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowTrailing: { alignItems: 'flex-end', gap: 3, maxWidth: '46%' },
  overdue: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  gridCard: {
    flex: 1,
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  gridThumb: { alignItems: 'center', paddingVertical: spacing.sm, borderRadius: radius.md, backgroundColor: colors.background },
  gridFoot: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cartCount: {
    position: 'absolute',
    top: -6,
    right: -6,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ledger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 60,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  ledgerAmount: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  ledgerDetail: {
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.background,
  },
  notifTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary, marginTop: 6 },
});
