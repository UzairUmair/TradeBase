import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText, BottomSheet } from '@/components/ui';
import { readRecoveredBillingAction } from '@/sync/recoveredBillingAction';

type Action = NonNullable<Awaited<ReturnType<typeof readRecoveredBillingAction>>>;
type Confirmation = Awaited<ReturnType<Extract<Action, { state: 'confirmation_required' }>['prepare']>>;

export function RecoveredBillingAction({ businessId, disabled }: { businessId: string; disabled: boolean }) {
  const { t } = useTranslation('account');
  const [action, setAction] = useState<Action | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<'billingRecoveryFailed' | 'billingRecoveryCloudChanged' | null>(null);
  const controller = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  useEffect(() => {
    const scope = new AbortController();
    controller.current = scope;
    void readRecoveredBillingAction(businessId).then(value => {
      if (!scope.signal.aborted) setAction(value);
    }).catch(() => {
      if (!scope.signal.aborted) setFailed('billingRecoveryFailed');
    });
    return () => scope.abort();
  }, [businessId]);

  const run = async (task: (signal: AbortSignal) => Promise<void>) => {
    const scope = controller.current;
    if (disabled || !scope || scope.signal.aborted || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    try {
      await task(scope.signal);
      const next = await readRecoveredBillingAction(businessId);
      if (!scope.signal.aborted) setAction(next);
    } catch (error) {
      if (!scope.signal.aborted) {
        setFailed(error instanceof Error && 'code' in error && error.code === 'recovery_cloud_records_changed'
          ? 'billingRecoveryCloudChanged' : 'billingRecoveryFailed');
        const next = await readRecoveredBillingAction(businessId).catch(() => null);
        if (next && !scope.signal.aborted) setAction(next);
      }
    } finally {
      inFlight.current = false;
      if (!scope.signal.aborted) setBusy(false);
    }
  };
  if (!action) return null;
  return <>
    <AppButton variant="secondary" label={t(action.state === 'pending' ? 'billingRecoveryResume' : 'billingRecoveryUsePhone')}
      disabled={disabled || !!confirmation} loading={busy && !confirmation} onPress={() => void run(async signal => {
        if (action.state === 'pending') await action.resume(signal);
        else {
          const prepared = await action.prepare(signal);
          if (!signal.aborted) setConfirmation(prepared);
        }
      })} />
    {failed ? <AppText accessibilityRole="alert" color="warning">{t(failed)}</AppText> : null}
    <BottomSheet visible={!!confirmation} title={t('billingRecoveryUsePhone')}
      onClose={() => { if (!inFlight.current) setConfirmation(null); }}>
      <AppText color="textSecondary">{t('billingRecoveryExplanation')}</AppText>
      <AppButton label={t('billingRecoveryConfirm')} loading={busy} disabled={disabled || !confirmation}
        onPress={() => void run(async signal => {
          if (!confirmation) return;
          setConfirmation(null);
          await confirmation.confirm(signal);
        })} />
      <AppButton label={t('cancelLifecycle')} variant="ghost" disabled={busy} onPress={() => setConfirmation(null)} />
    </BottomSheet>
  </>;
}
