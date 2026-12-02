import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseBrokerReply, replySupportsRemoval, type ReplyOutcome } from './response-parser';

interface Labelled {
  text: string;
  expect: ReplyOutcome;
}

const CASES: Labelled[] = [
  { text: 'We have removed your record from our site.', expect: 'removed' },
  { text: 'Your information has been deleted.', expect: 'removed' },
  { text: 'The profile was suppressed and is no longer listed.', expect: 'removed' },
  { text: 'Opt-out complete. Your listing is no longer available.', expect: 'removed' },
  { text: 'Your deletion request has been processed.', expect: 'removed' },
  { text: 'We cannot remove this record without a court order.', expect: 'refused' },
  { text: "We can't delete your information because it is public record.", expect: 'refused' },
  { text: 'Your request was denied.', expect: 'refused' },
  { text: 'We are unable to process this request.', expect: 'refused' },
  { text: 'You are not eligible for removal.', expect: 'refused' },
  { text: 'Your record has not been removed.', expect: 'refused' },
  { text: 'We need additional information to verify your identity.', expect: 'more_info' },
  { text: 'Please provide a government-issued ID.', expect: 'more_info' },
  { text: 'We require proof of address before processing.', expect: 'more_info' },
  { text: 'We have received your request and will process it within 30 days.', expect: 'acknowledged' },
  { text: 'Your request is under review.', expect: 'acknowledged' },
  { text: 'It will be removed within 30 days.', expect: 'acknowledged' },
  { text: 'We may be able to remove it later.', expect: 'acknowledged' },
  { text: 'Thanks for your message.', expect: 'unknown' },
  { text: 'Hello.', expect: 'unknown' },
  { text: '', expect: 'unknown' },
  { text: '   \n\t ', expect: 'unknown' },
  { text: 'We have received your request but cannot remove the record.', expect: 'refused' },
  { text: 'We need your ID; the record will be removed afterwards.', expect: 'more_info' },
  { text: 'Record removed from our marketing list, not from search results.', expect: 'removed' },
];

describe('parseBrokerReply', () => {
  it('classifies every labelled reply', () => {
    for (const testCase of CASES) {
      assert.equal(
        parseBrokerReply(testCase.text).outcome,
        testCase.expect,
        `"${testCase.text.slice(0, 60)}"`
      );
    }
  });

  it('never treats an unknown reply as removal proof', () => {
    for (const text of ['Thanks for your message.', 'Hello.', '', '???', '<html></html>']) {
      const parsed = parseBrokerReply(text);
      assert.equal(parsed.outcome, 'unknown');
      assert.equal(replySupportsRemoval(parsed.outcome), false);
    }
  });

  it('is deterministic and side-effect free', () => {
    const text = 'We have removed your record.';
    assert.deepEqual(parseBrokerReply(text), parseBrokerReply(text));
  });

  it('only an explicit removal supports a confirmation', () => {
    for (const outcome of ['refused', 'more_info', 'acknowledged', 'unknown'] as const) {
      assert.equal(replySupportsRemoval(outcome), false, outcome);
    }
    assert.equal(replySupportsRemoval('removed'), true);
  });
});
