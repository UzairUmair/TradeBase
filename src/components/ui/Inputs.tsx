import type { LucideIcon } from 'lucide-react-native';
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, Minus, Plus, Search, X } from 'lucide-react-native';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withTiming, interpolateColor } from 'react-native-reanimated';

import { useAppStore, useIsRTL } from '@/stores/appStore';
import { colors, fonts, motion, radius, sizes, spacing } from '@/theme';
import type { ISODate } from '@/types';
import { formatDate, formatNumber, parseAmount, parseISO, toISO } from '@/utils/format';
import { todayLocal } from '@/utils/localDate';
import { haptics } from '@/utils/haptics';

import { AppText } from './AppText';
import { BottomSheet } from './Overlays';
import { fieldAccess } from './fieldAccess';
import { AppButton, IconButton, PressableScale } from './Pressables';

interface FieldShellProps {
  label?: string;
  required?: boolean;
  error?: string;
  helper?: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** Label above, control, then error or helper text below. */
export function FieldShell({ label, required, error, helper, children, style }: FieldShellProps) {
  return (
    <View style={[{ gap: 6 }, style]}>
      {label ? (
        <AppText variant="label" color="textSecondary">
          {label}
          {required ? <AppText variant="label" color="danger">{' *'}</AppText> : null}
        </AppText>
      ) : null}
      {children}
      {error ? (
        <AppText variant="caption" color="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : helper ? (
        <AppText variant="caption" color="textMuted">
          {helper}
        </AppText>
      ) : null}
    </View>
  );
}

export interface AppTextInputProps extends Omit<TextInputProps, 'style'> {
  label?: string;
  required?: boolean;
  error?: string;
  helper?: string;
  icon?: LucideIcon;
  compactLabel?: boolean;
  /** Fixed text before the value, e.g. "PKR" or "+92". */
  prefix?: string;
  suffix?: string;
  right?: ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  ref?: React.ComponentProps<typeof TextInput>['ref'];
}

export function AppTextInput({
  label,
  required,
  error,
  helper,
  compactLabel,
  icon: Icon,
  prefix,
  suffix,
  right,
  containerStyle,
  multiline,
  editable = true,
  onFocus,
  onBlur,
  ref,
  ...rest
}: AppTextInputProps) {
  const [focused, setFocused] = useState(false);
  const isUrdu = useAppStore((s) => s.language === 'ur');
  const state = useSharedValue(0);
  const shake = useSharedValue(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    state.value = withTiming(error ? 2 : focused ? 1 : 0, {duration: reduced ? 0 : 190});
  }, [state,error,focused,reduced]);
  useEffect(() => {
    if (error && !reduced) shake.value = withSequence(withTiming(-3,{duration:55}),withTiming(3,{duration:70}),withTiming(0,{duration:55}));
  }, [error,shake,reduced]);
  const fieldMotion = useAnimatedStyle(() => ({
    borderColor: interpolateColor(state.value,[0,1,2],[colors.borderStrong,colors.primary,colors.danger]),
    transform: [{translateX:shake.value}],
  }));
  const access = fieldAccess({ ...rest, editable, label, error, helper });
  return (
    <FieldShell label={compactLabel ? undefined : label} required={required} error={error} helper={helper} style={containerStyle}>
      <Animated.View
        style={[
          styles.input, fieldMotion,
          multiline && styles.inputMultiline,
          focused && styles.inputFocused,
          !!error && styles.inputError,
          access.locked && styles.inputDisabled,
        ]}>
        {Icon ? <Icon size={18} color={focused ? colors.primary : colors.textMuted} strokeWidth={2} /> : null}
        {prefix ? (
          <AppText variant="bodyMedium" color="textMuted">
            {prefix}
          </AppText>
        ) : null}
        <TextInput
          ref={ref}
          placeholder={compactLabel ? label : undefined}
          placeholderTextColor={colors.textMuted}
          selectionColor={colors.primary}
          multiline={multiline}
          maxFontSizeMultiplier={2}
          {...rest}
          {...access.props}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[
            styles.inputText,
            { fontFamily: isUrdu ? fonts.urduRegular : fonts.regular, textAlign: isUrdu ? 'right' : 'left', writingDirection: isUrdu ? 'rtl' : 'ltr' },
            multiline && { minHeight: 76, textAlignVertical: 'top', paddingTop: spacing.md },
          ]}
        />
        {suffix ? (
          <AppText variant="label" color="textMuted">
            {suffix}
          </AppText>
        ) : null}
        {right}
      </Animated.View>
    </FieldShell>
  );
}

