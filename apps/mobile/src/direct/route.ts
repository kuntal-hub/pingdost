// How a new file leaves this phone (ADR 0056): over the nearby mesh (no Internet; ADR 0027),
// staged on the server, or pulled directly from this phone. The rule is shared with the web
// (`planSend` in @pingdost/file-transfer, tested there), and so is the wording.
export { planSend, type RefusedReason, type SendPlan } from '@pingdost/file-transfer';
export { directRefusalText as refusalText } from '@pingdost/chat-core';
