// Routes by stage (ADR 0019, 0020): the pairing screen until this browser is linked, then the
// app: chats (list and conversation), new chat and group, contact and group info, message info,
// search, calls and settings. The app's code (engine, protocol, chat screens) loads on demand,
// so the pairing screen opens fast.
import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';

import { configError } from '@/config';
import { PairingPage } from '@/pairing/pairing-page';
import { useSession } from '@/session/session';

const AppShell = lazy(() => import('@/shell/app-shell').then((m) => ({ default: m.AppShell })));

function Loading() {
  return (
    <main className="flex min-h-screen items-center justify-center text-muted" aria-busy>
      Opening PingDost…
    </main>
  );
}

function Root() {
  const stage = useSession((state) => state.stage);
  if (configError) {
    return (
      <main className="mx-auto max-w-xl p-6">
        <h1 className="text-xl font-bold">PingDost is not configured</h1>
        <p className="mt-2 text-muted">{configError}</p>
      </main>
    );
  }
  if (stage === 'loading') return <Loading />;
  if (stage !== 'paired') return <PairingPage />;
  return (
    <Suspense fallback={<Loading />}>
      <AppShell />
    </Suspense>
  );
}

const page = (load: () => Promise<RouteObject['Component']>): Pick<RouteObject, 'lazy'> => ({
  lazy: async () => ({ Component: await load() }),
});

const router = createBrowserRouter([
  {
    path: '/',
    element: <Root />,
    children: [
      {
        ...page(() => import('@/shell/chats-page').then((m) => m.ChatsLayout)),
        children: [
          { index: true, ...page(() => import('@/shell/chats-page').then((m) => m.NoChatOpen)) },
          {
            path: 'chat/:conversationId',
            ...page(() => import('@/features/chats/chat-view').then((m) => m.ChatView)),
          },
        ],
      },
      {
        path: 'new',
        ...page(() => import('@/features/chats/new-chat').then((m) => m.NewChatPage)),
      },
      {
        path: 'new-group',
        ...page(() => import('@/features/chats/new-chat').then((m) => m.NewGroupPage)),
      },
      {
        path: 'contact/:userId',
        ...page(() => import('@/features/contact/contact-page').then((m) => m.ContactPage)),
      },
      {
        path: 'group/:groupId',
        ...page(() => import('@/features/groups/group-page').then((m) => m.GroupPage)),
      },
      {
        path: 'message/:messageId',
        ...page(() => import('@/features/chats/message-info').then((m) => m.MessageInfoPage)),
      },
      {
        path: 'search',
        ...page(() => import('@/features/chats/search-page').then((m) => m.SearchPage)),
      },
      {
        path: 'calls',
        ...page(() => import('@/features/calls/calls-page').then((m) => m.CallsPage)),
      },
      {
        path: 'games',
        ...page(() => import('@/features/games/games-page').then((m) => m.GamesPage)),
      },
      {
        path: 'games/ludo/setup',
        ...page(() => import('@/features/games/ludo/ludo-setup').then((m) => m.LudoSetupPage)),
      },
      {
        path: 'games/play/:gameId',
        ...page(() => import('@/features/games/game-page').then((m) => m.GamePage)),
      },
      {
        path: 'games/ludo',
        ...page(() => import('@/features/games/ludo/ludo-page').then((m) => m.LudoPage)),
      },
      {
        path: 'games/friends/:game',
        ...page(() => import('@/features/games/pick-chat-page').then((m) => m.PickChatPage)),
      },
      {
        path: 'games/pass/:game/setup',
        ...page(() => import('@/features/games/pass/pass-setup-page').then((m) => m.PassSetupPage)),
      },
      {
        path: 'games/pass/:game',
        ...page(() => import('@/features/games/pass/pass-page').then((m) => m.PassPage)),
      },
      {
        path: 'games/:game/setup',
        ...page(() => import('@/features/games/turn/turn-setup-page').then((m) => m.TurnSetupPage)),
      },
      {
        path: 'games/:game',
        ...page(() => import('@/features/games/turn/turn-page').then((m) => m.TurnPage)),
      },
      {
        path: 'settings',
        ...page(() => import('@/shell/settings-page').then((m) => m.SettingsPage)),
      },
      {
        path: 'circle',
        ...page(() => import('@/features/circle/circle-page').then((m) => m.CirclePage)),
      },
      {
        path: 'circle/settings',
        ...page(() =>
          import('@/features/circle/circle-settings-page').then((m) => m.CircleSettingsPage),
        ),
      },
      {
        path: 'transfers',
        ...page(() => import('@/features/attachments/transfers-page').then((m) => m.TransfersPage)),
      },
      {
        path: 'appearance',
        ...page(() =>
          import('@/features/appearance/appearance-page').then((m) => m.AppearancePage),
        ),
      },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

// A clicked notice with a page of its own (the service worker's `navigate`): routed in the app,
// so the tab keeps running (a reload would cut its transfers).
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as { type?: unknown; url?: unknown } | null;
    if (data?.type === 'navigate' && typeof data.url === 'string' && data.url.startsWith('/')) {
      void router.navigate(data.url);
    }
  });
}

export function App() {
  return <RouterProvider router={router} />;
}
