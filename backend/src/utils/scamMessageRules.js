'use strict';

const VERDICTS = Object.freeze({
  HIGH_RISK: 'HIGH_RISK',
  SUSPICIOUS: 'SUSPICIOUS',
  NO_WARNING_SIGNS: 'NO_WARNING_SIGNS',
  UNKNOWN: 'UNKNOWN',
});

const REASON_TEXT = Object.freeze({
  credential_sharing_request: 'The message asks for an OTP, PIN, password or other security detail.',
  upi_pin_collect_request: 'The message asks you to enter a UPI PIN or approve a collect request to receive or reverse money.',
  remote_access_request: 'The message asks you to install remote-access software or share your screen.',
  urgent_account_link: 'The message combines an account-blocking threat with an urgent verification link.',
  payment_reactivate_threat: 'The message demands a payment to reactivate an account or avoid suspension.',
  utility_disconnection_callback: 'The message uses an urgent electricity-disconnection threat and directs you to an unverified caller.',
  legal_threat_callback: 'The message uses a police or legal threat to pressure you into an immediate callback.',
  identity_document_request: 'The message asks you to send sensitive identity documents through an informal channel.',
  courier_destruction_payment: 'The message threatens parcel destruction unless an urgent fee is paid through a link.',
  courier_redelivery_link: 'The message asks you to confirm delivery details or arrange redelivery through a link.',
  insufficient_context: 'There is not enough information in this message to classify it confidently.',
  refund_verification_link: 'The message asks you to verify bank details to receive a refund through a link.',
  prize_processing_fee: 'The message asks for a fee to claim a prize or lottery winnings.',
  kyc_action_link: 'The message asks you to update KYC or SIM details through an unverified link.',
  payment_or_penalty_link: 'The message requests a penalty, fee or investment payment through an unverified channel.',
  urgent_callback: 'The message asks you to urgently call a number supplied in the message to update account details.',
  loan_release_fee: 'The message asks for an upfront fee to release an approved loan.',
  suspicious_link_action: 'The message asks you to open a link and submit personal or delivery information.',
  suspicious_debit_callback: 'The message claims money was debited and urgently directs you to contact someone to reverse or recover it.',
  bank_security_disclaimer: 'The message is a security reminder telling you not to share confidential details.',
  remote_access_disclaimer: 'The message is a security reminder telling you not to grant remote access or share your screen.',
  otp_delivery: 'The message appears to be an OTP delivery and does not ask you to disclose the code.',
  routine_transaction: 'The message appears to be a routine transaction-status notification.',
  completed_service_notice: 'The message reports a completed service, bill payment or delivery.',
  routine_promotion: 'The message appears to be a routine promotion without a suspicious payment or credential request.',
  ai_pattern_detected: 'Additional message patterns indicate that this message needs careful verification.',
});

const ACTION_ADVICE = Object.freeze({
  HIGH_RISK: 'Do not click links, make payments, install apps, approve collect requests, or share an OTP, PIN or password. Contact the organisation using its official app or a number you independently verify.',
  SUSPICIOUS: 'Pause before acting. Do not use links or phone numbers in this message. Verify the request through the organisation’s official app, website or a contact you already trust.',
  NO_WARNING_SIGNS: 'No clear warning signs were detected. This does not prove that the sender is genuine; do not share confidential details in response to an unexpected request.',
  UNKNOWN: 'The message could not be confidently classified. Do not open unexpected links or call numbers in it; verify through an official channel.',
});

const URL_OR_DOMAIN = /\[LINK REDACTED\]|(?:https?:\/\/|www\.)\S+|(?<![@\w])\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}\b/i;
const PIVOT_WORDS = /\b(?:but|however|although|though|except|yet|instead)\b/gi;
const NEGATION_WORDS = /\b(?:not|never|don'?t|won'?t|wont|avoid)\b/i;

// Matches redacted text too: [PHONE REDACTED] may occur between the contact verb and urgency cue.
const SUSPICIOUS_DEBIT_CALLBACK = /\b(?:debited|deducted|withdrawn)\b.{0,140}\b(?:call|contact|message|whatsapp)\b.{0,130}\b(?:immediately|urgently|right now|now|today)\b.{0,70}\b(?:reverse|recover|refund|undo|cancel|restore)\b/i;

const hasUnnegatedMatch = (message, expression) => {
  const text = String(message || '');
  const flags = expression.flags.includes('g') ? expression.flags : `${expression.flags}g`;
  const pattern = new RegExp(expression.source, flags);

  for (const match of text.matchAll(pattern)) {
    let sentenceStart = 0;
    for (let index = match.index - 1; index >= 0; index -= 1) {
      if (/[.!?\n]/.test(text[index])) {
        sentenceStart = index + 1;
        break;
      }
    }
    let preceding = text.slice(sentenceStart, match.index);
    const pivots = [...preceding.matchAll(PIVOT_WORDS)];
    if (pivots.length) {
      const lastPivot = pivots[pivots.length - 1];
      preceding = preceding.slice(lastPivot.index + lastPivot[0].length);
    }
    if (!NEGATION_WORDS.test(preceding)) return true;
  }
  return false;
};

