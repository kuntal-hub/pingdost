import { describe, expect, it } from 'vitest';

import { migratedDatabase } from '@/db/testing';
import { messageRecord } from '@pingdost/message-engine/testing';

import { SqliteEngineStore } from './sqlite-store';
import { StarRepo } from './starred';

describe('StarRepo (migration 015)', () => {
  it('keeps stars of messages still here, newest star first, and prunes the rest', async () => {
    const db = await migratedDatabase();
    const store = new SqliteEngineStore(db);
    const repo = new StarRepo(db, (work) => store.exclusive(work));
    const a = messageRecord({ conversationId: 'c1' });
    const b = messageRecord({ conversationId: 'c2' });
    await store.apply({ messages: [a, b] });

    await repo.add([
      { messageId: a.messageId, conversationId: 'c1', starredAt: 1 },
      { messageId: b.messageId, conversationId: 'c2', starredAt: 2 },
    ]);
    // Starring again keeps the first time.
    await repo.add([{ messageId: a.messageId, conversationId: 'c1', starredAt: 9 }]);
    expect(await repo.all()).toEqual([
      { messageId: b.messageId, conversationId: 'c2', starredAt: 2 },
      { messageId: a.messageId, conversationId: 'c1', starredAt: 1 },
    ]);

    // Its message deleted: not listed, and pruned.
    await store.apply({ deleteMessages: [b.messageId] });
    expect((await repo.all()).map((e) => e.messageId)).toEqual([a.messageId]);
    await repo.prune();
    const left = await db.getAllAsync<{ message_id: string }>(
      'SELECT message_id FROM starred_messages',
      [],
    );
    expect(left.map((r) => r.message_id)).toEqual([a.messageId]);

    await repo.remove([a.messageId, 'unknown']);
    expect(await repo.all()).toEqual([]);
  });
});
