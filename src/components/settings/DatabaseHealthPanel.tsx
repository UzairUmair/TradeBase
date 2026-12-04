import { useCallback, useEffect, useRef, useState } from 'react';
import { AppButton, AppText, Card } from '@/components/ui';
import { inReadTransaction } from '@/database/client';
import { checkDatabaseIntegrity, type IntegrityReport } from '@/database/integrity';
import { useData } from '@/hooks/useData';

export function DatabaseHealthPanel() {
  const { business } = useData();
  const [result, setResult] = useState<{ report: IntegrityReport; checkedAt: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const scanning = useRef(false);

  const scan = useCallback(() => {
    if (scanning.current) return;
    scanning.current = true;
    return inReadTransaction(checkDatabaseIntegrity).then(report => {
      if (mounted.current) setResult({ report, checkedAt: new Date().toLocaleString() });
    }).catch(() => {
      // A global database error may contain another business's record details.
      if (mounted.current) setError('The database health scan could not finish. Health is unknown. Retry the scan; if it keeps failing, seek support before making data corrections.');
    }).finally(() => {
      scanning.current = false;
      if (mounted.current) setLoading(false);
    });
  }, []);

  useEffect(() => {
    mounted.current = true;
    void scan();
    return () => { mounted.current = false; };
  }, [scan]);

  const report = result?.report;
  const selectedIssues = report?.issues.filter(issue => issue.businessId === business.id) ?? [];
  const otherIssueCount = (report?.issues.length ?? 0) - selectedIssues.length;

  return <>
    <Card tone="info">
      <AppText variant="title">Read-only workspace scan</AppText>
      <AppText>This checks the shared SQLite database and accounting and stock consistency across all businesses in this workspace. Counts below cover the entire workspace.</AppText>
      <AppText>Issue details are shown only for the selected business, {business.name}. Other businesses are summarized by count only. SQLite, foreign-key, journal and stock checks provide global results without record details.</AppText>
      <AppText>This screen does not repair or change records. A passed scan covers these checks at the time shown; it does not certify every transaction or replace reconciliation and backups.</AppText>
    </Card>
    <AppButton label={loading ? 'Scanning database…' : 'Refresh health check'} loading={loading} disabled={loading} onPress={() => {
      if (scanning.current) return;
      setLoading(true); setError(''); setResult(null);
      void scan();
    }} />
    {loading && <AppText accessibilityLiveRegion="polite">Scanning the workspace. Large databases may take longer.</AppText>}
    {!!error && <AppText color="danger" accessibilityLiveRegion="polite">{error}</AppText>}
    {report && <>
      <Card tone={report.ok ? 'mint' : 'warning'}>
        <AppText variant="title" accessibilityLiveRegion="polite">{report.ok ? 'Workspace checks passed' : 'Workspace needs review'}</AppText>
        <AppText>Last completed scan: {result.checkedAt}</AppText>
        <AppText>SQLite integrity: {report.sqlite === 'ok' ? 'Passed' : report.sqlite === 'unavailable' ? 'Unavailable' : 'Failed'}</AppText>
        <AppText>Foreign-key violations: {report.foreignKeyViolations}</AppText>
        <AppText>Unbalanced journals: {report.unbalancedJournals}</AppText>
        <AppText>Stock balance mismatches: {report.stockBalanceMismatches}</AppText>
        <AppText>Additional consistency issues: {report.issues.length}</AppText>
        <AppText>Additional issues for {business.name}: {selectedIssues.length}</AppText>
        <AppText>Additional issues outside the selected business: {otherIssueCount}</AppText>
        <AppText>These categories may overlap; counts are not a total of unique affected records.</AppText>
      </Card>
      <AppText variant="title">Issue details · {business.name}</AppText>
      {!selectedIssues.length && <AppText>No business-tagged issues were reported for this business. Global failures may still require investigation even when this list is empty.</AppText>}
      {selectedIssues.map((issue, index) => <Card key={`${issue.code}:${issue.recordId}:${index}`} tone="warning">
        <AppText variant="label">{issue.code}</AppText>
        <AppText selectable>Record: {issue.recordId}</AppText>
        <AppText>{issue.message}</AppText>
      </Card>)}
      {!report.ok && <AppText>Review the source records with your accountant or support before correcting data. There is no automatic repair here. A successful scan is required to confirm that a correction resolved the reported checks.</AppText>}
    </>}
  </>;
}
