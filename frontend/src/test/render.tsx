import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, vi } from 'vitest';

import { ConfirmProvider } from '../lib/confirm';

// reason: React reads this global to run act() without warnings; the DOM types do not declare it.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: (() => void)[] = [];
let client: QueryClient;

// happy-dom never ends an animation: here each one ends as soon as it starts.
beforeEach(() => {
  vi.spyOn(Element.prototype, 'animate').mockImplementation(
    () => ({ cancel: () => {}, set onfinish(then: () => void) { then(); } }) as unknown as Animation
  );
});

afterEach(() => {
  mounted.splice(0).forEach((unmount) => unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

/** Mounts `ui` in the page with a fresh query cache; `rerender` swaps it in place. */
export async function render(ui: ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (node: ReactNode) => (
    <QueryClientProvider client={client}>
      <ConfirmProvider>{node}</ConfirmProvider>
    </QueryClientProvider>
  );
  await act(async () => root.render(wrap(ui)));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return {
    host,
    rerender: (node: ReactNode) => act(async () => root.render(wrap(node)))
  };
}

/** Answers every request from `routes`, keyed by method and path, with JSON; others get 404.
 *  No download is past unless `routes` says so. */
export function serve(routes: Record<string, { status?: number; body: unknown }>) {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    const call = `${init?.method ?? 'GET'} ${path}`;
    const route = routes[call] ?? (call === 'GET /api/history?search=' ? { body: { entries: [], more: false } } : undefined);
    return new Response(JSON.stringify(route?.body ?? { error: 'not found' }), { status: route ? (route.status ?? 200) : 404 });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Waits until no request is pending and the renders they cause are done. */
export const settle = () =>
  act(async () => {
    do await tick();
    while (client.isFetching() + client.isMutating() > 0);
    // The query library tells the components in a timer of its own.
    await tick();
  });

/** Types `text` in a field as a user does, so React sees the change. */
export function type(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** The open question, as title and text. */
export const question = () => document.querySelector('dialog[open]')?.querySelector('h2, p')?.parentElement?.textContent ?? null;

/** Answers the open question with its first button, which says yes, or the second. */
export async function answer(yes: boolean) {
  const buttons = document.querySelectorAll<HTMLButtonElement>('dialog[open] button');
  act(() => buttons[yes ? 0 : 1]!.click());
  await settle();
}

/** The button whose text contains `text`. */
export const button = (text: string) => {
  const found = [...document.querySelectorAll('button')].find((item) => item.textContent!.includes(text));
  if (!found) throw new Error(`no button "${text}"`);
  return found;
};
