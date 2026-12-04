import type { LucideIcon } from 'lucide-react-native';
import { Check, CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react-native';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  FadeInUp,
  FadeOutUp,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useUIStore, type ToastItem, type ToastTone } from '@/stores/uiStore';
import { colors, motion, radius, shadows, spacing, type ColorToken } from '@/theme';
import { haptics } from '@/utils/haptics';

import { AppText } from './AppText';
import { AppButton, IconButton, PressableScale } from './Pressables';
import { IconTile } from './Surfaces';

const EXIT_MS = 200;

/** Keeps a modal mounted long enough to play its exit animation. */
function usePresence(visible: boolean) {
  const [mounted, setMounted] = useState(visible);
  const [previous, setPrevious] = useState(visible);
  if (visible !== previous) {
    setPrevious(visible);
    if (visible) setMounted(true);
  }
  useEffect(() => {
    if (visible) return;
    const t = setTimeout(() => setMounted(false), EXIT_MS);
    return () => clearTimeout(t);
  }, [visible]);
  // Visibility is authoritative; delayed exit state must never hide an open
  // sheet/dialog when its presence state falls behind a reopen.
  return visible || mounted;
}

export interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children?: ReactNode;
  /** Pinned below the scroll area (primary actions). */
  footer?: ReactNode;
  /** Wrap children in a ScrollView. Disable when the child is itself a list. */
  scroll?: boolean;
  /** Fraction of the window the sheet may occupy. */
  maxHeight?: number;
  /** Remove the default horizontal padding (for edge-to-edge rows). */
  flush?: boolean;
  headerRight?: ReactNode;
}

/**
 * Modal sheet with spring entrance, scrim, drag-to-dismiss on the handle and
 * Android back support. Centres at a readable width on tablets.
 */
export function BottomSheet({
  visible,
  onClose,
  title,
  subtitle,
  children,
  footer,
  scroll = true,
  maxHeight = 0.9,
  flush,
  headerRight,
}: BottomSheetProps) {
  const { t } = useTranslation();
  const { height, width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const mounted = usePresence(visible);
  const progress = useSharedValue(0);
  const drag = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      drag.set(0);
      progress.set(reduced ? withTiming(1, { duration: motion.fast }) : withSpring(1, motion.spring));
    } else {
      progress.set(withTiming(0, { duration: EXIT_MS, easing: motion.easing }));
    }
  }, [visible, progress, drag, reduced]);

  const pan = useMemo(
    () => PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_, g) => {
        drag.set(Math.max(0, g.dy));
      },
      onPanResponderRelease: (_, g) => {
        if (g.dy > 110 || g.vy > 0.9) onClose();
        else drag.set(withSpring(0, motion.spring));
      },
      onPanResponderTerminate: () => {
        drag.set(withSpring(0, motion.spring));
      },
    }),
    [onClose, drag],
  );

  const scrim = useAnimatedStyle(() => ({ opacity: progress.value }));
  const sheet = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.value) * height * 0.6 + drag.value }],
    opacity: Math.min(1, progress.value * 3),
  }));

  if (!mounted) return null;
  const pad = flush ? 0 : spacing.xl;
  const body = <View style={{ paddingHorizontal: pad, paddingBottom: spacing.lg }}>{children}</View>;

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.fill}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, scrim]}>
          <Pressable
            style={styles.fill}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel={t('actions.close')}
          />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          style={[
            styles.sheet,
            shadows.lg,
            { maxHeight: height * maxHeight, paddingBottom: Math.max(insets.bottom, spacing.lg) },
            width >= 768 && styles.sheetTablet,
            sheet,
          ]}>
          <View {...pan.panHandlers} style={styles.grabArea}>
            <View style={styles.handle} />
            {title ? (
              <View style={styles.sheetHeader}>
                <View style={{ flex: 1 }}>
                  <AppText variant="h3" accessibilityRole="header">
                    {title}
                  </AppText>
                  {subtitle ? (
                    <AppText variant="label" weight="regular" color="textSecondary" style={{ marginTop: 2 }}>
                      {subtitle}
                    </AppText>
                  ) : null}
                </View>
                {headerRight}
                <IconButton icon={X} label={t('actions.close')} onPress={onClose} size={36} iconSize={18} variant="tonal" color={colors.textSecondary} style={{ backgroundColor: colors.surfaceAlt }} />
              </View>
            ) : null}
          </View>
          {scroll ? (
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} bounces={false}>
              {body}
            </ScrollView>
          ) : (
            <View style={{ flexShrink: 1, paddingHorizontal: pad }}>{children}</View>
          )}
          {footer ? <View style={styles.sheetFooter}>{footer}</View> : null}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export interface ActionSheetItem {
  key: string;
  label: string;
  description?: string;
  icon?: LucideIcon;
  destructive?: boolean;
  disabled?: boolean;
  /** Shows a check on the trailing edge (single-choice menus). */
  selected?: boolean;
  onPress: () => void;
}

/** Sheet of actions or choices — the mobile replacement for dropdown and overflow menus. */
export function ActionSheet({
  visible,
  onClose,
  title,
  subtitle,
  items,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  items: ActionSheetItem[];
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose} title={title} subtitle={subtitle} flush>
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <PressableScale
            key={item.key}
            disabled={item.disabled}
            pressedScale={0.99}
            accessibilityState={{ selected: !!item.selected, disabled: !!item.disabled }}
            onPress={() => {
              haptics.select();
              onClose();
              item.onPress();
            }}
            style={[styles.actionRow, item.disabled && { opacity: 0.4 }]}>
            {Icon ? <IconTile icon={Icon} size={36} tone={item.destructive ? 'danger' : 'neutral'} /> : null}
            <View style={{ flex: 1 }}>
              <AppText variant="bodyMedium" color={item.destructive ? 'danger' : 'textPrimary'}>
                {item.label}
              </AppText>
              {item.description ? (
                <AppText variant="caption" color="textMuted">
                  {item.description}
                </AppText>
              ) : null}
            </View>
            {item.selected ? <Check size={18} color={colors.primary} strokeWidth={2.6} /> : null}
          </PressableScale>
        );
      })}
    </BottomSheet>
  );
}