export interface CurrencyInputProps extends Omit<AppTextInputProps, 'value' | 'onChangeText' | 'keyboardType'> {
  value: number;
  onChangeValue: (value: number) => void;
  currency?: string;
  /** Larger figure for the primary amount on payment screens. */
  large?: boolean;
}

/** Numeric money field: groups thousands as you type and reports a number. */
export function CurrencyInput({ value, onChangeValue, currency = 'PKR', large, ...rest }: CurrencyInputProps) {
  const [text, setText] = useState(value ? formatNumber(value) : '');
  const [previousValue, setPreviousValue] = useState(value);
  if (value !== previousValue) {
    setPreviousValue(value);
    if (parseAmount(text) !== value) setText(value ? formatNumber(value) : '');
  }
  return (
    <AppTextInput
      {...rest}
      prefix={currency}
      keyboardType="numeric"
      inputMode="numeric"
      placeholder="0"
      value={text}
      onChangeText={(raw) => {
        const n = parseAmount(raw);
        setText(raw.trim() === '' ? '' : formatNumber(n));
        onChangeValue(n);
      }}
      containerStyle={[large && { gap: spacing.sm }, rest.containerStyle]}
    />
  );
}

export interface QuantityStepperProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  size?: 'sm' | 'md';
  disabled?: boolean;
}

export function QuantityStepper({ value, onChange, min = 0, max = 99999, step = 1, size = 'md', disabled }: QuantityStepperProps) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const bump = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: bump.value }] }));
  const set = (next: number) => {
    const clamped = Math.max(min, Math.min(max, next));
    if (clamped === value) {
      haptics.warning();
      return;
    }
    haptics.select();
    if (!reduced) {
      bump.set(1.18);
      bump.set(withTiming(1, { duration: motion.fast }));
    }
    onChange(clamped);
  };
  const h = size === 'sm' ? 36 : 44;
  return (
    <View
      accessibilityRole="adjustable"
      accessibilityValue={{ min, max, now: value }}
      style={[styles.stepper, { height: h, opacity: disabled ? 0.45 : 1 }]}>
      <PressableScale
        disabled={disabled || value <= min}
        onPress={() => set(value - step)}
        accessibilityLabel={t('actions.decrease')}
        hitSlop={6}
        style={[styles.stepBtn, { width: h, height: h }, value <= min && { opacity: 0.35 }]}>
        <Minus size={16} color={colors.textPrimary} strokeWidth={2.4} />
      </PressableScale>
      <Animated.View style={[{ minWidth: size === 'sm' ? 28 : 36, alignItems: 'center' }, animated]}>
        <AppText variant="amountSm" align="center">
          {value}
        </AppText>
      </Animated.View>
      <PressableScale
        disabled={disabled || value >= max}
        onPress={() => set(value + step)}
        accessibilityLabel={t('actions.increase')}
        hitSlop={6}
        style={[styles.stepBtn, { width: h, height: h }, value >= max && { opacity: 0.35 }]}>
        <Plus size={16} color={colors.textPrimary} strokeWidth={2.4} />
      </PressableScale>
    </View>
  );
}

