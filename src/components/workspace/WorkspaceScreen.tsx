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

export function WorkspaceScreen({ page }: { page: string }) {
  const data = useData();
  const actions = useDataActions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState(false);
  const titles: Record<string, string> = {
    search: "Search your business",
    notifications: "Notifications",
    "stock-alerts": "Stock alerts",
    reminders: "Payment reminders",
    activity: "Activity log",
    "import-export": "Import & export",
    import: "Import preview",
    export: "Export preview",
    design: "Design system",
  };
  if (page === "preferences") return <SettingsScreen page="notifications" />;
  const notifications = data.notifications.filter(
    (n) =>
      (!id || n.id === id) &&
      (page !== "stock-alerts" || n.type.includes("stock")),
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
              onPress={() =>
                data.notifications.forEach((n) =>
                  actions.update("notifications", n.id, { read: true }),
                )
              }
            />
          )}
          <AppText variant="caption">
            Sample reminders only. No messages are sent.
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
                  onPress={() => {
                    actions.update("notifications", n.id, { read: true });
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
        <>
          <Card tone="mint">
            <AppText>
              Data transfer preview only. No files are uploaded or written.
            </AppText>
          </Card>
          {page === "import-export" ? (
            <>
              <AppButton
                label="Preview import"
                onPress={() => router.push("/import-export/import" as never)}
              />
              <AppButton
                label="Preview export"
                variant="secondary"
                onPress={() => router.push("/import-export/export" as never)}
              />
            </>
          ) : (
            <>
              <AppText variant="h2">
                {page === "import"
                  ? "Review a sample CSV"
                  : "Customer CSV preview"}
              </AppText>
              {page === "import" && (
                <AppTextInput
                  label="Sample CSV text"
                  value={query}
                  onChangeText={setQuery}
                  multiline
                  placeholder={"name,phone\nSample Customer,03000000000"}
                />
              )}
              <AppButton
                label="Generate preview"
                onPress={() => {
                  if (page === "import" && !query.startsWith("name,phone\n")) {
                    toast.error("Use the sample header: name,phone");
                    return;
                  }
                  setPreview(true);
                }}
              />
              {preview && (
                <Card>
                  <AppText selectable>
                    {page === "import"
                      ? query
                      : [
                          "name,phone",
                          ...data.customers.map(
                            (c) =>
                              `"${c.name.replaceAll('"', '""')}","${c.phone}"`,
                          ),
                        ].join("\n")}
                  </AppText>
                  <AppText variant="caption">
                    Preview only. No records were imported and no file was
                    saved.
                  </AppText>
                </Card>
              )}
            </>
          )}
        </>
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
