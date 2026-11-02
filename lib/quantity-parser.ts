/**
 * Kirana Voice Billing — Deterministic Colloquial Quantity Parser
 * 
 * Accurately parses regional Hinglish and colloquial North-Indian / Ranchi quantity phrases
 * (e.g. "1 paav", "dhai-sau gram", "sawa do kilo", "dedh kilo", "aadha darjan", "500 ml")
 * and normalizes them into standard numeric units matching the catalog item's base unit_type.
 * 
 * Also performs strict unit category compatibility checking (weight vs liquid vs count)
 * to reject nonsense inputs like "aadha kilo" for a packaged tea packet.
 */

export type CatalogUnitType = 'kg' | 'g' | 'litre' | 'piece' | 'packet';

export type UnitCategory = 'weight' | 'liquid' | 'count';

export interface ParseResult {
  valid: boolean;
  normalizedQuantity: number;
  targetUnit: CatalogUnitType;
  spokenLabel: string;
  category: UnitCategory;
  error?: string;
  errorMessage?: string;
}

const HINDI_NUMBER_WORDS: Record<string, number> = {
  'zero': 0,
  'shunya': 0,
  'sunya': 0,
  'aadha': 0.5,
  'adha': 0.5,
  'half': 0.5,
  'paav': 0.25,
  'dedh': 1.5,
  'derh': 1.5,
  'dhai': 2.5,
  'dhayi': 2.5,
  'ek': 1,
  'one': 1,
  'do': 2,
  'two': 2,
  'teen': 3,
  'three': 3,
  'chaar': 4,
  'char': 4,
  'four': 4,
  'paanch': 5,
  'panch': 5,
  'five': 5,
  'chhah': 6,
  'chhe': 6,
  'six': 6,
  'saat': 7,
  'seven': 7,
  'aath': 8,
  'eight': 8,
  'nau': 9,
  'nine': 9,
  'das': 10,
  'ten': 10,
  'gyarah': 11,
  'barah': 12,
  'terah': 13,
  'chaudah': 14,
  'pandrah': 15,
  'solah': 16,
  'satrah': 17,
  'atharah': 18,
  'unnees': 19,
  'bees': 20,
  'pachees': 25,
  'pachas': 50,
  'pachaas': 50,
  'sau': 100,
  'hazaar': 1000,
  'hazar': 1000,
};

export function getUnitCategory(unit: CatalogUnitType): UnitCategory {
  switch (unit) {
    case 'kg':
    case 'g':
      return 'weight';
    case 'litre':
      return 'liquid';
    case 'piece':
    case 'packet':
      return 'count';
  }
}

function invalidQuantityResult(
  rawText: string,
  category: UnitCategory,
  targetUnit: CatalogUnitType,
  code: string,
  message: string
): ParseResult {
  return {
    valid: false,
    normalizedQuantity: 0,
    targetUnit,
    spokenLabel: rawText,
    category,
    error: code,
    errorMessage: message,
  };
}

/**
 * Parses raw spoken quantity text into a numeric quantity and unit category.
 */