export interface SearchBarProps extends Omit<TextInputProps, 'style' | 'value' | 'onChangeText'> {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  right?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function SearchBar({ value, onChangeText, placeholder, right, style, ...rest }: SearchBarProps) {
  const { t } = useTranslation();
  const [focused, setFocused] = useState(false);
  const isUrdu = useAppStore((s) => s.language === 'ur');
  const access = fieldAccess({ ...rest, placeholder: placeholder ?? t('actions.search') });
  return (
    <View style={[styles.search, access.locked && styles.inputDisabled, focused && styles.inputFocused, style]}>
      <Search size={18} color={colors.textMuted} strokeWidth={2} />
      <TextInput
        accessibilityRole="search"
        placeholder={placeholder ?? t('actions.search')}
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.primary}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        maxFontSizeMultiplier={1.3}
        {...rest}
        {...access.props}
        value={value}
        onChangeText={onChangeText}
        onFocus={(e) => {
          setFocused(true);
          rest.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          rest.onBlur?.(e);
        }}
        style={[styles.inputText, { fontFamily: isUrdu ? fonts.urduRegular : fonts.regular, textAlign: isUrdu ? 'right' : 'left', writingDirection: isUrdu ? 'rtl' : 'ltr' }]}
      />
      {!access.locked && value.length > 0 ? (
        <IconButton icon={X} label={t('actions.clear')} size={32} iconSize={16} color={colors.textMuted} onPress={() => onChangeText('')} />
      ) : null}
      {right}
    </View>
  );
}

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  icon?: LucideIcon;
  /** Trailing text, e.g. a balance. */
  meta?: string;
}

export interface SelectFieldProps<T extends string = string> {
  label?: string;
  required?: boolean;
  error?: string;
  helper?: string;
  placeholder?: string;
  value: T | null | undefined;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  icon?: LucideIcon;
  /** Adds a search box to the option sheet. */
  searchable?: boolean;
  sheetTitle?: string;
  disabled?: boolean;
  /** Rendered under the options, e.g. an "Add new" action. */
  sheetFooter?: ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
}

/** Field that opens its options in a bottom sheet (no native dropdowns). */
export function SelectField<T extends string = string>({
  label,
  required,
  error,
  helper,
  placeholder,
  value,
  options,
  onChange,
  icon: Icon,
  searchable,
  sheetTitle,
  disabled,
  sheetFooter,
  containerStyle,
}: SelectFieldProps<T>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const selected = options.find((o) => o.value === value);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => `${o.label} ${o.description ?? ''}`.toLowerCase().includes(q)) : options;
  }, [options, query]);
  return (
    <FieldShell label={label} required={required} error={error} helper={helper} style={containerStyle}>
      <PressableScale
        disabled={disabled}
        pressedScale={0.99}
        onPress={() => setOpen(true)}
        accessibilityLabel={`${label ?? ''} ${selected?.label ?? placeholder ?? t('actions.select')}`}
        accessibilityHint={t('actions.change')}
        style={[styles.input, !!error && styles.inputError, disabled && styles.inputDisabled]}>
        {Icon ? <Icon size={18} color={colors.textMuted} strokeWidth={2} /> : null}
        <View style={{ flex: 1 }}>
          <AppText variant="body" color={selected ? 'textPrimary' : 'textMuted'}>
            {selected?.label ?? placeholder ?? t('actions.select')}
          </AppText>
        </View>
        <ChevronDown size={18} color={colors.textMuted} strokeWidth={2} />
      </PressableScale>
      <BottomSheet
        visible={open}
        onClose={() => setOpen(false)}
        title={sheetTitle ?? label ?? t('actions.select')}
        flush
        footer={sheetFooter}>
        {searchable ? (
          <SearchBar value={query} onChangeText={setQuery} style={{ marginHorizontal: spacing.xl, marginBottom: spacing.sm }} />
        ) : null}
        {filtered.map((o) => {
          const active = o.value === value;
          const OIcon = o.icon;
          return (
            <PressableScale
              key={o.value}
              pressedScale={0.99}
              accessibilityState={{ selected: active }}
              onPress={() => {
                haptics.select();
                onChange(o.value);
                setOpen(false);
                setQuery('');
              }}
              style={[styles.option, active && { backgroundColor: colors.mintSoft }]}>
              {OIcon ? <OIcon size={18} color={active ? colors.primary : colors.textSecondary} strokeWidth={2} /> : null}
              <View style={{ flex: 1 }}>
                <AppText variant="bodyMedium">
                  {o.label}
                </AppText>
                {o.description ? (
                  <AppText variant="caption" color="textMuted">
                    {o.description}
                  </AppText>
                ) : null}
              </View>
              {o.meta ? (
                <AppText variant="label" tabular color="textSecondary">
                  {o.meta}
                </AppText>
              ) : null}
              {active ? <Check size={18} color={colors.primary} strokeWidth={2.6} /> : null}
            </PressableScale>
          );
        })}
        {filtered.length === 0 ? (
          <AppText variant="body" color="textMuted" align="center" style={{ padding: spacing['2xl'] }}>
            {t('states.noResultsTitle')}
          </AppText>
        ) : null}
      </BottomSheet>
    </FieldShell>
  );
}

