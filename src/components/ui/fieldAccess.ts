import type { TextInputProps } from 'react-native';

type FieldAccess = TextInputProps & { label?: string; error?: string; helper?: string };

export function fieldAccess(field: FieldAccess) {
  const locked = field.editable === false || !!field.readOnly || !!field.accessibilityState?.disabled;
  return {
    locked,
    props: {
      editable: !locked,
      readOnly: locked,
      accessibilityLabel: field.accessibilityLabel ?? field.label ?? field.placeholder,
      accessibilityHint: field.error || field.accessibilityHint || field.helper,
      accessibilityState: {
        ...field.accessibilityState,
        disabled: locked,
      },
    },
  };
}