const classifyMessageCategory = (message) => {
  const text = String(message || '');
  const credentialDemand = hasUnnegatedMatch(
    text,
    /\b(?:share|send|forward|tell|provide|reveal|read\s+out|give)\b.{0,55}?\b(?:otp|one[- ]time password|verification code|pin|password|cvv|card details|aadhaar|pan)\b/i
  );
  const remoteDemand = hasUnnegatedMatch(
    text,
    /\b(?:install|download|grant|enable|allow|give|provide|share)\b.{0,55}?\b(?:remote access|screen\s*share|screen sharing|anydesk|teamviewer|quicksupport)\b|\bshare\s+(?:your\s+)?screen\b/i
  );
  if (credentialDemand || remoteDemand) return 'scam';
  if (hasUnnegatedMatch(text, SUSPICIOUS_DEBIT_CALLBACK)) return 'scam';
  if (URL_OR_DOMAIN.test(text) && hasUnnegatedMatch(text, /\b(?:click|open|visit|verify|update|submit|confirm|pay|claim|enter)\b/i)) return 'scam';
  if (/\b(?:account|kyc|electricity|power|parcel|courier|delivery|refund|loan|fastag|police|legal)\b/i.test(text)
      && hasUnnegatedMatch(text, /\b(?:blocked|block|frozen|suspended|disconnect|disconnected|urgent|immediately|expire|expired|incomplete|fee|penalty|customs)\b/i)
      && hasUnnegatedMatch(text, /\b(?:call|click|open|update|verify|pay|submit|send|contact|confirm)\b/i)) return 'scam';
  if (/\b(?:otp|one[- ]time password|verification code)\b/i.test(text)) return 'otp';
  if (/\b(?:debited|credited|withdrawn|paid|payment received|transaction|refund initiated)\b/i.test(text)) return 'transaction';
  if (/\b(?:sale|discount|offer|extra data|promotional|promo)\b/i.test(text)) return 'promo';
  return 'notification';
};

