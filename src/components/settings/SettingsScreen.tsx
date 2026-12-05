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
import { BackupPanel } from './BackupPanel';
import { SecurityPanel } from './SecurityPanel';
import { BusinessSetupScreen } from './BusinessSetupScreen';
import { PartyManagementPanel } from './PartyManagementPanel';
import { DocumentPreferencesPanel } from './DocumentPreferencesPanel';

const pageAliases: Record<string, string> = {
  invoice: 'invoices', 'invoice-config': 'invoices', 'date-format': 'currency',
  'business-edit': 'business', profile: 'business', 'pin-setup': 'pin',
  manual: 'backup', recovery: 'restore', checklist: 'complete',
};
const deferred: Record<string, { title: string; message: string }> = {
  appearance: { title: 'Appearance', message: 'The app currently uses its built-in theme. Theme selection is not available.' },
  inventory: { title: 'Inventory preferences', message: 'Negative stock is blocked. Inventory settings are not editable here. Manage units and categories from Products.' },
  queue: { title: 'Cloud upload queue', message: 'Cloud synchronization is not configured. There are no queued uploads. Use local backup export to keep a copy.' },
  settings: { title: 'Backup settings', message: 'Backups are manual exports of the whole workspace. Automatic backups are not configured.' },
  'sync-settings': { title: 'Cloud sync settings', message: 'Cloud synchronization is not configured. No records are uploaded.' },
  employees: { title: 'Employees', message: 'Employee accounts and shared access are not available. This is a local workspace.' },
  invite: { title: 'Invite employees', message: 'Invitations are not available. This workspace has no cloud account or shared users.' },
  permissions: { title: 'Permissions', message: 'Role-based access permissions are not available. App lock protects access to this device workspace.' },
  roles: { title: 'Roles', message: 'User roles are not available in the local workspace.' },
  sessions: { title: 'Sessions', message: 'Remote sessions are not available. Records are stored locally on this device.' },
};

const titles: Record<string, string> = {
  index: "Settings",
  business: "Business profile",
  businesses: "Your businesses",
  invoices: "Invoice preferences",
  'document-preferences': 'Payment, tax & numbering',
  'payment-methods': 'Payment, tax & numbering',
  language: "Language & region",
  currency: "Currency & formatting",
  notifications: "Notifications",
  privacy: "Privacy & data",
  help: "Help & support",
  about: "About",
  design: "Design system",
  backup: "Backup & sync",
  history: "Local backup history",
  restore: "Restore local backup",
  conflicts: "Cloud sync status",
  security: "Security",
  pin: "App lock",
  "setup-business": "Set up your business",
  preferences: "Your preferences",
  "opening-balances": "Opening balances",
  complete: "Your workspace is ready",
};
export function SettingsScreen({ page }: { page: string }) {
  const businessId = useAppStore(state => state.activeBusinessId);
  const resolved = pageAliases[page] ?? page;
  if (resolved === 'business') return <BusinessSetupScreen key={businessId} edit />;
  return <SettingsContent key={`${businessId}-${resolved}`} page={resolved} />;
}

