export interface NormalizedBarcode {
  /** Cleaned digits-only string as supplied (8, 12, 13, or 14 digits) */
  raw: string;
  /** Canonical EAN-13 (or EAN-8 / GTIN-14) representation */
  canonical: string;
  /** Format classification */
  format: "EAN-8" | "UPC-A" | "EAN-13" | "GTIN-14";
  /** Whether the GS1 Mod-10 check digit is valid */
  checkDigitValid: boolean;
  /** Candidate strings to query against DB (handles UPC-A 12 <-> EAN-13 0-padded) */
  candidates: string[];
  /** GS1 country/region hint derived from prefix (null if unknown/EAN-8) */
  gs1Region: string | null;
}

/**
 * Validates a GS1 GTIN (EAN-8, UPC-A, EAN-13, GTIN-14) check digit using Mod-10.
 */
export function isValidGs1CheckDigit(digits: string): boolean {
  if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits)) return false;
  const body = digits.slice(0, -1);
  const check = Number(digits[digits.length - 1]);
  let sum = 0;
  // Walk right-to-left from the rightmost payload digit: weights alternate 3, 1, 3, 1...
  for (let i = body.length - 1, pos = 0; i >= 0; i--, pos++) {
    const d = Number(body[i]);
    sum += pos % 2 === 0 ? d * 3 : d;
  }
  const expected = (10 - (sum % 10)) % 10;
  return check === expected;
}

/**
 * Maps standard GS1 3-digit prefixes to country/region names (Asia + major global).
 */
export function getGs1CountryHint(ean13: string): string | null {
  if (!/^\d{13}$/.test(ean13)) return null;
  const p3 = Number(ean13.slice(0, 3));

  if (p3 === 479) return "Sri Lanka";
  if (p3 === 890) return "India";
  if (p3 === 888) return "Singapore";
  if (p3 === 955) return "Malaysia";
  if (p3 === 885) return "Thailand";
  if (p3 === 899) return "Indonesia";
  if (p3 === 480) return "Philippines";
  if (p3 === 893) return "Vietnam";
  if (p3 === 896) return "Pakistan";
  if (p3 === 894) return "Bangladesh";
  if (p3 === 471) return "Taiwan";
  if (p3 === 489) return "Hong Kong";
  if (p3 === 880) return "South Korea";
  if ((p3 >= 450 && p3 <= 459) || (p3 >= 490 && p3 <= 499)) return "Japan";
  if (p3 >= 690 && p3 <= 699) return "China";
  if (p3 >= 930 && p3 <= 939) return "Australia";
  if (p3 >= 940 && p3 <= 949) return "New Zealand";
  if (p3 === 629) return "United Arab Emirates";
  if (p3 >= 0 && p3 <= 139) return "United States & Canada";
  if (p3 >= 300 && p3 <= 379) return "France";
  if (p3 >= 400 && p3 <= 440) return "Germany";
  if (p3 >= 500 && p3 <= 509) return "United Kingdom";
  if (p3 >= 800 && p3 <= 839) return "Italy";
  if (p3 >= 840 && p3 <= 849) return "Spain";
  if (p3 >= 870 && p3 <= 879) return "Netherlands";
  if (p3 >= 760 && p3 <= 769) return "Switzerland";

  return null;
}

/**
 * Normalizes a raw barcode string (strips whitespace/hyphens) and generates
 * equivalent lookup candidates (e.g. UPC-A 12-digit <-> 0-prefixed EAN-13).
 * Returns null if the input does not match EAN-8 / UPC-A / EAN-13 / GTIN-14 length.
 */
export function normalizeBarcode(input: string): NormalizedBarcode | null {
  if (typeof input !== "string") return null;
  const digits = input.replace(/[\s-]+/g, "").trim();
  if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits)) {
    return null;
  }

  let format: NormalizedBarcode["format"];
  let canonical = digits;
  const candidateSet = new Set<string>([digits]);

  if (digits.length === 8) {
    format = "EAN-8";
  } else if (digits.length === 12) {
    format = "UPC-A";
    canonical = `0${digits}`;
    candidateSet.add(canonical);
    candidateSet.add(`00${digits}`);
  } else if (digits.length === 13) {
    format = "EAN-13";
    if (digits.startsWith("0")) {
      candidateSet.add(digits.slice(1)); // 12-digit UPC-A equivalent
    }
    candidateSet.add(`0${digits}`); // 14-digit GTIN-14 equivalent
  } else {
    format = "GTIN-14";
    if (digits.startsWith("0")) {
      const ean13 = digits.slice(1);
      canonical = ean13;
      candidateSet.add(ean13);
      if (ean13.startsWith("0")) {
        candidateSet.add(ean13.slice(1));
      }
    }
  }

  const checkDigitValid = isValidGs1CheckDigit(digits);
  const gs1Region =
    canonical.length === 13 ? getGs1CountryHint(canonical) : null;

  return {
    raw: digits,
    canonical,
    format,
    checkDigitValid,
    candidates: Array.from(candidateSet),
    gs1Region,
  };
}

/**
 * Extracts a valid 8 or 12-14 digit barcode string from an unknown raw field,
 * or returns null if absent/invalid.
 */
export function extractValidBarcode(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).replace(/[\s-]+/g, "").trim();
  if (!/^(?:\d{8}|\d{12,14})$/.test(s)) return null;
  // Reject obvious dummy/placeholder codes like 00000000 or 1111111111111
  if (/^(\d)\1+$/.test(s)) return null;
  return s;
}