export interface ConfirmationDialogProps {
  visible: boolean;
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Styles the confirm action as destructive. */
  destructive?: boolean;
  icon?: LucideIcon;
  /** Extra content between the message and the buttons (e.g. an impact summary). */
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmationDialog({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel,
  destructive,
  icon,
  children,
  onConfirm,
  onCancel,
}: ConfirmationDialogProps) {
  const { t } = useTranslation();
  const mounted = usePresence(visible);
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(withTiming(visible ? 1 : 0, { duration: visible ? motion.fast : EXIT_MS, easing: motion.easing }));
  }, [visible, progress]);
  const scrim = useAnimatedStyle(() => ({ opacity: progress.value }));
  const card = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: 0.96 + 0.04 * progress.value }],
  }));
  if (!mounted) return null;
  const Icon = icon ?? (destructive ? TriangleAlert : Info);
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={onCancel}>
      <View style={styles.dialogWrap}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, scrim]}>
          <Pressable style={styles.fill} onPress={onCancel} accessibilityLabel={t('actions.cancel')} />
        </Animated.View>
        <Animated.View accessibilityRole="alert" accessibilityViewIsModal style={[styles.dialog, shadows.lg, card]}>
          <IconTile icon={Icon} tone={destructive ? 'danger' : 'brand'} size={44} />
          <View style={{ gap: spacing.xs }}>
            <AppText variant="h3">{title}</AppText>
            {message ? (
              <AppText variant="body" color="textSecondary">
                {message}
              </AppText>
            ) : null}
          </View>
          {children}
          <View style={styles.dialogActions}>
            <AppButton label={cancelLabel ?? t('actions.cancel')} variant="secondary" onPress={onCancel} style={{ flex: 1 }} />
            <AppButton
              label={confirmLabel ?? t('actions.confirm')}
              variant={destructive ? 'danger' : 'primary'}
              onPress={() => {
                if (destructive) haptics.warning();
                onConfirm();
              }}
              style={{ flex: 1 }}
            />
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const TOAST: Record<ToastTone, { icon: LucideIcon; fg: ColorToken }> = {
  success: { icon: CircleCheck, fg: 'secondary' },
  info: { icon: Info, fg: 'onPrimary' },
  warning: { icon: TriangleAlert, fg: 'warningBorder' },
  error: { icon: CircleAlert, fg: 'dangerBorder' },
};

function ToastCard({ item }: { item: ToastItem }) {
  const { t } = useTranslation();
  const dismiss = useUIStore((s) => s.dismissToast);
  useEffect(() => {
    if (item.tone === 'success') haptics.success();
    else if (item.tone === 'error') haptics.error();
    const timer = setTimeout(() => dismiss(item.id), item.message ? 4200 : 3000);
    return () => clearTimeout(timer);
  }, [item, dismiss]);
  const meta = TOAST[item.tone];
  const Icon = meta.icon;
  return (
    <Animated.View entering={FadeInUp.duration(200)} exiting={FadeOutUp.duration(160)}>
      <Pressable
        onPress={() => dismiss(item.id)}
        accessibilityRole="alert"
        accessibilityLabel={`${item.title}${item.message ? `. ${item.message}` : ''}`}
        style={[styles.toast, shadows.md]}>
        <Icon size={18} color={colors[meta.fg]} strokeWidth={2.2} style={{ marginTop: 1 }} />
        <View style={{ flex: 1, gap: 1 }}>
          <AppText variant="labelStrong" color="onPrimary">
            {item.title}
          </AppText>
          {item.message ? (
            <AppText variant="caption" color="onPrimaryMuted">
              {item.message}
            </AppText>
          ) : null}
        </View>
        {item.simulated ? (
          <View style={styles.toastTag}>
            <AppText variant="overline" color="onPrimaryMuted">
              {t('simulated')}
            </AppText>
          </View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

/** Mounted once at the root; renders whatever `toast.*` pushes. */
export function ToastHost() {
  const toasts = useUIStore((s) => s.toasts);
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={[styles.toastHost, { top: insets.top + spacing.sm }]}>
      {toasts.map((item) => (
        <ToastCard key={item.id} item={item} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scrim: { backgroundColor: colors.overlay },
  sheet: {
    marginTop: 'auto',
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    width: '100%',
  },
  sheetTablet: {
    maxWidth: 560,
    alignSelf: 'center',
    marginBottom: spacing['3xl'],
    borderRadius: radius.sheet,
  },
  grabArea: { paddingTop: spacing.sm },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: colors.borderStrong },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  sheetFooter: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
    gap: spacing.sm,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 56,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
  },
  dialogWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing['2xl'] },
  dialog: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing['2xl'],
    gap: spacing.lg,
  },
  dialogActions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.xs },
  toastHost: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    alignItems: 'center',
    gap: spacing.sm,
    zIndex: 100,
  },
  toast: {
    flexDirection: 'row',
    gap: spacing.md,
    alignItems: 'flex-start',
    backgroundColor: colors.textPrimary,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    minWidth: 240,
    maxWidth: 480,
  },
  toastTag: {
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    borderRadius: radius.xs,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
});