function SettingsContent({ page }: { page: string }) {
  const app = useAppStore();
  const business = useBusiness();
  const businesses = useBusinesses();
  const actions = useDataActions();
  const [name, setName] = useState(business.name);
  const [phone, setPhone] = useState(business.phone);
  const [email, setEmail] = useState(business.email);
  const [notes, setNotes] = useState(business.defaultNotes);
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
  const saveBusiness = async () => {
    if (!name.trim()) {
      toast.error("Business name is required");
      return;
    }
    try {
      await actions.patchBusiness({
        name: name.trim(),
        phone,
        email,
        defaultNotes: notes,
      });
      toast.success("Saved on this device");
      setDone(true);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not save business profile"); }
  };
  return (
    <ScreenContainer header={<AppHeader title={titles[page] ?? deferred[page]?.title ?? (page === 'master-records' ? 'Manage contacts' : 'Settings')} />}>
      <Card tone="mint">
        <AppText variant="caption">
          Local workspace · Business records are saved on this device.
        </AppText>
      </Card>
      {page === "index" && (
        <>
          {[
            ['Business profile', '/settings/business'], ['Your businesses', '/settings/businesses'],
            ['Invoice preferences', '/settings/invoice'], ['Language & region', '/settings/language'],
            ['Currency & formatting', '/settings/currency'], ['Notifications', '/notifications/preferences'],
            ['Privacy & data', '/settings/privacy'], ['Manage contacts', '/settings/master-records'],
            ['Opening balances', '/settings/opening-balances'], ['Settle opening debt', '/settings/opening-settlements'], ['Database health', '/settings/database-health'],
            ['Manage warehouses', '/settings/warehouses'],
            ['Products, services, categories & units', '/settings/catalog'],
            ['Payment, tax & numbering', '/settings/document-preferences'],
            ['Accounting periods', '/accounting-periods'],
            ['Help & support', '/settings/help'], ['About', '/settings/about'],
          ].map(([title, path]) => link(title, path))}
          {link("Security", "/security")}
          {link("Backup & sync", "/backup")}
          {link("Cloud account (optional)", "/cloud/account")}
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
          <AppButton label="Save preferences" onPress={async () => {
            try { await actions.patchBusiness({ defaultNotes: notes }); toast.success('Invoice notes saved on this device'); }
            catch (cause) { toast.error(cause instanceof Error ? cause.message : 'Could not save invoice notes'); }
          }} />
          {link('Edit prefix and default tax', '/settings/business')}
          {link('Payment methods and document numbering', '/settings/document-preferences')}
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
            Currency follows the active business. TradeBase does not convert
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
          <AppText>In-app reminders are generated from outstanding invoices and stock levels. Read status is saved on this device. Scheduled system notifications are not configured.</AppText>
          {link("View reminders", "/notifications")}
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
            Amount masking hides supported financial displays. Native app-lock settings are available under Security. The local database and exported files are not encrypted.
          </AppText>
        </>
      )}
      {page === "help" && (
        <>
          <AppText variant="h2">How can we help?</AppText>
          <Card>
            <AppText variant="label">Where is my data saved?</AppText>
            <AppText>
              Business profiles, catalog records and posted transactions are stored in SQLite on this device. Use Backup to export a copy of the whole workspace; keep exported files somewhere safe.
            </AppText>
          </Card>
          <Card>
            <AppText variant="label">How do I change businesses?</AppText>
            <AppText>
              Use the business switcher on Home or More. Each local business has separate profile and master records.
            </AppText>
          </Card>
          <AppText>Support placeholder: {brand.supportEmail}</AppText>
        </>
      )}
      {page === "about" && (
        <>
          <Logo />
          <AppText variant="h2">{brand.tagline}</AppText>
          <AppText>Version {brand.version} · Local functionality in progress</AppText>
          <AppText>
            Built for a clearer view of your business. Local financial workflows are still under development; do not rely on the app for bookkeeping yet.
          </AppText>
        </>
      )}
      {["backup", "history", "restore", "conflicts"].includes(page) && (
        <>
          <AppText variant="h2">Local device storage only</AppText>
          <AppText>
            Local business records are stored in SQLite on this device. Cloud synchronization is not configured.
          </AppText>
          <Card>
            <AppText variant="label">Cloud synchronization</AppText>
            <AppText>Not configured. No data has been uploaded or marked as synchronized.</AppText>
          </Card>
          {['backup', 'history', 'restore'].includes(page) && <BackupPanel page={page}/>}
          {page === "conflicts" && <AppText>Conflict resolution requires future cloud synchronization and is unavailable in local-only mode.</AppText>}
        </>
      )}
      {page === "businesses" && (
        <>
          <AppText>Businesses are stored locally on this device and kept separate from one another.</AppText>
          {businesses.map((b) => (
            <AppButton key={b.id} label={`${b.name}${app.activeBusinessId === b.id ? " · Active" : ""}`} variant="secondary" onPress={() => {
              actions.switchBusiness(b.id).then(() => toast.success(`Switched to ${b.name}`)).catch((error) => toast.error(error instanceof Error ? error.message : "Could not switch business"));
            }} />
          ))}
          <AppButton label="Add another business" onPress={() => router.push("/settings/add-business" as never)} />
        </>
      )}
      {["security", "pin", "biometric", "auto-lock", "lock"].includes(page) && <SecurityPanel/>}
      {page === "opening-balances" && (
        <>
          <AppText variant="h2">Start with your local records</AppText>
          <AppText>
            New businesses start with zero balances. Use Opening balances to record balances brought forward, or record new owner contributions in Accounts and stock receipts in Purchases.
          </AppText>
          {link('Record opening balances', '/settings/opening-balances')}
          {businesses.map((b) => (
            <AppButton
              key={b.id}
              label={`${b.name} ${app.activeBusinessId === b.id ? "✓" : ""}`}
              variant="secondary"
               onPress={() => actions.switchBusiness(b.id).catch(() => toast.error('Could not switch business'))}
            />
          ))}
          {link("Continue", "/(setup)/checklist")}
        </>
      )}
      {page === "complete" && (
        <>
          <Logo />
          <AppText variant="h2">Welcome to {business.name}</AppText>
          <AppText>Your local workspace is ready.</AppText>
          <AppButton
            label="Open dashboard"
            onPress={() => router.replace("/(tabs)" as never)}
          />
        </>
      )}
      {page === 'master-records' && <>{link('Manage products, services, categories & units', '/settings/catalog')}<PartyManagementPanel /></>}
      {['document-preferences', 'payment-methods'].includes(page) && <DocumentPreferencesPanel businessId={business.id} />}
      {deferred[page] && <><Card><AppText variant="h2">{deferred[page].title}</AppText><AppText>{deferred[page].message}</AppText></Card>{link('Local backup', '/backup')}{link('Security', '/security')}</>}
      {!titles[page] && !deferred[page] && !['master-records', 'biometric', 'auto-lock', 'lock'].includes(page) && <AppText>This setting is not available in the local workspace.</AppText>}
    </ScreenContainer>
  );
}