const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** Month grid used by `DateField` and the custom range picker. */
export function CalendarMonth({
  value,
  onSelect,
  min,
  max,
}: {
  value: ISODate;
  onSelect: (date: ISODate) => void;
  min?: ISODate;
  max?: ISODate;
}) {
  const { t } = useTranslation();
  const initial = parseISO(value || todayLocal());
  const [cursor, setCursor] = useState({ y: initial.getFullYear(), m: initial.getMonth() });
  const first = new Date(cursor.y, cursor.m, 1);
  const offset = (first.getDay() + 6) % 7;
  const days = new Date(cursor.y, cursor.m + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(offset).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7 !== 0) cells.push(null);
  const move = (d: number) => {
    const next = new Date(cursor.y, cursor.m + d, 1);
    setCursor({ y: next.getFullYear(), m: next.getMonth() });
  };
  return (
    <View style={{ gap: spacing.sm, direction: 'ltr' }}>
      <View style={styles.calHeader}>
        <IconButton icon={ChevronLeft} label={t('actions.back')} onPress={() => move(-1)} variant="outline" size={40} />
        <AppText variant="title">{formatDate(toISO(first)).slice(3)}</AppText>
        <IconButton icon={ChevronRight} label={t('actions.next')} onPress={() => move(1)} variant="outline" size={40} />
      </View>
      <View style={styles.calRow}>
        {WEEK.map((d, i) => (
          <View key={i} style={styles.calCell}>
            <AppText variant="caption" color="textMuted" align="center">
              {d}
            </AppText>
          </View>
        ))}
      </View>
      {Array.from({ length: cells.length / 7 }, (_, r) => (
        <View key={r} style={styles.calRow}>
          {cells.slice(r * 7, r * 7 + 7).map((day, i) => {
            if (!day) return <View key={i} style={styles.calCell} />;
            const iso = toISO(new Date(cursor.y, cursor.m, day));
            const active = iso === value;
            const today = iso === todayLocal();
            const blocked = (min && iso < min) || (max && iso > max);
            return (
              <PressableScale
                key={i}
                disabled={!!blocked}
                onPress={() => {
                  haptics.select();
                  onSelect(iso);
                }}
                accessibilityLabel={formatDate(iso)}
                accessibilityState={{ selected: active, disabled: !!blocked }}
                style={styles.calCell}>
                <View style={[styles.calDay, active && { backgroundColor: colors.primary }, today && !active && styles.calToday]}>
                  <AppText
                    variant="label"
                    tabular
                    align="center"
                    color={active ? 'onPrimary' : blocked ? 'textDisabled' : 'textPrimary'}
                    weight={active || today ? 'semibold' : 'regular'}>
                    {day}
                  </AppText>
                </View>
              </PressableScale>
            );
          })}
        </View>
      ))}
    </View>
  );
}

export interface DateFieldProps {
  label?: string;
  required?: boolean;
  error?: string;
  helper?: string;
  value: ISODate;
  onChange: (date: ISODate) => void;
  min?: ISODate;
  max?: ISODate;
  /** Compact pill for toolbars instead of a full-height form field. */
  compact?: boolean;
  containerStyle?: StyleProp<ViewStyle>;
}

export function DateField({ label, required, error, helper, value, onChange, min, max, compact, containerStyle }: DateFieldProps) {
  const { t } = useTranslation();
  const dateFormat = useAppStore((s) => s.dateFormat);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  return (
    <FieldShell label={compact ? undefined : label} required={required} error={error} helper={helper} style={containerStyle}>
      <PressableScale
        pressedScale={0.99}
        onPress={() => {
          setDraft(value);
          setOpen(true);
        }}
        accessibilityLabel={`${label ?? t('fields.date')}: ${formatDate(value, dateFormat)}`}
        style={[compact ? styles.pill : styles.input, !!error && styles.inputError]}>
        <Calendar size={compact ? 16 : 18} color={colors.textMuted} strokeWidth={2} />
        <AppText variant={compact ? 'label' : 'body'} tabular style={{ flex: compact ? undefined : 1, flexShrink: 1 }}>
          {formatDate(value, dateFormat)}
        </AppText>
      </PressableScale>
      <BottomSheet
        visible={open}
        onClose={() => setOpen(false)}
        title={label ?? t('fields.date')}
        footer={
          <AppButton
            label={t('actions.done')}
            block
            onPress={() => {
              onChange(draft);
              setOpen(false);
            }}
          />
        }>
        <CalendarMonth value={draft} onSelect={setDraft} min={min} max={max} />
      </BottomSheet>
    </FieldShell>
  );
}

