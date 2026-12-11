const SENSITIVE_PATTERNS: RegExp[] = [
  /\b(?:AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{16,})\b/i,
  /\b(?:\d[ -]*?){13,19}\b/, // Payment card numbers
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, // JWT tokens
  /(?:كلمة\s*المرور|كلمة\s*السر|الرقم\s*السري|رمز\s*التحقق|رقم\s*البطاقة|حساب\s*بنكي|password|passcode|pin\s*code|secret\s*key|api\s*key|private\s*key|cvv|otp|ssn)\s*[:=؟]?\s*\S+/i,
];

export function containsSensitivePersonalData(input: string): boolean {
  const text = (input || '').trim();
  if (!text) return false;
  return SENSITIVE_PATTERNS.some((pattern) => pattern.test(text));
}

export interface MemoryCandidate {
  category: 'profile' | 'preference' | 'goal' | 'interest' | 'custom';
  factKey: string;
  factValue: string;
}

/**
 * Extracts explicit, safe user-permitted memory facts ONLY when the user explicitly
 * asks the companion to remember something or shares benign preferences/name.
 */
export function extractSafeMemoryCandidate(userMessage: string): MemoryCandidate | null {
  const clean = (userMessage || '').replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > 260 || containsSensitivePersonalData(clean)) {
    return null;
  }

  // Explicit remember command in Arabic or English
  const rememberMatch =
    clean.match(/^(?:تذكر\s+(?:أنني|انني|إني|اني|أن|ان)|احفظ\s+(?:عني\s+(?:أن|ان)?|أنني|انني|أن|ان)|remember\s+(?:that\s+)?|save\s+(?:that\s+)?)\s*(.+)$/i);
  if (rememberMatch) {
    const fact = rememberMatch[1].trim().slice(0, 180);
    if (fact.length >= 3 && !containsSensitivePersonalData(fact)) {
      return {
        category: 'custom',
        factKey: `note_${fact.slice(0, 36).toLowerCase()}`,
        factValue: fact,
      };
    }
  }

  // User shares their name
  const nameMatch =
    clean.match(/^(?:اسمي|أنا\s+اسمي|ناديني|نادِني|my name is|call me)\s+([^\s،,.!?؟]{2,32})/i);
  if (nameMatch) {
    const name = nameMatch[1].trim();
    if (name && !/^(?:أنت|هو|هي|روبوت|مساعد)$/i.test(name)) {
      return {
        category: 'profile',
        factKey: 'user_name',
        factValue: name,
      };
    }
  }

  // User shares an interest or preference
  const prefMatch =
    clean.match(/^(?:أنا\s+أحب|أحب|أفضل|أهتم\s+بـ?|i like|i love|i prefer)\s+(.{3,90})$/i);
  if (prefMatch) {
    const pref = prefMatch[1].trim().replace(/[.!؟?]+$/, '');
    if (pref.length >= 3 && !containsSensitivePersonalData(pref)) {
      return {
        category: 'preference',
        factKey: `pref_${pref.slice(0, 32).toLowerCase()}`,
        factValue: pref,
      };
    }
  }

  return null;
}
