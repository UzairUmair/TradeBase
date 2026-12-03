import { useState } from "react";
import { router } from "expo-router";
import {
  AppButton,
  AppHeader,
  AppTextInput,
  ScreenContainer,
} from "@/components/ui";
import { useData, useDataActions, newId } from "@/hooks/useData";
import { toast } from "@/stores/uiStore";
export default function Screen() {
  const data = useData();
  const actions = useDataActions();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [rate, setRate] = useState("");
  const [description, setDescription] = useState("");
  return (
    <ScreenContainer header={<AppHeader title="New service" />}>
      <AppTextInput label="Service name" value={name} onChangeText={setName} />
      <AppTextInput label="Code" value={code} onChangeText={setCode} />
      <AppTextInput
        label="Rate (PKR)"
        value={rate}
        onChangeText={setRate}
        keyboardType="numeric"
      />
      <AppTextInput
        label="Description"
        value={description}
        onChangeText={setDescription}
        multiline
      />
      <AppButton
        label="Save for this session"
        onPress={() => {
          const amount = Number(rate);
          if (
            !name.trim() ||
            !code.trim() ||
            !Number.isFinite(amount) ||
            amount <= 0
          ) {
            toast.error("Enter a service name, code and positive rate.");
            return;
          }
          actions.add("services", {
            id: newId('service'),
            name: name.trim(),
            code: code.trim(),
            categoryId: data.categories[0]?.id ?? "general",
            rate: amount,
            rateUnit: "service",
            taxRate: data.business.defaultTaxRate,
            description: description.trim(),
            status: "active",
          });
          toast.success("Service added to this demo session");
          router.replace("/services");
        }}
      />
    </ScreenContainer>
  );
}