export interface FilterChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  count?: number;
  icon?: LucideIcon;
  /** Shows a chevron: the chip opens a menu rather than toggling. */
  dropdown?: boolean;
  disabled?: boolean;
}

export function FilterChip({ label, selected, onPress, count, icon: Icon, dropdown, disabled }: FilterChipProps) {
  const fg = selected ? colors.onPrimary : colors.textPrimary;
  return (
    <PressableScale
      disabled={disabled}
      onPress={() => {
        haptics.select();
        onPress?.();
      }}
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      accessibilityLabel={count !== undefined ? `${label}, ${count}` : label}
      hitSlop={{ top: 6, bottom: 6 }}
      style={[styles.chip, selected && styles.chipSelected, disabled && { opacity: 0.45 }]}>
      {Icon ? <Icon size={14} color={fg} strokeWidth={2.2} /> : null}
      <AppText variant="label" weight={selected ? 'semibold' : 'medium'} style={{ color: fg, flexShrink: 1 }}>
        {label}
      </AppText>
      {count !== undefined ? (
        <AppText variant="captionMedium" tabular style={{ color: selected ? colors.onPrimaryMuted : colors.textMuted }}>
          {count}
        </AppText>
      ) : null}
      {dropdown ? <ChevronDown size={14} color={fg} strokeWidth={2.2} /> : null}
    </PressableScale>
  );
}

/** Horizontally scrolling chip row that bleeds to the screen edges. */
export function ChipRow({ children, bleed = 0, style }: { children: ReactNode; bleed?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={[{ marginHorizontal: -bleed, flexGrow: 0 }, style]}
      contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: bleed, alignItems: 'center' }}>
      {children}
    </ScrollView>
  );
}

export interface SegmentOption<T extends string = string> {
  value: T;
  label: string;
  count?: number;
}

export interface SegmentedControlProps<T extends string = string> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  style?: StyleProp<ViewStyle>;
}

/** Equal-width segments with a sliding indicator. Best for 2–4 short options. */
export function SegmentedControl<T extends string = string>({ options, value, onChange, size = 'md', style }: SegmentedControlProps<T>) {
  const isRTL = useIsRTL();
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const segment = width > 0 ? (width - 6) / options.length : 0;
  const x = useSharedValue(0);
  useEffect(() => {
    const target = segment * index * (isRTL ? -1 : 1);
    x.set(reduced ? target : withTiming(target, { duration: motion.base, easing: motion.easing }));
  }, [index, segment, isRTL, reduced, x]);
  const indicator = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return (
    <View
      accessibilityRole="tablist"
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={[styles.segmented, style]}>
      {segment > 0 ? <Animated.View style={[styles.segmentIndicator, { width: segment, bottom: 3 }, indicator]} /> : null}
      {options.map((o) => {
        const active = o.value === value;
        return (
          <PressableScale
            key={o.value}
            pressedScale={1}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => {
              if (!active) haptics.select();
              onChange(o.value);
            }}
            style={styles.segment}>
            <AppText variant={size === 'sm' ? 'label' : 'labelStrong'} weight={active ? 'semibold' : 'medium'} color={active ? 'primaryDeep' : 'textSecondary'} align="center">
              {o.label}
              {o.count !== undefined ? ` ${o.count}` : ''}
            </AppText>
          </PressableScale>
        );
      })}
    </View>
  );
}