export function parseSpokenQuantity(rawText: string, catalogUnitType: CatalogUnitType): ParseResult {
  const targetCategory = getUnitCategory(catalogUnitType);
  if (!rawText || !rawText.trim()) {
    return invalidQuantityResult(rawText || '', targetCategory, catalogUnitType, 'EMPTY_QUANTITY', 'Quantity phrase cannot be empty');
  }

  // Normalize separators: replace underscores with spaces, and hyphens between words
  // with spaces while preserving negative numbers (e.g. "-1", "-2.5")
  const text = rawText
    .toLowerCase()
    .trim()
    .replace(/_/g, ' ')
    .replace(/(?<=[a-z0-9])\s*-\s*(?=[a-z])/gi, ' ')
    .replace(/([a-z])-([a-z0-9])/gi, '$1 $2')
    .replace(/(^|\s)-\s*(\d+)/g, '$1-$2');

  // Immediate fail-closed check: if the phrase contains an explicit leading non-positive number (e.g. "0 kilo", "-1 kg", "shunya packet", "0 paav"), fail closed
  const leadingNum = extractLeadingNumber(text);
  if (leadingNum !== null && leadingNum <= 0) {
    return invalidQuantityResult(
      rawText,
      targetCategory,
      catalogUnitType,
      'NON_POSITIVE_QUANTITY',
      `Quantity must be greater than zero. Received: "${rawText}"`
    );
  }

  // 1. Check for Dozen phrases ("ek darjan", "aadha darjan", "2 darjan")
  if (text.includes('darjan') || text.includes('dozen')) {
    if (targetCategory !== 'count') {
      return mismatchResult(rawText, 'count', targetCategory, catalogUnitType);
    }
    let count = 12;
    if (text.includes('aadha') || text.includes('adha') || text.includes('half')) {
      count = 6;
    } else {
      const extracted = extractLeadingNumber(text);
      if (extracted !== null) {
        if (extracted <= 0) {
          return invalidQuantityResult(
            rawText,
            'count',
            catalogUnitType,
            'NON_POSITIVE_QUANTITY',
            `Quantity must be greater than zero. Received: "${rawText}"`
          );
        }
        count = extracted * 12;
      } else {
        const cleanWords = text.trim().split(/\s+/);
        if (cleanWords.length === 1 && (cleanWords[0] === 'darjan' || cleanWords[0] === 'dozen')) {
          count = 12;
        } else {
          return invalidQuantityResult(
            rawText,
            'count',
            catalogUnitType,
            'UNRECOGNIZED_QUANTITY',
            `Could not recognize dozen quantity in "${rawText}"`
          );
        }
      }
    }
    return {
      valid: true,
      normalizedQuantity: count,
      targetUnit: catalogUnitType,
      spokenLabel: rawText,
      category: 'count',
    };
  }

  // 2. Colloquial Paav variants (1 paav = 0.25 kg)
  const paavMatch = text.match(/(?:(\S+)\s*)?paav/);
  if (paavMatch) {
    if (targetCategory !== 'weight') {
      return mismatchResult(rawText, 'weight', targetCategory, catalogUnitType);
    }
    const prefix = paavMatch[1];
    let multiplier = 1;
    if (prefix) {
      const extracted = extractLeadingNumber(prefix);
      if (extracted === null) {
        return invalidQuantityResult(
          rawText,
          'weight',
          catalogUnitType,
          'UNRECOGNIZED_QUANTITY',
          `Could not recognize paav multiplier in "${rawText}"`
        );
      }
      if (extracted <= 0) {
        return invalidQuantityResult(
          rawText,
          'weight',
          catalogUnitType,
          'NON_POSITIVE_QUANTITY',
          `Quantity must be greater than zero. Received: "${rawText}"`
        );
      }
      multiplier = extracted;
    }
    const kgAmount = round(multiplier * 0.25, 3);
    const normalized = catalogUnitType === 'kg' ? kgAmount : kgAmount * 1000;
    return {
      valid: true,
      normalizedQuantity: normalized,
      targetUnit: catalogUnitType,
      spokenLabel: rawText,
      category: 'weight',
    };
  }

  // 3. Explicit Gram phrases: "dhai sau gram", "dedh sau gram", "500 gm", "sau gram"
  // (Must be checked before compound kilos so "dhai sau gram" isn't parsed as 2.5 kg)
  if (text.includes('gram') || text.includes('gm') || text.includes('grm') || text.match(/\b\d+\s*g\b/)) {
    if (targetCategory !== 'weight') {
      return mismatchResult(rawText, 'weight', targetCategory, catalogUnitType);
    }

    let grams = 0;
    if (text.includes('dhai sau') || text.includes('dhaisau')) {
      grams = 250;
    } else if (text.includes('dedh sau') || text.includes('derh sau')) {
      grams = 150;
    } else if (text.includes('paanch sau') || text.includes('panch sau')) {
      grams = 500;
    } else if (text.includes('char sau') || text.includes('chaar sau')) {
      grams = 400;
    } else if (text.includes('teen sau')) {
      grams = 300;
    } else if (text.includes('do sau')) {
      grams = 200;
    } else if (text.match(/\bsau\b/) && !text.match(/\d/)) {
      grams = 100;
    } else {
      const extracted = extractLeadingNumber(text);
      if (extracted === null || extracted <= 0) {
        return invalidQuantityResult(
          rawText,
          'weight',
          catalogUnitType,
          extracted !== null && extracted <= 0 ? 'NON_POSITIVE_QUANTITY' : 'UNRECOGNIZED_QUANTITY',
          `Invalid gram quantity in "${rawText}"`
        );
      }
      grams = extracted;
    }

    if (grams <= 0) {
      return invalidQuantityResult(
        rawText,
        'weight',
        catalogUnitType,
        'NON_POSITIVE_QUANTITY',
        `Quantity must be greater than zero. Received: "${rawText}"`
      );
    }

    const normalized = catalogUnitType === 'kg' ? round(grams / 1000, 3) : grams;
    return {
      valid: true,
      normalizedQuantity: normalized,
      targetUnit: catalogUnitType,
      spokenLabel: rawText,
      category: 'weight',
    };
  }

  // 4. Standalone Paun kilo / Pauna kilo (0.75 kg)
  // Uses word boundaries so "paune do" doesn't trigger this!
  const paunMatch = text.match(/(?:(\S+)\s*)?(?:\bpaun\b|\bpauna\b)/);
  if (paunMatch && !text.includes('paune')) {
    if (targetCategory !== 'weight') {
      return mismatchResult(rawText, 'weight', targetCategory, catalogUnitType);
    }
    const prefix = paunMatch[1];
    let multiplier = 1;
    if (prefix) {
      const extracted = extractLeadingNumber(prefix);
      if (extracted !== null) {
        if (extracted <= 0) {
          return invalidQuantityResult(
            rawText,
            'weight',
            catalogUnitType,
            'NON_POSITIVE_QUANTITY',
            `Quantity must be greater than zero. Received: "${rawText}"`
          );
        }
        multiplier = extracted;
      }
    }
    const kgAmount = round(multiplier * 0.75, 3);
    const normalized = catalogUnitType === 'kg' ? kgAmount : kgAmount * 1000;
    return {
      valid: true,
      normalizedQuantity: normalized,
      targetUnit: catalogUnitType,
      spokenLabel: rawText,
      category: 'weight',
    };
  }

  // 5. Colloquial Compound Quantities:
  // - "sawa X" = X + 0.25
  // - "dedh" = 1.5
  // - "dhai" = 2.5
  // - "sadhe X" = X + 0.5
  // - "paune X" = X - 0.25
  const compoundMatch = text.match(/(sawa|sadhe|paune|dedh|derh|dhai)\s*(\d+|ek|do|teen|char|paanch|chhah|saat|aath|nau|das)?/);
  if (compoundMatch) {
    const prefix = compoundMatch[1];
    const baseWord = compoundMatch[2];
    let value = 0;

    if (prefix === 'dedh' || prefix === 'derh') {
      value = 1.5;
    } else if (prefix === 'dhai') {
      value = 2.5;
    } else {
      const baseNum = baseWord ? (HINDI_NUMBER_WORDS[baseWord] ?? parseFloat(baseWord) ?? 1) : 1;
      if (baseNum <= 0) {
        return invalidQuantityResult(
          rawText,
          targetCategory,
          catalogUnitType,
          'NON_POSITIVE_QUANTITY',
          `Quantity must be greater than zero. Received: "${rawText}"`
        );
      }
      if (prefix === 'sawa') value = baseNum + 0.25;
      else if (prefix === 'sadhe') value = baseNum + 0.5;
      else if (prefix === 'paune') value = baseNum - 0.25;
    }

    if (value <= 0) {
      return invalidQuantityResult(
        rawText,
        targetCategory,
        catalogUnitType,
        'NON_POSITIVE_QUANTITY',
        `Quantity must be greater than zero. Received: "${rawText}"`
      );
    }

    // Determine category based on keywords
    const detectedCategory = detectCategoryFromText(text, targetCategory);
    if (detectedCategory !== targetCategory) {
      return mismatchResult(rawText, detectedCategory, targetCategory, catalogUnitType);
    }

    let normalized = value;
    if (targetCategory === 'weight' && catalogUnitType === 'g') {
      normalized = value * 1000;
    }

    return {
      valid: true,
      normalizedQuantity: round(normalized, 3),
      targetUnit: catalogUnitType,
      spokenLabel: rawText,
      category: targetCategory,
    };
  }

  // 6. Explicit Liquid phrases: "ml", "mili litre", "litre", "liter"
  if (text.includes('litre') || text.includes('liter') || text.includes('ltr') || text.includes('ml')) {
    if (targetCategory !== 'liquid') {
      return mismatchResult(rawText, 'liquid', targetCategory, catalogUnitType);
    }

    let litres = 0;
    if (text.includes('ml')) {
      const extracted = extractLeadingNumber(text);
      if (extracted === null || extracted <= 0) {
        return invalidQuantityResult(
          rawText,
          'liquid',
          catalogUnitType,
          extracted !== null && extracted <= 0 ? 'NON_POSITIVE_QUANTITY' : 'UNRECOGNIZED_QUANTITY',
          `Invalid ml quantity in "${rawText}"`
        );
      }
      litres = extracted / 1000;
    } else if (text.includes('aadha') || text.includes('adha') || text.includes('half')) {
      litres = 0.5;
    } else {
      const extracted = extractLeadingNumber(text);
      if (extracted !== null) {
        if (extracted <= 0) {
          return invalidQuantityResult(
            rawText,
            'liquid',
            catalogUnitType,
            'NON_POSITIVE_QUANTITY',
            `Quantity must be greater than zero. Received: "${rawText}"`
          );
        }
        litres = extracted;
      } else {
        const cleanWords = text.trim().split(/\s+/);
        if (cleanWords.length === 1 && (['litre', 'liter', 'ltr'].includes(cleanWords[0]))) {
          litres = 1;
        } else {
          return invalidQuantityResult(
            rawText,
            'liquid',
            catalogUnitType,
            'UNRECOGNIZED_QUANTITY',
            `Could not recognize liquid quantity in "${rawText}"`
          );
        }
      }
    }

    if (litres <= 0) {
      return invalidQuantityResult(
        rawText,
        'liquid',
        catalogUnitType,
        'NON_POSITIVE_QUANTITY',
        `Quantity must be greater than zero. Received: "${rawText}"`
      );
    }

    return {
      valid: true,
      normalizedQuantity: round(litres, 3),
      targetUnit: catalogUnitType,
      spokenLabel: rawText,
      category: 'liquid',
    };
  }

  // 7. General Standard Forms: e.g. "aadha kilo", "1 kilo", "2 packet", "5 piece"
  const detectedCat = detectCategoryFromText(text, targetCategory);
  if (detectedCat !== targetCategory) {
    return mismatchResult(rawText, detectedCat, targetCategory, catalogUnitType);
  }

  let quantity: number | null = null;
  if (text.includes('aadha') || text.includes('adha') || text.includes('half')) {
    quantity = 0.5;
  } else {
    const extracted = extractLeadingNumber(text);
    if (extracted !== null) {
      if (extracted <= 0) {
        return invalidQuantityResult(
          rawText,
          targetCategory,
          catalogUnitType,
          'NON_POSITIVE_QUANTITY',
          `Quantity must be greater than zero. Received: "${rawText}"`
        );
      }
      quantity = extracted;
    } else {
      // Check if text is clean unit without quantity (e.g. exactly "kilo", "kg", "packet", "piece")
      const cleanWords = text.trim().split(/\s+/);
      const isCleanUnitOnly = cleanWords.length === 1 && (
        ['kilo', 'kg', 'packet', 'pkt', 'piece', 'pc', 'litre', 'liter'].includes(cleanWords[0])
      );
      if (isCleanUnitOnly) {
        quantity = 1;
      } else {
        return invalidQuantityResult(
          rawText,
          targetCategory,
          catalogUnitType,
          'UNRECOGNIZED_QUANTITY',
          `Could not recognize quantity from "${rawText}"`
        );
      }
    }
  }

  if (quantity === null || quantity <= 0 || isNaN(quantity)) {
    return invalidQuantityResult(
      rawText,
      targetCategory,
      catalogUnitType,
      'NON_POSITIVE_QUANTITY',
      `Quantity must be greater than zero. Received: "${rawText}"`
    );
  }

  if (targetCategory === 'weight' && catalogUnitType === 'g') {
    quantity = quantity * 1000;
  }

  const roundedQty = round(quantity, 3);
  if (roundedQty <= 0) {
    return invalidQuantityResult(
      rawText,
      targetCategory,
      catalogUnitType,
      'NON_POSITIVE_QUANTITY',
      `Quantity is below minimum supported precision (0.001) or non-positive: "${rawText}"`
    );
  }

  return {
    valid: true,
    normalizedQuantity: roundedQty,
    targetUnit: catalogUnitType,
    spokenLabel: rawText,
    category: targetCategory,
  };
}

