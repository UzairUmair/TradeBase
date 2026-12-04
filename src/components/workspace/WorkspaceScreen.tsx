import { useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import {
  AppButton,
  AppHeader,
  AppText,
  AppTextInput,
  Card,
  ScreenContainer,
  StatusBadge,
} from "@/components/ui";
import { useData, useDataActions } from "@/hooks/useData";
import { toast } from "@/stores/uiStore";
import { SettingsScreen } from "@/components/settings/SettingsScreen";
import { Logo } from "@/components/brand";
import { markNotificationsRead } from '@/services/notificationService';
import { DataTransferPanel } from './DataTransferPanel';

export function WorkspaceScreen({ page }: { page: string }) {
  const data = useData();
  const actions = useDataActions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [query, setQuery] = useState("");
  const markRead = async (ids: string[]) => {
    try { await markNotificationsRead(data.business.id, ids); await actions.refresh(); }
    catch (cause) { toast.error(cause instanceof Error ? cause.message : 'Could not save notification state.'); }
  };
  const titles: Record<string, string> = {
    search: "Search your business",
    notifications: "Notifications",
    "stock-alerts": "Stock alerts",
    reminders: "Payment reminders",
    activity: "Activity log",
    "import-export": "Import & export",
    import: "Import CSV",
    export: "Export CSV",
    design: "Design system",
  };
  if (page === "preferences") return <SettingsScreen page="notifications" />;
  const notifications = data.notifications.filter(
    (n) =>
      (!id || n.id === id) &&
      (page !== "stock-alerts" || n.type.includes("stock")) &&
      (page !== "reminders" || ['overdue_invoice', 'upcoming_payment', 'expiring_quotation'].includes(n.type)),
  );
  const results = [
    ...data.customers.map((c) => ({
      id: c.id,
      title: c.name,
      kind: "Customer",
      route: `/customers/${c.id}`,
    })),
    ...data.products.map((p) => ({
      id: p.id,
      title: p.name,
      kind: "Product",
      route: `/products/${p.id}`,
    })),
    ...data.invoices.map((i) => ({
      id: i.id,
      title: i.number,
      kind: "Invoice",
      route: `/invoices/${i.id}`,
    })),
  ].filter(
    (r) => query.trim() && r.title.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <ScreenContainer header={<AppHeader title={titles[page] ?? "Details"} />}>
      {page === "search" && (
        <>
          <AppTextInput
            label="Search"
            placeholder="Customer, product or invoice number"
            value={query}
            onChangeText={setQuery}
          />
          {results.map((r) => (
            <Card
              key={`${r.kind}-${r.id}`}
              onPress={() => router.push(r.route as never)}
              accessibilityLabel={`Open ${r.title}`}
            >
              <AppText variant="caption">{r.kind}</AppText>
              <AppText variant="h3">{r.title}</AppText>
            </Card>
          ))}
          {!results.length && (
            <AppText>
              {query
                ? "No matches. Try another name or invoice number."
                : "Start typing to find a record in the active business."}
            </AppText>
          )}
        </>
      )}
      {["notifications", "stock-alerts", "reminders"].includes(page) && (
        <>
          {!id && (
            <AppButton
              label="Mark all as read"
              variant="secondary"
              onPress={() => markRead(notifications.map(n => n.id))}
            />
          )}
          <AppText variant="caption">
            Reminders are calculated from this business’s local records. Read status is saved on this device. No messages or system notifications are sent.
          </AppText>
          {notifications.map((n) => (
            <Card key={n.id}>
              <StatusBadge
                label={n.read ? "Read" : "Unread"}
                tone={n.read ? "neutral" : "success"}
              />
              <AppText variant="h3">{n.title}</AppText>
              <AppText>{n.body}</AppText>
              <AppText variant="caption">{n.at.slice(0, 10)}</AppText>
              {n.route && (
                <AppButton
                  label="View record"
                  variant="secondary"
                    onPress={async () => {
                      await markRead([n.id]);
                    router.push(n.route as never);
                  }}
                />
              )}
            </Card>
          ))}
          {!notifications.length && (
            <Card>
              <AppText>No alerts to review.</AppText>
            </Card>
          )}
        </>
      )}
      {page === "activity" && (
        <>
          {data.audit
            .filter((a) => !id || a.id === id)
            .map((a) => (
              <Card key={a.id}>
                <AppText variant="caption">
                  {a.at.slice(0, 16).replace("T", " ")} · {a.action}
                </AppText>
                <AppText variant="h3">{a.refNumber}</AppText>
                <AppText>{a.description}</AppText>
                {a.changes?.map((c) => (
                  <AppText key={c.field}>
                    {c.field}: {c.before} → {c.after}
                  </AppText>
                ))}
                {a.refRoute && (
                  <AppButton
                    label="View record"
                    variant="secondary"
                    onPress={() => router.push(a.refRoute as never)}
                  />
                )}
              </Card>
            ))}
          {!data.audit.length && (
            <AppText>No activity in this workspace.</AppText>
          )}
        </>
      )}
      {["import-export", "import", "export"].includes(page) && (
        <DataTransferPanel key={`${data.business.id}-${page}`} page={page}/>
      )}
      {page === "design" && (
        <>
          <Logo />
          <AppText variant="hero">Clear by design.</AppText>
          <AppText variant="h1">Business, beautifully organised.</AppText>
          <Card tone="mint">
            <AppText>Emerald · Confidence and clarity</AppText>
          </Card>
          <Card>
            <AppText variant="h2">Typography & surfaces</AppText>
            <AppText>
              Inter for English. Noto Naskh Arabic for Urdu. Consistent spacing,
              readable amounts, and touch-friendly controls.
            </AppText>
          </Card>
          <AppButton
            label="Primary action"
            onPress={() => toast.info("Primary action preview")}
          />
          <AppButton
            label="Secondary action"
            variant="secondary"
            onPress={() => toast.info("Secondary action preview")}
          />
          <AppTextInput label="Label" placeholder="Helpful placeholder" />
          <StatusBadge label="Paid" tone="success" />
          <StatusBadge label="Overdue" tone="danger" />
        </>
      )}
    </ScreenContainer>
  );
}
