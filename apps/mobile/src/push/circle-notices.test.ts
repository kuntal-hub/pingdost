import { describe, expect, it } from 'vitest';

import type { CircleActivityEntry } from '@pingdost/chat-core';

import { circleNotices } from './circle-notices';

function entry(kind: CircleActivityEntry['kind'], userId: string, name: string) {
  return { id: `${kind}:${userId}:1`, kind, userId, name, avatarUrl: null, at: 1 };
}

const ON = { circleRequests: true, circleAccepted: true };

describe('circleNotices', () => {
  it('announces a new request', () => {
    expect(circleNotices([entry('request', 'r1', 'Ravi')], ON)).toEqual([
      {
        identifier: 'circle-request:r1',
        title: 'Circle request',
        body: 'Ravi wants to join your circle',
        data: { circle: 'requests' },
      },
    ]);
  });

  it('announces an accepted request', () => {
    expect(circleNotices([entry('accepted', 'm1', 'Mia')], ON)).toEqual([
      {
        identifier: 'circle-accepted:m1',
        title: 'Added to your circle',
        body: 'Mia accepted your request. You can message each other now.',
        data: { circle: 'members', userId: 'm1' },
      },
    ]);
  });

  it('leaves out requests when New requests is off', () => {
    const entries = [entry('request', 'r1', 'Ravi'), entry('accepted', 'm1', 'Mia')];
    const notices = circleNotices(entries, { circleRequests: false, circleAccepted: true });
    expect(notices.map((n) => n.identifier)).toEqual(['circle-accepted:m1']);
  });

  it('leaves out accepts when Accepted requests is off', () => {
    const entries = [entry('request', 'r1', 'Ravi'), entry('accepted', 'm1', 'Mia')];
    const notices = circleNotices(entries, { circleRequests: true, circleAccepted: false });
    expect(notices.map((n) => n.identifier)).toEqual(['circle-request:r1']);
  });

  it('never pops up for people joining or leaving', () => {
    expect(circleNotices([entry('joined', 'j', 'Jo'), entry('left', 'l', 'Lee')], ON)).toEqual([]);
  });
});
