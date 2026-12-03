import { router } from "expo-router";
import { useData } from "@/hooks/useData";
import {
  AppButton,
  AppHeader,
  AppText,
  AppTextInput,
  Card,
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
      <AppText>Service catalog · session-only demo data.</AppText>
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
          <AppText>
            {service.code} ·{" "}
            {data.categories.find(
              (category) => category.id === service.categoryId,
            )?.name ?? "General"}
          </AppText>
          <AppText>
            {service.rateUnit} · Tax {service.taxRate}%
          </AppText>
          <StatusBadge label={service.status} status={service.status} />
        </Card>
      ))}
      {!rows.length && (
        <Card>
          <AppText>No services found in this demo business.</AppText>
        </Card>
      )}
    </ScreenContainer>
  );
}
