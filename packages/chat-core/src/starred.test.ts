import { describe, expect, it } from 'vitest';

import { messageRecord } from '@pingdost/message-engine/testing';

import {
  clearChatPrompt,
  starAction,
  starNotice,
  starrable,
  starredList,
  staleStars,
} from './starred';

const text = (messageId: string, sortAt: number) => messageRecord({ messageId, sortAt });

describe('starred messages', () => {
  it('stars messages people wrote, never notices or deleted ones', () => {
    expect(starrable(messageRecord({ kind: 'text' }))).toBe(true);
    expect(starrable(messageRecord({ kind: 'system' }))).toBe(false);
    expect(starrable(messageRecord({ kind: 'deleted' }))).toBe(false);
  });

  it('unstars only when every starrable message is starred', () => {
    const a = text('a', 1);
    const b = text('b', 2);
    const notice = messageRecord({ messageId: 'n', kind: 'system' });
    expect(starAction([a, b], (id) => id === 'a')).toBe('star');
    expect(starAction([a, b, notice], () => false)).toBe('star');
    expect(starAction([a, b, notice], (id) => id !== 'n')).toBe('unstar');
    expect(starAction([notice], () => false)).toBeNull();
    expect(starAction([], () => false)).toBeNull();
  });

  it('lists what is still there, newest first, and finds stale stars', () => {
    const old = text('old', 1);
    const recent = text('recent', 5);
    const gone = messageRecord({ messageId: 'gone', kind: 'deleted', sortAt: 9 });
    const found = [old, undefined, recent, gone];
    expect(starredList(found).map((m) => m.messageId)).toEqual(['recent', 'old']);
    const entries = ['old', 'missing', 'recent', 'gone'].map((messageId) => ({
      messageId,
      conversationId: 'c',
      starredAt: 0,
    }));
    expect(staleStars(entries, found)).toEqual(['missing', 'gone']);
  });

  it('words the notices and the Clear chat question', () => {
    expect(starNotice('star', 1)).toBe('Message starred');
    expect(starNotice('star', 3)).toBe('3 messages starred');
    expect(starNotice('unstar', 2)).toBe('Stars removed from 2 messages');
    expect(clearChatPrompt(0, 'phone')).toMatchObject({ askKeep: false });
    expect(clearChatPrompt(0, 'phone').message).not.toContain('starred');
    const many = clearChatPrompt(4, 'browser');
    expect(many.askKeep).toBe(true);
    expect(many.message).toContain('from this browser');
    expect(many.message).toContain('Also delete the 4 starred messages?');
    expect(clearChatPrompt(1, 'phone').message).toContain('Also delete the starred message?');
  });
});
