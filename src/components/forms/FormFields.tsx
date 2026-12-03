import { Controller, type Control, type FieldPath, type FieldValues } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import {
  AppTextInput,
  CurrencyInput,
  DateField,
  SelectField,
  type AppTextInputProps,
  type CurrencyInputProps,
  type DateFieldProps,
  type SelectFieldProps,
} from '@/components/ui/Inputs';

interface Bound<T extends FieldValues> {
  control: Control<T>;
  name: FieldPath<T>;
}

/** Zod messages are translation keys in the `common` namespace (e.g. `validation.required`). */
function useErrorText() {
  const { t } = useTranslation();
  return (message?: string) => (message ? t(message, { defaultValue: message }) : undefined);
}

/** `AppTextInput` bound to react-hook-form. */
export function FormTextInput<T extends FieldValues>({ control, name, ...rest }: Bound<T> & Omit<AppTextInputProps, 'value' | 'onChangeText'>) {
  const err = useErrorText();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <AppTextInput
          {...rest}
          value={field.value == null ? '' : String(field.value)}
          onChangeText={field.onChange}
          onBlur={field.onBlur}
          error={err(fieldState.error?.message)}
        />
      )}
    />
  );
}

/** `CurrencyInput` bound to a numeric form field. */
export function FormCurrencyInput<T extends FieldValues>({ control, name, ...rest }: Bound<T> & Omit<CurrencyInputProps, 'value' | 'onChangeValue'>) {
  const err = useErrorText();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <CurrencyInput {...rest} value={Number(field.value) || 0} onChangeValue={field.onChange} onBlur={field.onBlur} error={err(fieldState.error?.message)} />
      )}
    />
  );
}

/** Whole-number field (quantities, days, thresholds) bound to a numeric form field. */
export function FormNumberInput<T extends FieldValues>({ control, name, ...rest }: Bound<T> & Omit<AppTextInputProps, 'value' | 'onChangeText'>) {
  const err = useErrorText();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <AppTextInput
          keyboardType="numeric"
          inputMode="numeric"
          {...rest}
          value={field.value == null || Number.isNaN(field.value) ? '' : String(field.value)}
          onChangeText={(text) => {
            const cleaned = text.replace(/[^0-9.]/g, '');
            field.onChange(cleaned === '' ? 0 : Number(cleaned));
          }}
          onBlur={field.onBlur}
          error={err(fieldState.error?.message)}
        />
      )}
    />
  );
}

export function FormSelect<T extends FieldValues, V extends string = string>({ control, name, ...rest }: Bound<T> & Omit<SelectFieldProps<V>, 'value' | 'onChange'>) {
  const err = useErrorText();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <SelectField<V> {...rest} value={field.value as V} onChange={field.onChange} error={err(fieldState.error?.message)} />
      )}
    />
  );
}

export function FormDateField<T extends FieldValues>({ control, name, ...rest }: Bound<T> & Omit<DateFieldProps, 'value' | 'onChange'>) {
  const err = useErrorText();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <DateField {...rest} value={field.value as string} onChange={field.onChange} error={err(fieldState.error?.message)} />
      )}
    />
  );
}
