import { useState } from "react";
import { Switch, View } from "react-native";
import { router } from "expo-router";
import {
  AppButton,
  AppText,
  AppTextInput,
  Card,
  ScreenContainer,
  AppHeader,
} from "@/components/ui";
import { Logo } from "@/components/brand";
import { brand } from "@/config/brand";
import { useAppStore } from "@/stores/appStore";
import { useBusiness, useBusinesses, useDataActions } from "@/hooks/useData";
import { toast } from "@/stores/uiStore";
import { syncService } from "@/services";

const titles: Record<string, string> = {
  index: "Settings",
  business: "Business profile",
  invoices: "Invoice preferences",
  language: "Language & region",
  currency: "Currency & formatting",
  notifications: "Notifications",
  privacy: "Privacy & data",
  help: "Help & support",
  about: "About",
  design: "Design system",
  backup: "Backup & sync",
  history: "Sync history",
  restore: "Restore preview",
  conflicts: "Resolve conflicts",
  security: "Security",
  pin: "Demo app lock",
  "setup-business": "Set up your business",
  preferences: "Your preferences",
  "opening-balances": "Opening balances",
  complete: "Your workspace is ready",
};
export function SettingsScreen({ page }: { page: string }) {
  const app = useAppStore();
  const business = useBusiness();
  const businesses = useBusinesses();
  const actions = useDataActions();
  const [name, setName] = useState(business.name);
  const [phone, setPhone] = useState(business.phone);
  const [email, setEmail] = useState(business.email);
  const [notes, setNotes] = useState(business.defaultNotes);
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pin, setPin] = useState("");
  const [done, setDone] = useState(false);
  const link = (label: string, path: string) => (
    <AppButton
      key={path}
      label={label}
      variant="secondary"
      onPress={() => router.push(path as never)}
    />
  );
  const toggle = (
    label: string,
    value: boolean,
    onChange: (value: boolean) => void,
  ) => (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
      }}
    >
      <AppText style={{ flex: 1 }}>{label}</AppText>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        trackColor={{ true: "#087A5C" }}
      />
    </View>
  );
  const saveBusiness = () => {
    if (!name.trim()) {
      toast.error("Business name is required");
      return;
    }
    actions.patchBusiness({
      name: name.trim(),
      phone,
      email,
      defaultNotes: notes,
    });
    toast.success("Saved for this demo session");
    setDone(true);
  };
  return (
    <ScreenContainer header={<AppHeader title={titles[page] ?? page} />}>
      <Card tone="mint">
        <AppText variant="caption">
          Demo workspace · Changes stay in this session. Authentication, cloud
          storage, notifications and device protection are not connected.
        </AppText>
      </Card>
      {page === "index" && (
        <>
          {Object.entries(titles)
            .filter(([key]) =>
              [
                "business",
                "invoices",
                "language",
                "currency",
                "notifications",
                "privacy",
                "help",
                "about",
              ].includes(key),
            )
            .map(([key, title]) => link(title, `/settings/${key}`))}
          {link("Security", "/security")}
          {link("Backup & sync", "/backup")}
          {link("Sign in to demo", "/(auth)/sign-in")}
        </>
      )}
      {["business", "setup-business"].includes(page) && (
        <>
          <AppTextInput
            label="Business name"
            value={name}
            onChangeText={setName}
          />
          <AppTextInput
            label="Phone"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
          />
          <AppTextInput
            label="Email"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
          />
          <AppButton label="Save business" onPress={saveBusiness} />
          {done &&
            page === "setup-business" &&
            link("Continue", "/(setup)/preferences")}
        </>
      )}
      {page === "invoices" && (
        <>
          <AppTextInput
            label="Default invoice notes"
            value={notes}
            onChangeText={setNotes}
            multiline
          />
          <AppText>
            Prefix: {business.invoicePrefix} · Default tax:{" "}
            {business.defaultTaxRate}%
          </AppText>
          <AppButton label="Save preferences" onPress={saveBusiness} />
        </>
      )}
      {["language", "preferences"].includes(page) && (
        <>
          <AppText variant="h2">Choose your language</AppText>
          <AppButton
            label={`English ${app.language === "en" ? "✓" : ""}`}
            onPress={() => app.setLanguage("en")}
          />
          <AppButton
            label={`اردو ${app.language === "ur" ? "✓" : ""}`}
            variant="secondary"
            onPress={() => app.setLanguage("ur")}
          />
          <AppText variant="caption">
            Urdu typography and RTL layout are available. Some prototype module
            copy remains in English.
          </AppText>
          {page === "preferences" &&
            link("Continue", "/(setup)/opening-balances")}
        </>
      )}
      {page === "currency" && (
        <>
          <AppText variant="h2">{business.currency}</AppText>
          <AppText>
            Currency follows the active business. This demo does not convert
            currencies.
          </AppText>
          {[0, 2].map((n) => (
            <AppButton
              key={n}
              label={`${n} decimal places ${app.decimals === n ? "✓" : ""}`}
              variant="secondary"
              onPress={() => app.setDecimals(n as 0 | 2)}
            />
          ))}
          {(
            ["DD MMM YYYY", "DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"] as const
          ).map((format) => (
            <AppButton
              key={format}
              label={`${format} ${app.dateFormat === format ? "✓" : ""}`}
              variant="secondary"
              onPress={() => app.setDateFormat(format)}
            />
          ))}
        </>
      )}
      {page === "notifications" && (
        <>
          {toggle("Preview payment reminders", enabled, setEnabled)}
          <AppText>
            {enabled
              ? "Reminder preview: Review outstanding invoices each morning."
              : "Reminder preview is off."}{" "}
            No notifications will be sent.
          </AppText>
        </>
      )}
      {page === "privacy" && (
        <>
          {toggle(
            "Hide financial amounts",
            app.hideAmounts,
            app.toggleHideAmounts,
          )}
          <AppText>
            Fictional business data only. Do not enter personal or confidential
            information. Session changes reset when the app reloads.
          </AppText>
        </>
      )}
      {page === "help" && (
        <>
          <AppText variant="h2">How can we help?</AppText>
          <Card>
            <AppText variant="label">Where is my data saved?</AppText>
            <AppText>
              Only in this running demo. There is no server or cloud backup.
            </AppText>
          </Card>
          <Card>
            <AppText variant="label">How do I change businesses?</AppText>
            <AppText>
              Use the business switcher on Home or More. Each business has its
              own fictional records.
            </AppText>
          </Card>
          <AppText>Support placeholder: {brand.supportEmail}</AppText>
        </>
      )}
      {page === "about" && (
        <>
          <Logo />
          <AppText variant="h2">{brand.tagline}</AppText>
          <AppText>Version {brand.version} · UI prototype</AppText>
          <AppText>
            Built for a clearer view of your business. All people, records and
            amounts in this demo are fictional.
          </AppText>
        </>
      )}
      {["backup", "history", "restore", "conflicts"].includes(page) && (
        <>
          <AppText variant="h2">
            {app.syncState === "synced"
              ? "Demo is up to date"
              : `Sync state: ${app.syncState}`}
          </AppText>
          <AppText>
            No data is uploaded, downloaded or backed up. These controls
            demonstrate the intended experience.
          </AppText>
          {page === "backup" && (
            <>
              <AppButton
                label="Simulate sync"
                loading={busy}
                onPress={async () => {
                  setBusy(true);
                  app.setSyncState("syncing");
                  try {
                    await syncService.syncNow();
                    setDone(true);
                  } finally {
                    setBusy(false);
                  }
                }}
              />
              {(["offline", "pending", "failed", "conflicts"] as const).map(
                (state) => (
                  <AppButton
                    key={state}
                    label={`Preview ${state}`}
                    variant="secondary"
                    onPress={() => app.setSyncState(state)}
                  />
                ),
              )}
              {link("Sync history", "/backup/history")}
              {link("Restore preview", "/backup/restore")}
              {link("Resolve conflicts", "/backup/conflicts")}
            </>
          )}
          {page === "history" && (
            <Card>
              <AppText>Current session: {app.syncState}</AppText>
              <AppText variant="caption">
                No real backup history exists.
              </AppText>
            </Card>
          )}
          {page === "restore" && (
            <>
              <Card>
                <AppText>Sample snapshot · 28 Nov 2026</AppText>
                <AppText>
                  Preview only. Existing records will not be replaced.
                </AppText>
              </Card>
              <AppButton
                label="Preview restore"
                onPress={() => setDone(true)}
              />
            </>
          )}
          {page === "conflicts" && (
            <>
              <Card>
                <AppText>Sample preference conflict</AppText>
                <AppText>
                  Local: payment due in 7 days · Cloud sample: 14 days
                </AppText>
              </Card>
              <AppButton
                label="Keep local preview"
                onPress={() => {
                  setDone(true);
                  app.setSyncState("synced");
                }}
              />
              <AppButton
                label="Use cloud preview"
                variant="secondary"
                onPress={() => {
                  setDone(true);
                  app.setSyncState("synced");
                }}
              />
            </>
          )}
          {done && (
            <Card tone="mint">
              <AppText>
                Simulation complete. No external data was changed.
              </AppText>
            </Card>
          )}
        </>
      )}
      {["security", "pin"].includes(page) && (
        <>
          <AppText>App lock preview does not secure this prototype.</AppText>
          {page === "security" ? (
            <>
              {toggle("Demo PIN preference", app.pinEnabled, (value) =>
                app.setSecurity({ pinEnabled: value }),
              )}
              {toggle(
                "Demo biometric preference",
                app.biometricEnabled,
                (value) => app.setSecurity({ biometricEnabled: value }),
              )}
              {link("Try PIN screen", "/security/pin")}
              {[1, 5, 15].map((n) => (
                <AppButton
                  key={n}
                  label={`Auto-lock preview: ${n} minutes ${app.autoLockMinutes === n ? "✓" : ""}`}
                  variant="secondary"
                  onPress={() => app.setSecurity({ autoLockMinutes: n })}
                />
              ))}
            </>
          ) : (
            <>
              <AppTextInput
                label="Demo PIN (use any 4 digits)"
                value={pin}
                onChangeText={setPin}
                keyboardType="number-pad"
                secureTextEntry
                maxLength={4}
              />
              <AppButton
                label="Test unlock"
                onPress={() => {
                  if (/^\d{4}$/.test(pin)) {
                    setDone(true);
                    setPin("");
                  } else toast.error("Enter four digits");
                }}
              />
              {done && <AppText>Demo unlocked. No PIN was stored.</AppText>}
            </>
          )}
        </>
      )}
      {page === "opening-balances" && (
        <>
          <AppText variant="h2">Start with sample records</AppText>
          <AppText>
            Opening balances are already included in the fictional businesses.
            Review balances in Accounts; no real funds are involved.
          </AppText>
          {businesses.map((b) => (
            <AppButton
              key={b.id}
              label={`${b.name} ${app.activeBusinessId === b.id ? "✓" : ""}`}
              variant="secondary"
              onPress={() => app.setActiveBusiness(b.id)}
            />
          ))}
          {link("Continue", "/(setup)/complete")}
        </>
      )}
      {page === "complete" && (
        <>
          <Logo />
          <AppText variant="h2">Welcome to {business.name}</AppText>
          <AppText>Your demo workspace is ready to explore.</AppText>
          <AppButton
            label="Open dashboard"
            onPress={() => router.replace("/(tabs)" as never)}
          />
        </>
      )}
    </ScreenContainer>
  );
}