function detectCategoryFromText(text: string, defaultCategory: UnitCategory): UnitCategory {
  if (text.includes('kilo') || text.includes('kg') || text.includes('gram') || text.includes('gm') || text.includes('paav')) {
    return 'weight';
  }
  if (text.includes('litre') || text.includes('liter') || text.includes('ltr') || text.includes('ml')) {
    return 'liquid';
  }
  if (text.includes('packet') || text.includes('pkt') || text.includes('piece') || text.includes('pc') || text.includes('dibba') || text.includes('darjan')) {
    return 'count';
  }
  return defaultCategory;
}

function extractLeadingNumber(text: string): number | null {
  const digitMatch = text.match(/([-+]?\d+(?:\.\d+)?)/);
  if (digitMatch) {
    const val = parseFloat(digitMatch[1]);
    return isNaN(val) ? null : val;
  }
  for (const [word, val] of Object.entries(HINDI_NUMBER_WORDS)) {
    const regex = new RegExp(`\\b${word}\\b`);
    if (regex.test(text)) {
      return val;
    }
  }
  return null;
}

function mismatchResult(
  rawText: string,
  spokenCategory: UnitCategory,
  targetCategory: UnitCategory,
  catalogUnit: CatalogUnitType
): ParseResult {
  return {
    valid: false,
    normalizedQuantity: 0,
    targetUnit: catalogUnit,
    spokenLabel: rawText,
    category: spokenCategory,
    error: 'UNIT_MISMATCH',
    errorMessage: `Unit mismatch: Spoken quantity "${rawText}" is for ${spokenCategory}, but item is sold in ${catalogUnit} (${targetCategory}).`,
  };
}

export function round(value: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round((value + Number.EPSILON) * factor) / factor;
}
