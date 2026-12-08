import { assertBackupAccountOwner } from './backupAccountPolicy';

const owner = { version: 1 as const, projectNamespace: 'project-a', projectUrl: 'https://a.supabase.co', userId: 'account-a' };
describe('account-bound backup admission', () => {
  it('admits the same account with independently authorized businesses', () => {
    expect(() => assertBackupAccountOwner({ ...owner }, owner, ['shop-a'], ['shop-a'])).not.toThrow();
  });
  it.each([null, { ...owner, userId: 'account-b' }, { ...owner, projectUrl: 'https://b.supabase.co' }, { ...owner, projectNamespace: 'project-b' }])('rejects missing or foreign ownership before disclosure', source => {
    expect(() => assertBackupAccountOwner(source, owner, ['shop-a'], ['shop-a'])).toThrow('not bound');
  });
  it('rejects a forged business association despite matching account ownership', () => {
    expect(() => assertBackupAccountOwner(owner, owner, ['foreign-shop'], ['shop-a'])).toThrow('outside');
  });
});