export function AppSwitch({
  value,
  onValueChange,
  label,
  disabled,
}: {
  value: boolean;
  onValueChange: (value: boolean) => void;
  /** Accessible name. */
  label: string;
  disabled?: boolean;
}) {
  const isRTL = useIsRTL();
  const reduced = useReducedMotion();
  const p = useSharedValue(value ? 1 : 0);
  useEffect(() => {
    p.set(reduced ? (value ? 1 : 0) : withTiming(value ? 1 : 0, { duration: motion.fast, easing: motion.easing }));
  }, [value, reduced, p]);
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: p.value * 20 * (isRTL ? -1 : 1) }] }));
  return (
    <PressableScale
      pressedScale={1}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      hitSlop={10}
      onPress={() => {
        haptics.select();
        onValueChange(!value);
      }}
      style={[styles.switch, { backgroundColor: value ? colors.primary : colors.borderStrong }, disabled && { opacity: 0.45 }]}>
      <Animated.View style={[styles.knob, knob]} />
    </PressableScale>
  );
}

/** Single- or multi-choice row with a radio / checkbox indicator. */
export function OptionRow({
  label,
  description,
  selected,
  onPress,
  kind = 'radio',
  icon: Icon,
  right,
  boxed,
  disabled,
}: {
  label: string;
  description?: string;
  selected: boolean;
  onPress: () => void;
  kind?: 'radio' | 'checkbox';
  icon?: LucideIcon;
  right?: ReactNode;
  /** Draw as a bordered tile (payment methods, templates). */
  boxed?: boolean;
  disabled?: boolean;
}) {
  return (
    <PressableScale
      pressedScale={0.99}
      disabled={disabled}
      accessibilityRole={kind}
      accessibilityState={{ checked: selected, disabled: !!disabled }}
      onPress={() => {
        haptics.select();
        onPress();
      }}
      style={[styles.optionRow, boxed && styles.optionBoxed, boxed && selected && styles.optionBoxedOn, disabled && { opacity: 0.45 }]}>
      {Icon ? <Icon size={20} color={selected ? colors.primary : colors.textSecondary} strokeWidth={2} /> : null}
      <View style={{ flex: 1 }}>
        <AppText variant="bodyMedium">{label}</AppText>
        {description ? (
          <AppText variant="caption" color="textMuted">
            {description}
          </AppText>
        ) : null}
      </View>
      {right}
      <View style={[kind === 'radio' ? styles.radio : styles.checkbox, selected && styles.checkOn]}>
        {selected ? kind === 'radio' ? <View style={styles.radioDot} /> : <Check size={14} color={colors.onPrimary} strokeWidth={3} /> : null}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  input: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: sizes.input,
    paddingHorizontal: spacing.md + 2,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  inputMultiline: { alignItems: 'flex-start', paddingVertical: 2 },
  inputFocused: { borderColor: colors.primary, backgroundColor: colors.mintSoft },
  inputError: { borderColor: colors.danger },
  inputDisabled: { backgroundColor: colors.surfaceAlt, opacity: 0.7 },
  inputText: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    color: colors.textPrimary,
    paddingVertical: 0,
    minHeight: sizes.input - 4,
    // RN Web draws its own focus outline; the container shows focus instead.
    outlineWidth: 0,
  } as object,
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  stepBtn: { alignItems: 'center', justifyContent: 'center' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: sizes.touch,
    paddingStart: spacing.md + 2,
    paddingEnd: spacing.xs,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 52,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: sizes.touch,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignSelf: 'flex-start',
  },
  calHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  calRow: { flexDirection: 'row' },
  calCell: { flex: 1, height: 44, alignItems: 'center', justifyContent: 'center' },
  calDay: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  calToday: { borderWidth: 1, borderColor: colors.primary },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipSelected: { backgroundColor: colors.primaryDeep, borderColor: colors.primaryDeep },
  segmented: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceAlt,
  },
  segmentIndicator: {
    position: 'absolute',
    top: 3,
    start: 3,
    borderRadius: radius.md - 3,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  segment: { flex: 1, minHeight: sizes.touch, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs },
  switch: { width: 48, height: 28, borderRadius: 14, padding: 3, justifyContent: 'center' },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.surface },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingVertical: spacing.sm },
  optionBoxed: {
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  optionBoxedOn: { borderColor: colors.primary, backgroundColor: colors.mintSoft },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { borderColor: colors.primary, backgroundColor: colors.primary },
  radioDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.onPrimary },
});
