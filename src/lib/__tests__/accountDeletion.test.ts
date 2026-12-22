import { deleteAccountEverywhere } from '../accountDeletion';

type Sub = { id: string; status: string };

const CANCELED = 'profiles u1 {"stripe_subscription_status":"canceled"} unless lifetime';

function setup({ customer = 'cus_1' as string | null, subs = [] as Sub[], cancelFails = false, listError = null as unknown, rpcError = null as unknown, billingError = null as unknown, removeFails = false, statusError = null as unknown } = {}) {
  const calls: string[] = [];
  const stripe = { subscriptions: {
    list: () => (async function* () { if (listError) throw listError; yield* subs; })(),
    cancel: async (id: string) => { if (cancelFails) throw new Error('stripe down'); calls.push(`cancel ${id}`); },
  } };
  const admin = {
    from: (table: string) => ({ update: (row: object) => ({ eq: (_c: string, id: string) => ({ neq: async (_col: string, not: string) => {
      calls.push(`${table} ${id} ${JSON.stringify(row)} unless ${not}`); return { error: statusError };
    } }) }), select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: customer ? { stripe_customer_id: customer } : null, error: billingError }) }) }) }),
    storage: { from: (bucket: string) => ({
      list: async () => ({ data: bucket === 'avatars' ? [{ name: 'a.jpg' }] : [], error: null }),
      remove: async (paths: string[]) => { calls.push(`remove ${bucket} ${paths}`); return { error: removeFails ? new Error('x') : null }; },
    }) },
  };
  const userClient = { rpc: async (fn: string) => { calls.push(fn); return { error: rpcError }; } };
  const getStripe = jest.fn(() => stripe);
  const run = () => deleteAccountEverywhere({ userId: 'u1', userClient, admin, getStripe } as never);
  return { calls, run, getStripe };
}

it('stops every running subscription before deleting, then clears files', async () => {
  const s = setup({ subs: [{ id: 's1', status: 'active' }, { id: 's2', status: 'canceled' }, { id: 's3', status: 'past_due' }] });
  await s.run();
  expect(s.calls).toEqual(['cancel s1', 'cancel s3', CANCELED, 'delete_account', 'remove avatars u1/a.jpg']);
});

it('deletes nothing when the subscription cannot be stopped or looked up', async () => {
  for (const s of [
    setup({ subs: [{ id: 's1', status: 'active' }], cancelFails: true }),
    setup({ listError: new Error('stripe down') }),
    setup({ billingError: new Error('db down') }),
  ]) {
    await expect(s.run()).rejects.toThrow();
    expect(s.calls).toEqual([]);
  }
});

it('does not delete when the cancellation could not be recorded', async () => {
  const s = setup({ statusError: new Error('db down') });
  await expect(s.run()).rejects.toThrow('db down');
  expect(s.calls).toEqual([CANCELED]);
});

it('does not need Stripe for someone who never paid on the web', async () => {
  const s = setup({ customer: null });
  await s.run();
  expect(s.getStripe).not.toHaveBeenCalled();
  expect(s.calls).toContain('delete_account');
});

it('carries on when Stripe no longer knows the customer', async () => {
  const s = setup({ listError: { code: 'resource_missing' } });
  await s.run();
  expect(s.calls).toContain('delete_account');
});

it('reports a failed deletion and keeps the files', async () => {
  const s = setup({ customer: null, rpcError: new Error('nope') });
  await expect(s.run()).rejects.toThrow('nope');
  expect(s.calls).toEqual(['delete_account']);
});

it('a leftover file does not turn a finished deletion into a failure', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  await setup({ customer: null, removeFails: true }).run();
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});
