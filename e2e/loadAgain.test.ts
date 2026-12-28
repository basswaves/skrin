import { expect, test } from 'vitest';
import { loadAgainAfterANetworkChange, LOST_TO_THE_NETWORK, type LoadingPage } from './loadAgain';

/** A page whose loads lose a request each to the errors given, one per load. */
function pageLosing(...errors: (string | null)[]) {
  let heard: (r: { failure(): { errorText: string } }) => void = () => {};
  const loads: string[] = [];
  const said: string[] = [];
  const load = async (url: string) => {
    loads.push(url);
    const error = errors.shift();
    if (error) heard({ failure: () => ({ errorText: error }) });
  };
  const page: LoadingPage = {
    on: (_, h) => (heard = h),
    goto: load,
    reload: () => load('reload'),
  };
  loadAgainAfterANetworkChange(page, (t) => said.push(t), 0);
  return { page, loads, said };
}

test('a page that lost a request to a network change is loaded again, and it is said', async () => {
  const { page, loads, said } = pageLosing(LOST_TO_THE_NETWORK);
  await page.goto('/');
  await page.reload();
  expect(loads).toEqual(['/', '/', 'reload']);
  expect(said).toHaveLength(1);
});

test('no other error loads a page again', async () => {
  const { page, loads, said } = pageLosing('net::ERR_NO_BUFFER_SPACE');
  await page.goto('/');
  expect(loads).toEqual(['/']);
  expect(said).toEqual([]);
});

test('a network that goes on changing is not loaded for ever', async () => {
  const { page, loads } = pageLosing(LOST_TO_THE_NETWORK, LOST_TO_THE_NETWORK, LOST_TO_THE_NETWORK, LOST_TO_THE_NETWORK);
  await page.goto('/');
  expect(loads).toHaveLength(3);
});