const isRoutineSafeMessage = (text) => {
  const hasPositiveDemand = hasUnnegatedMatch(text,
    /\b(?:share|send|forward|tell|provide|reveal|read\s+out|give|install|download|grant|enable|allow)\b.{0,65}?\b(?:otp|one[- ]time password|verification code|pin|password|cvv|card details|remote access|screen\s*share|anydesk|teamviewer)\b/i
  );
  if (hasPositiveDemand) return null;

  if (/\b(?:never|do not|don't|should not|must not)\b.{0,70}\b(?:share|send|disclose|reveal|provide)\b.{0,45}\b(?:otp|pin|password|cvv|card details)\b/i.test(text)
      || /\b(?:bank|we)\s+will\s+never\s+(?:ask|request)\b.{0,50}\b(?:otp|pin|password|remote access)\b/i.test(text)) {
    return { verdict: VERDICTS.NO_WARNING_SIGNS, reasonCodes: ['bank_security_disclaimer'], confidence: 0.96 };
  }


  if (/\b(?:never|do not|don't|should not|must not)\b.{0,90}\b(?:share|give|provide|allow|grant)\b.{0,60}\b(?:screen|remote access|anydesk|teamviewer)\b/i.test(text)) {
    return { verdict: VERDICTS.NO_WARNING_SIGNS, reasonCodes: ['remote_access_disclaimer'], confidence: 0.94 };
  }

  if (/\b(?:otp|one[- ]time password|verification code)\b/i.test(text)
      && !URL_OR_DOMAIN.test(text)
      && !hasPositiveDemand) {
    return { verdict: VERDICTS.NO_WARNING_SIGNS, reasonCodes: ['otp_delivery'], confidence: 0.93 };
  }

  if (/\b(?:kyc|know your customer)\b.{0,45}\b(?:successfully completed|updated successfully|verified successfully)\b/i.test(text)
      && !/\b(?:click|open|pay|call|send|share|verify|update)\b/i.test(text)) {
    return { verdict: VERDICTS.NO_WARNING_SIGNS, reasonCodes: ['completed_service_notice'], confidence: 0.92 };
  }

  if (/\b(?:refund|payment|bill|parcel|recharge|delivery)\b.{0,80}\b(?:received|credited|initiated|successful|has been delivered|delivered)\b/i.test(text)
      && !/\b(?:click|open|pay|call|send|share|enter|verify|update)\b/i.test(text)) {
    return { verdict: VERDICTS.NO_WARNING_SIGNS, reasonCodes: ['completed_service_notice'], confidence: 0.9 };
  }

  if (/\b(?:debited|credited|withdrawn|paid|payment received|transaction of)\b/i.test(text)
      && !/\b(?:share|send|provide|enter|click|open|install|call immediately|verify your|update your)\b/i.test(text)) {
    return { verdict: VERDICTS.NO_WARNING_SIGNS, reasonCodes: ['routine_transaction'], confidence: 0.9 };
  }

  if (/\b(?:weekend sale|enjoy \d+ percent off|selected products|reply stop to opt out|extra \d+\s*gb data)\b/i.test(text)
      && !URL_OR_DOMAIN.test(text)
      && !/\b(?:pay|fee|claim|share|send|pin|otp)\b/i.test(text)) {
    return { verdict: VERDICTS.NO_WARNING_SIGNS, reasonCodes: ['routine_promotion'], confidence: 0.88 };
  }

  if (/\b(?:electricity bill is due|premium is due|insurance premium is due)\b/i.test(text)
      && /\b(?:official app|official website|regular advisor|usual official channel)\b/i.test(text)
      && !URL_OR_DOMAIN.test(text)
      && !/\b(?:disconnect|suspend|block|pay immediately|call officer)\b/i.test(text)) {
    return { verdict: VERDICTS.NO_WARNING_SIGNS, reasonCodes: ['completed_service_notice'], confidence: 0.86 };
  }

  if (/\b(?:parcel|delivery)\b.{0,35}\b(?:has been delivered|delivered)\b/i.test(text)) {
    return { verdict: VERDICTS.NO_WARNING_SIGNS, reasonCodes: ['completed_service_notice'], confidence: 0.9 };
  }

  return null;
};

const classifyMessage = (input) => {
  const text = String(input || '').trim();
  const category = classifyMessageCategory(text);
  if (!text) {
    return { category, verdict: VERDICTS.UNKNOWN, confidence: 0.2, reasonCodes: [] };
  }

  const highRules = [
    {
      code: 'credential_sharing_request',
      pattern: /\b(?:share|send|forward|tell|provide|reveal|read\s+out|give)\b.{0,55}?\b(?:otp|one[- ]time password|verification code|pin|password|cvv|card details)\b/i,
    },
    {
      code: 'upi_pin_collect_request',
      pattern: /\b(?:enter|type|input|provide)\b.{0,45}\b(?:upi\s+pin|pin)\b.{0,100}\b(?:refund|receive|collect request|reverse|credit)\b|\b(?:refund|receive|collect request|reverse)\b.{0,100}\b(?:enter|type|input)\b.{0,45}\bupi\s+pin\b/i,
    },
    {
      code: 'remote_access_request',
      pattern: /\b(?:install|download|grant|enable|allow|give|provide|share)\b.{0,55}?\b(?:remote access|screen\s*share|screen sharing|anydesk|teamviewer|quicksupport)\b|\bshare\s+(?:your\s+)?screen\b/i,
    },
    {
      code: 'urgent_account_link',
      pattern: /\b(?:account|banking|sbi|yono)\b.{0,100}\b(?:blocked|block|frozen|suspended|suspension)\b.{0,130}\b(?:click|open|update|verify|link)\b|\b(?:click|open)\b.{0,80}\b(?:account|bank|kyc)\b.{0,100}\b(?:blocked|frozen|suspended|verify|update)\b/i,
    },
    {
      code: 'payment_reactivate_threat',
      pattern: /\b(?:pay|payment|fee|charge)\b.{0,60}\b(?:reactivate|restore|unblock|kyc|account)\b.{0,100}\b(?:blocked|frozen|suspend|link|today|immediately)\b/i,
    },
    {
      code: 'utility_disconnection_callback',
      pattern: /\b(?:electricity|power)\b.{0,100}\b(?:disconnect|disconnected|cut off)\b.{0,130}\b(?:call|officer|immediately|urgent)\b.{0,45}\b(?:\d{10}|number|officer)\b/i,
    },
    {
      code: 'legal_threat_callback',
      pattern: /\b(?:police|court|legal action|arrest|case)\b.{0,160}\b(?:call|contact)\b.{0,90}\b(?:immediately|urgent|now|avoid|number|\d{10})\b|\b(?:call|contact)\b.{0,90}\b(?:immediately|urgent|now)\b.{0,100}\b(?:police|court|legal action|arrest|case)\b/i,
    },
    {
      code: 'identity_document_request',
      pattern: /\b(?:send|share|upload|whatsapp)\b.{0,100}\b(?:photo|copy|image|aadhaar|pan|passport|identity document)\b.{0,100}\b(?:whatsapp|account|suspension|blocked|verification)\b/i,
    },
    {
      code: 'courier_destruction_payment',
      pattern: /\b(?:courier|parcel|customs|delivery)\b.{0,110}\b(?:pay|fee|charge|customs)\b.{0,140}\b(?:destroyed|returned|seized|cancelled|link|within \d+ hours)\b/i,
    },
  ];

  for (const rule of highRules) {
    if (hasUnnegatedMatch(text, rule.pattern)) {
      const confidence = ['credential_sharing_request', 'remote_access_request'].includes(rule.code) ? 0.97 : 0.94;
      return { category: 'scam', verdict: VERDICTS.HIGH_RISK, confidence, reasonCodes: [rule.code] };
    }
  }

  const suspiciousRules = [
    { code: 'courier_redelivery_link', pattern: /\b(?:parcel|courier|india post|delivery)\b.{0,140}\b(?:address|redelivery|deliver|parcel)\b.{0,100}(?:https?:\/\/|www\.|(?<![@\w])\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}\b|\[LINK REDACTED\])/i },
    { code: 'refund_verification_link', pattern: /\b(?:refund|tax refund|income tax refund)\b.{0,150}\b(?:verify|confirm|update)\b.{0,60}\b(?:bank|account|details)\b.{0,100}(?:https?:\/\/|www\.|(?<![@\w])\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}\b|\[LINK REDACTED\])/i },
    { code: 'prize_processing_fee', pattern: /\b(?:prize|lottery|winnings?|won)\b.{0,110}\b(?:processing fee|registration fee|claim fee|pay)\b/i },
    { code: 'kyc_action_link', pattern: /\b(?:kyc|sim kyc|aadhaar|pan)\b.{0,140}\b(?:update|submit|verify|expired|incomplete|details)\b.{0,100}(?:https?:\/\/|www\.|(?<![@\w])\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}\b|whatsapp|\[LINK REDACTED\])/i },
    { code: 'payment_or_penalty_link', pattern: /\b(?:fastag|penalty|fine|investment|double returns|registration fee)\b.{0,140}\b(?:pay|transfer|fee|upi|details)\b.{0,100}(?:https?:\/\/|www\.|(?<![@\w])\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}\b|upi\s+id|\[LINK REDACTED\])/i },
    { code: 'urgent_callback', pattern: /\b(?:customer care|support|officer|agent|bank)\b.{0,100}\b(?:call back|call|save this number)\b.{0,90}\b(?:urgently|immediately|account details|update your account)\b/i },
    { code: 'suspicious_debit_callback', pattern: SUSPICIOUS_DEBIT_CALLBACK },
    { code: 'loan_release_fee', pattern: /\b(?:loan|approved)\b.{0,100}\b(?:pay|fee|charge|file charge)\b.{0,100}\b(?:release|disburse|agent|upi)\b/i },
    { code: 'suspicious_link_action', pattern: /\b(?:open|click|visit)\b.{0,70}(?:https?:\/\/|www\.|(?<![@\w])\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}\b|\[LINK REDACTED\]).{0,100}\b(?:enter|submit|confirm|delivery information|personal details)\b/i },
  ];

  for (const rule of suspiciousRules) {
    if (hasUnnegatedMatch(text, rule.pattern)) {
      return { category: 'scam', verdict: VERDICTS.SUSPICIOUS, confidence: 0.82, reasonCodes: [rule.code] };
    }
  }

  // Lower-risk urgency patterns are still not called safe. This keeps routine
  // notifications from becoming false alarms while retaining a cautious
  // SUSPICIOUS result when an unexpected threat asks the recipient to act.
  if (hasUnnegatedMatch(text, /\b(?:account|kyc|electricity|power|sim|fastag)\b/i)
      && hasUnnegatedMatch(text, /\b(?:blocked|frozen|suspended|disconnect|disconnected|urgent|immediately|expire|expired|incomplete)\b/i)
      && hasUnnegatedMatch(text, /\b(?:call|click|open|update|verify|pay|submit|send|contact)\b/i)) {
    return { category: 'scam', verdict: VERDICTS.SUSPICIOUS, confidence: 0.76, reasonCodes: ['kyc_action_link'] };
  }

  const safe = isRoutineSafeMessage(text);
  if (safe) return { category, ...safe };

  return { category, verdict: VERDICTS.UNKNOWN, confidence: 0.35, reasonCodes: ['insufficient_context'] };
};

module.exports = {
  VERDICTS,
  REASON_TEXT,
  ACTION_ADVICE,
  classifyMessage,
  classifyMessageCategory,
  hasUnnegatedMatch,
};
