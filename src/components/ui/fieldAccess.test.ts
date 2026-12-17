import { fieldAccess } from './fieldAccess';

it.each([
  { editable: false, readOnly: false },
  { editable: true, readOnly: true },
  { accessibilityState: { disabled: true } },
])('keeps native editing and search clearing locked for %j', (field) => {
  expect(fieldAccess(field)).toMatchObject({
    locked: true,
    props: { editable: false, readOnly: true, accessibilityState: { disabled: true } },
  });
});

it('preserves explicit labels and state while prioritizing validation errors', () => {
  const { props } = fieldAccess({
    label: 'Name', accessibilityLabel: 'Full name', accessibilityState: { busy: true },
    helper: 'Optional', accessibilityHint: 'Enter name', error: 'Too long',
  });
  expect(props).toMatchObject({
    accessibilityLabel: 'Full name', accessibilityHint: 'Too long',
    accessibilityState: { busy: true, disabled: false }, editable: true, readOnly: false,
  });
});

it('falls back to the placeholder and helper for unlabeled fields', () => {
  expect(fieldAccess({ placeholder: 'Search', helper: 'By name' }).props).toMatchObject({
    accessibilityLabel: 'Search', accessibilityHint: 'By name',
  });
});
