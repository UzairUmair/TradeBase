import { router } from "expo-router";
import { useData } from "@/hooks/useData";
import {
  AppButton,
  AppHeader,
  AppText,
  AppTextInput,
  Card,
  FinancialAmount,
  ScreenContainer,
  StatusBadge,
} from "@/components/ui";
import { useState } from "react";
export default function Screen() {
  const data = useData();
  const [query, setQuery] = useState("");
  const rows = data.services.filter((service) =>
    service.name.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <ScreenContainer header={<AppHeader title="Services" />}>
      <AppText>Service catalog · saved on this device.</AppText>
      <AppButton
        label="Add service"
        onPress={() => router.push("/services/new")}
      />
      <AppTextInput
        label="Search services"
        value={query}
        onChangeText={setQuery}
        placeholder="Search by service name"
      />
      {rows.map((service) => (
        <Card key={service.id}>
          <AppText variant="h3">{service.name}</AppText>
          <FinancialAmount value={service.rate} />
          <AppText>
            {service.code} ·{" "}
            {data.categories.find(
              (category) => category.id === service.categoryId,
            )?.name ?? "General"}
          </AppText>
          <AppText>
            {data.units.find(unit => unit.id === service.unitId)?.short ?? 'service'} · Tax {service.taxRate}%
          </AppText>
          <StatusBadge label={service.status} status={service.status} />
          <AppButton label={`Edit ${service.name}`} variant="secondary" onPress={() => router.push(`/services/${service.id}/edit` as never)} />
        </Card>
      ))}
      {!rows.length && (
        <Card>
          <AppText>No services found in this business.</AppText>
        </Card>
      )}
    </ScreenContainer>
  );
}
