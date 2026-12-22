import { itemPreview } from './itemPreview';

const item = { id:'synthetic', price:12.34 };

test.each(['', '.', '0', '-1', '0.0001', '1e4', '9007199254740992'])('refuses invalid quantity %s', value => {
  expect(itemPreview(item,value)).toBeUndefined();
});
test('fractional quantity uses the same rounding as document entry', () => {
  expect(itemPreview(item, '1.250')).toEqual({qty:1.25, milli:1250, subtotal:15.43});
});
