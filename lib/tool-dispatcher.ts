/**
 * Kirana Voice Billing — Tool Dispatcher & Handlers
 * 
 * Implements the 6 core function tools defined in HLD §3.3:
 * 1. add_line_item: Resolves item, parses colloquial quantity, snapshots price, commits to session_items
 * 2. edit_last_line_item: Corrects or deletes the most recent line on the active bill
 * 3. update_catalog_price: Permanently updates item catalog rate and logs to price_history
 * 4. close_bill: Computes final total and marks active session closed
 * 5. open_session: Reopens / switches to a customer session by today's token number
 * 6. start_new_bill: Atomically generates next daily sequential token (Asia/Kolkata)
 * 
 * Enforces structured return contracts and maps the appropriate synthetic earcon cue
 * ('chime' for success, 'warning' for miss/ambiguous/mismatch) per HLD §3.6.
 */

import { getServerSupabase } from './supabase/server';
import { resolveItem, ResolveResult, ResolvedItem, trigramSimilarity } from './item-resolver';
import { parseSpokenQuantity, CatalogUnitType, getUnitCategory } from './quantity-parser';
import { parsePricePhrase } from './price-parser';
import { EarconType } from './audio/earcon';
import { CatalogItem, addDynamicCatalogItem, clearDynamicCatalogItems, getAllCatalogItems } from './catalog-data';
import { claimPendingConfirmation } from './pending-item-confirmations';
import { calculateLineTotal, inferSellingMode, SellingMode } from './billing/pricing';
import { resolveCatalogRate, CanonicalCatalogUnit } from './billing/catalog-rate';
import { claimPendingCatalogConfirmation } from './pending-catalog-confirmations';

// Shared in-memory store for fallback/offline/test mode
export interface InMemorySessionRecord extends SessionContext {
  subtotal: number;
  createdAt: string;
}

interface GlobalInMemoryStore {
  sessionItems: Map<string, any[]>;
  sessions: Map<string, InMemorySessionRecord>;
  catalogPrices: Map<string, number>;
  priceHistory: Array<{
    item_id: string;
    old_price: number;
    new_price: number;
    created_at: string;
  }>;
  tokenCounter: number;
}

const g = globalThis as unknown as { __kiranaInMemoryStore?: GlobalInMemoryStore };
if (!g.__kiranaInMemoryStore) {
  g.__kiranaInMemoryStore = {
    sessionItems: new Map<string, any[]>(),
    sessions: new Map<string, InMemorySessionRecord>(),
    catalogPrices: new Map<string, number>(),
    priceHistory: [],
    tokenCounter: 0,
  };
}
const sharedStore = g.__kiranaInMemoryStore;

export const IN_MEMORY_SESSION_ITEMS = sharedStore.sessionItems;
export const IN_MEMORY_SESSIONS = sharedStore.sessions;
export const IN_MEMORY_CATALOG_PRICES = sharedStore.catalogPrices;
export const IN_MEMORY_PRICE_HISTORY = sharedStore.priceHistory;

export function resetInMemoryStore(): void {
  IN_MEMORY_SESSION_ITEMS.clear();
  IN_MEMORY_SESSIONS.clear();
  IN_MEMORY_CATALOG_PRICES.clear();
  IN_MEMORY_PRICE_HISTORY.length = 0;
  sharedStore.tokenCounter = 0;
  clearDynamicCatalogItems();
}

export interface SessionContext {
  sessionId: string;
  customerNumber: number;
  sessionDate: string;
  status: 'open' | 'closed' | 'resumed' | 'finalized';
  customerName?: string | null;
}

export interface ToolExecutionResult {
  status: 'ok' | 'not_found' | 'ambiguous' | 'unit_mismatch' | 'no_active_session' | 'error';
  message?: string;
  earcon: EarconType;
  data?: any;
  contextUpdate?: Partial<SessionContext>;
}

/**
 * Tool definitions conforming to Gemini Live API schema (HLD §3.3)
 */
export const GEMINI_TOOL_DECLARATIONS = [
  {
    name: 'add_line_item',
    description: 'Append a priced line item to the active bill when the shopkeeper names one item and a customer purchase quantity (e.g. "gota sarso 25 ka 250g" WITHOUT an add/register verb is a bill line). Do NOT call this if the shopkeeper says "database me add karo", "add karo", "register karo", "daal do", or "jod do" with a unit rate or pack price (e.g. "gota sarso ko database me add karo, Rs. 25 ka 250g") — call register_catalog_item instead.',
    parameters: {
      type: 'OBJECT',
      properties: {
        item_name: {
          type: 'STRING',
          description: 'Spoken item name, romanized Hinglish (e.g. "chini", "aata", "sarson tel", "maggi"). Never Devanagari.',
        },
        quantity_text: {
          type: 'STRING',
          description: 'Raw spoken quantity phrase, romanized, unmodified (e.g. "aadha kilo", "1 paav", "dhai sau gram", "2 packet").',
        },
        price_override: {
          type: 'STRING',
          description: 'Optional negotiated unit price or phrase for this line item only (e.g. "70", "nabbe", "pachpan rupaye", "rate 35"). Do not use for permanent rate changes.',
        },
      },
      required: ['item_name', 'quantity_text'],
    },
  },
  {
    name: 'edit_last_line_item',
    description: 'Correct or delete the most recently added line on the active bill.',
    parameters: {
      type: 'OBJECT',
      properties: {
        correction_type: {
          type: 'STRING',
          description: 'The type of correction to apply to the last item.',
          enum: ['change_item', 'change_quantity', 'change_price', 'delete_row'],
        },
        new_value: {
          type: 'STRING',
          description: 'Spoken new value, romanized (e.g. "aata" for change_item, "1 kilo" for change_quantity, "75" or "nabbe" for change_price). Omit for delete_row.',
        },
      },
      required: ['correction_type'],
    },
  },
  {
    name: 'update_catalog_price',
    description: 'Permanently update an item\'s catalog price on an explicit rate-change command, including pack prices (e.g. "chini ka rate 75 karo", "sarso ka rate 30 rupaye paav karo"). Pass new_price and optional per_quantity_text as spoken; never calculate unit rates yourself.',
    parameters: {
      type: 'OBJECT',
      properties: {
        item_name: {
          type: 'STRING',
          description: 'Spoken item name in Roman Hinglish whose catalog price should change.',
        },
        new_price: {
          type: 'STRING',
          description: 'New numeric price or spoken number phrase (e.g. "75", "30 rupaye", "nabbe", "pachpan").',
        },
        per_quantity_text: {
          type: 'STRING',
          description: 'Optional pack/quantity phrase when quoted as a pack rate (e.g. "paav", "250g", "aadha kilo", "500 ml", "2 piece"). Omit when the price is already per canonical unit. Pass as spoken; do not calculate.',
        },
      },
      required: ['item_name', 'new_price'],
    },
  },
  {
    name: 'close_bill',
    description: 'Compute the total and finalize the active session on "total batao" / "bill complete" / "finalize bill".',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'finalize_bill',
    description: 'Finalize and lock the active bill session on "finalize bill" / "bill finalize karo".',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'open_session',
    description: 'Reopen a session by today\'s token number, e.g. "token 12 kholo".',
    parameters: {
      type: 'OBJECT',
      properties: {
        token_number: {
          type: 'INTEGER',
          description: 'Today\'s customer token number to reopen.',
        },
      },
      required: ['token_number'],
    },
  },
  {
    name: 'reopen_bill',
    description: 'Reopen a finalized bill session so it can be resumed and edited, e.g. "token 12 reopen karo".',
    parameters: {
      type: 'OBJECT',
      properties: {
        token_number: {
          type: 'INTEGER',
          description: 'Today\'s customer token number to reopen.',
        },
      },
      required: ['token_number'],
    },
  },
  {
    name: 'start_new_bill',
    description: 'Start a new customer session on "naya bill" / "agli bill".',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'register_catalog_item',
    description: 'Register a new grocery item into the store catalog with its canonical name, price, optional pack quantity, and unit type when the shopkeeper uses an add/register verb ("add karo", "database me add karo", "register karo", "daal do", "jod do") with a unit rate or pack price — e.g. "gota sarso ko database me add karo, Rs. 25 ka 250g", "urad dal ko add karo 120 rupya kilo", "naya item register karo urad dal 120 rupaye kilo" — even if a customer bill is currently active. "X ka Y gram" WITH an add/register verb is a catalog command; WITHOUT one it is a bill line (add_line_item). Never calculate per-kg rates yourself: pass price_text and per_quantity_text exactly as spoken.',
    parameters: {
      type: 'OBJECT',
      properties: {
        item_name: {
          type: 'STRING',
          description: 'Spoken canonical item name, romanized Hinglish (e.g. "gota sarso", "urad dal", "besan", "surf excel 1kg").',
        },
        alias_text: {
          type: 'STRING',
          description: 'Optional spoken alias phrase if distinct from item_name (e.g. "urad", "kaali dal"). Defaults to item_name if omitted.',
        },
        price_text: {
          type: 'STRING',
          description: 'Spoken price for the unit or pack (e.g. "25", "120", "120 rupya", "sau rupaye"). Must be greater than 0.',
        },
        per_quantity_text: {
          type: 'STRING',
          description: 'Optional pack/quantity phrase when the price is for a pack rather than 1 unit (e.g. "250g", "paav", "aadha kilo", "100 gram", "500 ml", "2 piece"). Pass as spoken; the server computes the canonical unit rate.',
        },
        unit_type: {
          type: 'STRING',
          description: 'The unit basis for this item.',
          enum: ['kg', 'g', 'litre', 'piece', 'packet'],
        },
      },
      required: ['item_name', 'price_text', 'unit_type'],
    },
  },
];

/**
 * Fetches an existing session by exact ID without falling back to creating a new session.
 * Returns null if the session ID is empty or does not exist.
 */
export async function getSessionById(
  sessionId: string,
  supabaseClient?: any
): Promise<SessionContext | null> {
  if (!sessionId || typeof sessionId !== 'string' || sessionId.trim() === '') {
    return null;
  }

  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();

  if (!supabase) {
    const s = IN_MEMORY_SESSIONS.get(sessionId);
    if (!s) return null;
    return {
      sessionId: s.sessionId,
      customerNumber: s.customerNumber,
      sessionDate: s.sessionDate,
      status: s.status,
      customerName: s.customerName || null,
    };
  }

  const { data: session, error } = await supabase
    .from('sessions')
    .select('*')
    .eq('id', sessionId)
    .maybeSingle();

  if (error || !session) {
    return null;
  }

  return {
    sessionId: session.id,
    customerNumber: session.customer_number,
    sessionDate: session.session_date,
    status: session.status,
    customerName: session.customer_name || null,
  };
}

/**
 * Fetches the active open session or creates the first session of the day
 */
export async function getOrCreateActiveSession(
  requestedSessionId?: string,
  supabaseClient?: any
): Promise<SessionContext> {
  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();
  const todayIST = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

  if (!supabase) {
    // In-memory fallback if running without Supabase credentials
    if (requestedSessionId && IN_MEMORY_SESSIONS.has(requestedSessionId)) {
      const s = IN_MEMORY_SESSIONS.get(requestedSessionId)!;
      return {
        sessionId: s.sessionId,
        customerNumber: s.customerNumber,
        sessionDate: s.sessionDate,
        status: s.status,
        customerName: s.customerName || null,
      };
    }
    for (const s of IN_MEMORY_SESSIONS.values()) {
      if (s.sessionDate === todayIST && (s.status === 'open' || s.status === 'resumed')) {
        return {
          sessionId: s.sessionId,
          customerNumber: s.customerNumber,
          sessionDate: s.sessionDate,
          status: s.status,
          customerName: s.customerName || null,
        };
      }
    }
    return createNewSession(null, todayIST);
  }

  // 1. If explicit sessionId is requested, verify and return it
  if (requestedSessionId) {
    const { data: session } = await supabase
      .from('sessions')
      .select('*')
      .eq('id', requestedSessionId)
      .single();

    if (session) {
      return {
        sessionId: session.id,
        customerNumber: session.customer_number,
        sessionDate: session.session_date,
        status: session.status,
        customerName: session.customer_name || null,
      };
    }
  }

  // 2. Otherwise find the latest open or resumed session for today
  const { data: openSession } = await supabase
    .from('sessions')
    .select('*')
    .eq('session_date', todayIST)
    .in('status', ['open', 'resumed'])
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  if (openSession) {
    return {
      sessionId: openSession.id,
      customerNumber: openSession.customer_number,
      sessionDate: openSession.session_date,
      status: openSession.status,
      customerName: openSession.customer_name || null,
    };
  }

  // 3. If none open, create a new daily session atomically
  return createNewSession(supabase, todayIST);
}

/**
 * Creates a brand new daily sequential session
 */
export async function createNewSession(supabaseClient?: any, todayIST?: string): Promise<SessionContext> {
  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();
  const dateStr = todayIST || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

  if (!supabase) {
    sharedStore.tokenCounter += 1;
    const token = sharedStore.tokenCounter;
    const newSession: InMemorySessionRecord = {
      sessionId: `mock-session-${Date.now()}-${token}`,
      customerNumber: token,
      sessionDate: dateStr,
      status: 'open',
      subtotal: 0.00,
      createdAt: new Date().toISOString(),
    };
    IN_MEMORY_SESSIONS.set(newSession.sessionId, newSession);
    return {
      sessionId: newSession.sessionId,
      customerNumber: newSession.customerNumber,
      sessionDate: newSession.sessionDate,
      status: newSession.status,
    };
  }

  // Fetch next sequential token via stored function
  const { data: nextToken, error: tokenError } = await supabase.rpc('get_next_customer_token', {
    p_date: dateStr,
  });

  if (tokenError || typeof nextToken !== 'number') {
    throw new Error(`Failed to allocate sequential customer token for ${dateStr}: ${tokenError?.message || 'Invalid token response'}`);
  }

  const customerNumber = nextToken;

  const { data: newSession, error: insertError } = await supabase
    .from('sessions')
    .insert({
      session_date: dateStr,
      customer_number: customerNumber,
      status: 'open',
      subtotal: 0.00,
    })
    .select()
    .single();

  if (insertError || !newSession) {
    throw new Error(`Failed to create new session: ${insertError?.message || 'Unknown database error'}`);
  }

  return {
    sessionId: newSession.id,
    customerNumber: newSession.customer_number,
    sessionDate: newSession.session_date,
    status: newSession.status,
  };
}

/**
 * Main dispatcher: handles execution of Gemini tool calls against Supabase
 */
export async function dispatchToolCall(
  toolName: string,
  args: any,
  context: SessionContext,
  supabaseClient?: any
): Promise<ToolExecutionResult> {
  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();

  switch (toolName) {
    case 'add_line_item':
      return handleAddLineItem(args, context, supabase);

    case 'edit_last_line_item':
      return handleEditLastLineItem(args, context, supabase);

    case 'update_catalog_price':
      return handleUpdateCatalogPrice(args, context, supabase);

    case 'finalize_bill':
    case 'close_bill':
      return handleFinalizeBill(context, supabase);

    case 'reopen_bill':
    case 'open_session':
      return handleOpenSession(args, context, supabase);

    case 'start_new_bill':
      return handleStartNewBill(context, supabase);

    case 'register_catalog_item':
      return handleRegisterCatalogItem(args, supabase);

    default:
      return {
        status: 'error',
        message: `Unrecognized tool call: ${toolName}`,
        earcon: 'warning',
      };
  }
}

/**
 * Handler 1: add_line_item
 */
async function handleAddLineItem(
  args: { item_name: string; quantity_text: string; price_override?: number | string },
  context: SessionContext,
  supabase: any
): Promise<ToolExecutionResult> {
  if (!context?.sessionId) {
    return {
      status: 'no_active_session',
      message: 'No active session found. Please open or start a bill.',
      earcon: 'warning',
    };
  }

  // Authoritative server-side status check: reject mutations on finalized / closed bills
  let activeStatus = context.status;
  if (supabase) {
    try {
      const selectBuilder = supabase.from('sessions')?.select('status');
      if (typeof selectBuilder?.eq === 'function') {
        const { data: dbSess } = await selectBuilder.eq('id', context.sessionId).maybeSingle();
        if (dbSess?.status) activeStatus = dbSess.status;
      }
    } catch {
      // Retain context.status if mock client does not mock sessions
    }
  } else {
    const memSess = IN_MEMORY_SESSIONS.get(context.sessionId);
    if (memSess) activeStatus = memSess.status;
  }

  if (activeStatus === 'finalized' || activeStatus === 'closed') {
    return {
      status: 'error',
      message: 'Cannot add items to a finalized bill session.',
      earcon: 'warning',
    };
  }

  const cleanItemName = (args.item_name || '').trim();
  const cleanQuantityText = (args.quantity_text || '').trim();

  if (!cleanItemName || !cleanQuantityText) {
    return {
      status: 'error',
      message: 'Missing item_name or quantity_text',
      earcon: 'warning',
    };
  }

  // 1. Resolve item via tiered matching
  const resolveRes: ResolveResult = await resolveItem(cleanItemName, { supabaseClient: supabase });

  if (resolveRes.status === 'not_found') {
    return {
      status: 'not_found',
      message: `Unrecognized item: "${cleanItemName}"`,
      earcon: 'warning',
      data: { query: cleanItemName },
    };
  }

  if (resolveRes.status === 'ambiguous') {
    return {
      status: 'ambiguous',
      message: `Ambiguous item "${cleanItemName}". Multiple matches found.`,
      earcon: 'warning',
      data: {
        query: cleanItemName,
        candidates: resolveRes.candidates?.map((c) => ({
          id: c.id,
          canonical_name: c.canonical_name,
          current_price: c.current_price,
          unit_type: c.unit_type,
          similarity: c.similarity,
        })),
      },
    };
  }

  const resolved = resolveRes.item!;
  const targetUnit = resolved.unit_type as CatalogUnitType;

  // 2. Parse colloquial quantity deterministically
  const parseRes = parseSpokenQuantity(cleanQuantityText, targetUnit);

  if (!parseRes.valid) {
    if (parseRes.error === 'UNIT_MISMATCH') {
      // If the resolved item has a variant group with alternative variants, check if another variant in the group matches the requested unit category
      if (resolved.available_variants && resolved.available_variants.length > 1) {
        const compatibleVariants = resolved.available_variants.filter((v) => {
          const cat = getUnitCategory(v.unit_type as CatalogUnitType);
          return cat === parseRes.category;
        });

        if (compatibleVariants.length > 0) {
          return {
            status: 'ambiguous',
            message: `"${resolved.canonical_name}" is sold in ${resolved.unit_type}. Did you mean ${compatibleVariants.map((v) => v.canonical_name).join(' or ')}?`,
            earcon: 'warning',
            data: {
              query: args.item_name,
              spokenQuantity: cleanQuantityText,
              candidates: resolved.available_variants.map((v) => ({
                id: v.id,
                canonical_name: v.canonical_name,
                unit_type: v.unit_type,
                current_price: v.current_price,
              })),
            },
          };
        }
      }

      return {
        status: 'unit_mismatch',
        message: parseRes.errorMessage || `Unit mismatch for ${resolved.canonical_name}`,
        earcon: 'warning',
        data: {
          item: resolved.canonical_name,
          spokenQuantity: cleanQuantityText,
          expectedCategory: parseRes.category,
        },
      };
    }

    return {
      status: 'error',
      message: parseRes.errorMessage || `Invalid quantity: "${cleanQuantityText}"`,
      earcon: 'warning',
      data: {
        error_code: parseRes.error,
        spokenQuantity: cleanQuantityText,
      },
    };
  }

  if (parseRes.normalizedQuantity <= 0) {
    return {
      status: 'error',
      message: `Quantity must be greater than zero. Received: "${cleanQuantityText}"`,
      earcon: 'warning',
    };
  }

  // 3. Snapshot unit price at add-time (mid-bill price immutability per HLD §3.10)
  let isOverride = false;
  let unitPriceUsed = (!supabase && IN_MEMORY_CATALOG_PRICES.has(resolved.id))
    ? IN_MEMORY_CATALOG_PRICES.get(resolved.id)!
    : resolved.current_price;

  if (args.price_override !== undefined && args.price_override !== null && args.price_override !== '') {
    const parsePriceRes = parsePricePhrase(args.price_override);
    if (!parsePriceRes.valid) {
      return {
        status: 'error',
        message: `Invalid price override "${args.price_override}": ${parsePriceRes.error || ''}`,
        earcon: 'warning',
      };
    }
    const overridePrice = parsePriceRes.price!;
    isOverride = overridePrice !== resolved.current_price;
    unitPriceUsed = overridePrice;
  }

  // Centralized line total calculation (loose-weight ceiling rules apply)
  const resolvedSellingMode = (resolved as any).selling_mode || inferSellingMode(parseRes.targetUnit, (resolved as any).category);
  const lineTotal = calculateLineTotal({
    sellingMode: resolvedSellingMode,
    unit: parseRes.targetUnit,
    quantity: parseRes.normalizedQuantity,
    unitPrice: unitPriceUsed,
    isPriceOverride: isOverride,
  });

  // 4. Insert row into session_items
  if (supabase) {
    const { data: lineItem, error: insertError } = await supabase
      .from('session_items')
      .insert({
        session_id: context.sessionId,
        item_id: resolved.id || (resolved as any).item_id,
        quantity: parseRes.normalizedQuantity,
        unit: parseRes.targetUnit,
        spoken_quantity_label: parseRes.spokenLabel,
        unit_price_used: unitPriceUsed,
        is_price_override: isOverride,
        line_total: lineTotal,
      })
      .select()
      .single();

    if (insertError || !lineItem) {
      console.error('[Dispatcher] session_items insert error:', insertError);
      return {
        status: 'error',
        message: `Database write failed: ${insertError?.message || 'Unknown'}`,
        earcon: 'warning',
      };
    }

    return {
      status: 'ok',
      message: `Added ${parseRes.spokenLabel} ${resolved.canonical_name} at Rs ${unitPriceUsed}`,
      earcon: 'chime',
      data: {
        line_item_id: lineItem.id,
        canonical_name: resolved.canonical_name,
        quantity: parseRes.normalizedQuantity,
        unit: parseRes.targetUnit,
        spoken_label: parseRes.spokenLabel,
        unit_price: unitPriceUsed,
        is_price_override: isOverride,
        line_total: lineTotal,
        variant_group_id: resolved.variant_group_id,
        variant_group_name: resolved.variant_group_name,
        available_variants: resolved.available_variants,
      },
    };
  }

  // Mock / offline fallback response
  const mockId = `mock-row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const fallbackItem = {
    id: mockId,
    session_id: context.sessionId,
    item_id: resolved.id || (resolved as any).item_id,
    quantity: parseRes.normalizedQuantity,
    unit: parseRes.targetUnit,
    spoken_quantity_label: parseRes.spokenLabel,
    unit_price_used: unitPriceUsed,
    is_price_override: isOverride,
    line_total: lineTotal,
    created_at: new Date().toISOString(),
    items: {
      id: resolved.id || (resolved as any).item_id,
      canonical_name: resolved.canonical_name,
      unit_type: parseRes.targetUnit,
      current_price: resolved.current_price,
    },
  };

  const existing = IN_MEMORY_SESSION_ITEMS.get(context.sessionId) || [];
  existing.push(fallbackItem);
  IN_MEMORY_SESSION_ITEMS.set(context.sessionId, existing);

  const sessionRecord = IN_MEMORY_SESSIONS.get(context.sessionId);
  if (sessionRecord) {
    sessionRecord.subtotal = Math.round((sessionRecord.subtotal + lineTotal) * 100) / 100;
  }

  return {
    status: 'ok',
    message: `Added ${parseRes.spokenLabel} ${resolved.canonical_name}`,
    earcon: 'chime',
    data: {
      line_item_id: mockId,
      canonical_name: resolved.canonical_name,
      quantity: parseRes.normalizedQuantity,
      unit: parseRes.targetUnit,
      spoken_label: parseRes.spokenLabel,
      unit_price: unitPriceUsed,
      is_price_override: isOverride,
      line_total: lineTotal,
      variant_group_id: resolved.variant_group_id,
      variant_group_name: resolved.variant_group_name,
      available_variants: resolved.available_variants,
    },
  };
}

/**
 * Handler 2: edit_last_line_item
 */
async function handleEditLastLineItem(
  args: { correction_type: 'change_item' | 'change_quantity' | 'change_price' | 'delete_row'; new_value?: string },
  context: SessionContext,
  supabase: any
): Promise<ToolExecutionResult> {
  // Authoritative server-side status check: reject mutations on finalized / closed bills
  let activeStatus = context.status;
  if (supabase) {
    try {
      const selectBuilder = supabase.from('sessions')?.select('status');
      if (typeof selectBuilder?.eq === 'function') {
        const { data: dbSess } = await selectBuilder.eq('id', context.sessionId).maybeSingle();
        if (dbSess?.status) activeStatus = dbSess.status;
      }
    } catch {
      // Retain context.status if mock client does not mock sessions
    }
  } else {
    const memSess = IN_MEMORY_SESSIONS.get(context.sessionId);
    if (memSess) activeStatus = memSess.status;
  }

  if (activeStatus === 'finalized' || activeStatus === 'closed') {
    return {
      status: 'error',
      message: 'Cannot mutate items in a finalized bill session.',
      earcon: 'warning',
    };
  }
  if (!supabase) {
    const list = IN_MEMORY_SESSION_ITEMS.get(context.sessionId) || [];
    if (list.length === 0) {
      return {
        status: 'not_found',
        message: 'No line item found in current session to edit.',
        earcon: 'warning',
      };
    }
    const lastItem = list[list.length - 1];

    switch (args.correction_type) {
      case 'delete_row': {
        list.pop();
        const sessionRecord = IN_MEMORY_SESSIONS.get(context.sessionId);
        if (sessionRecord) {
          sessionRecord.subtotal = Math.max(0, Math.round((sessionRecord.subtotal - lastItem.line_total) * 100) / 100);
        }
        return {
          status: 'ok',
          message: `Removed ${lastItem.items?.canonical_name || lastItem.canonical_name || 'last item'} from bill.`,
          earcon: 'chime',
          data: { deleted_id: lastItem.id },
        };
      }

      case 'change_quantity': {
        if (!args.new_value) {
          return { status: 'error', message: 'Missing new quantity value', earcon: 'warning' };
        }

        const unitType = lastItem.items?.unit_type || lastItem.unit;
        const parseRes = parseSpokenQuantity(args.new_value, unitType);

        if (!parseRes.valid) {
          return {
            status: parseRes.error === 'UNIT_MISMATCH' ? 'unit_mismatch' : 'error',
            message: parseRes.errorMessage || 'Invalid quantity format',
            earcon: 'warning',
            data: {
              error_code: parseRes.error,
              spokenQuantity: args.new_value,
            },
          };
        }

        if (parseRes.normalizedQuantity <= 0) {
          return {
            status: 'error',
            message: `Quantity must be greater than zero. Received: "${args.new_value}"`,
            earcon: 'warning',
          };
        }

        const oldLineTotal = lastItem.line_total;
        const sellingMode = (lastItem.items?.selling_mode as SellingMode) || inferSellingMode(parseRes.targetUnit, lastItem.items?.category);
        const newLineTotal = calculateLineTotal({
          sellingMode,
          unit: parseRes.targetUnit,
          quantity: parseRes.normalizedQuantity,
          unitPrice: lastItem.unit_price_used,
          isPriceOverride: lastItem.is_price_override,
        });
        lastItem.quantity = parseRes.normalizedQuantity;
        lastItem.unit = parseRes.targetUnit;
        lastItem.spoken_quantity_label = parseRes.spokenLabel;
        lastItem.line_total = newLineTotal;

        const sessionRecord = IN_MEMORY_SESSIONS.get(context.sessionId);
        if (sessionRecord) {
          sessionRecord.subtotal = Math.max(0, Math.round((sessionRecord.subtotal - oldLineTotal + newLineTotal) * 100) / 100);
        }

        return {
          status: 'ok',
          message: `Updated quantity to ${parseRes.spokenLabel} (Rs ${newLineTotal})`,
          earcon: 'chime',
          data: {
            updated_id: lastItem.id,
            quantity: parseRes.normalizedQuantity,
            unit: parseRes.targetUnit,
            line_total: newLineTotal,
          },
        };
      }

      case 'change_price': {
        if (!args.new_value) {
          return { status: 'error', message: 'Missing new price value', earcon: 'warning' };
        }

        const parsePriceRes = parsePricePhrase(args.new_value);
        if (!parsePriceRes.valid) {
          return { status: 'error', message: `Invalid price: "${args.new_value}". ${parsePriceRes.error || ''}`, earcon: 'warning' };
        }
        const parsedPrice = parsePriceRes.price!;

        const oldLineTotal = lastItem.line_total;
        const sellingMode = (lastItem.items?.selling_mode as SellingMode) || inferSellingMode(lastItem.unit, lastItem.items?.category);
        const newLineTotal = calculateLineTotal({
          sellingMode,
          unit: lastItem.unit,
          quantity: lastItem.quantity,
          unitPrice: parsedPrice,
          isPriceOverride: true,
        });
        lastItem.unit_price_used = parsedPrice;
        lastItem.is_price_override = true;
        lastItem.line_total = newLineTotal;

        const sessionRecord = IN_MEMORY_SESSIONS.get(context.sessionId);
        if (sessionRecord) {
          sessionRecord.subtotal = Math.max(0, Math.round((sessionRecord.subtotal - oldLineTotal + newLineTotal) * 100) / 100);
        }

        return {
          status: 'ok',
          message: `Updated unit price to Rs ${parsedPrice} (Total: Rs ${newLineTotal})`,
          earcon: 'chime',
          data: {
            updated_id: lastItem.id,
            unit_price: parsedPrice,
            line_total: newLineTotal,
          },
        };
      }

      case 'change_item': {
        if (!args.new_value) {
          return { status: 'error', message: 'Missing replacement item name', earcon: 'warning' };
        }

        const resolveRes = await resolveItem(args.new_value, { forceFallback: true });
        if (resolveRes.status !== 'ok' || !resolveRes.item) {
          return {
            status: resolveRes.status,
            message: `Could not resolve replacement item "${args.new_value}"`,
            earcon: 'warning',
            data: resolveRes.candidates,
          };
        }

        const newItem = resolveRes.item;
        const targetUnit = newItem.unit_type as CatalogUnitType;
        const parseRes = parseSpokenQuantity(lastItem.spoken_quantity_label || `${lastItem.quantity} ${lastItem.unit}`, targetUnit);

        if (!parseRes.valid) {
          return {
            status: 'unit_mismatch',
            message: `Cannot switch to ${newItem.canonical_name}: unit mismatch (${lastItem.unit} -> ${targetUnit})`,
            earcon: 'warning',
          };
        }

        const oldLineTotal = lastItem.line_total;
        const sellingMode = ((newItem as any).selling_mode as SellingMode) || inferSellingMode(parseRes.targetUnit, (newItem as any).category);
        const newLineTotal = calculateLineTotal({
          sellingMode,
          unit: parseRes.targetUnit,
          quantity: parseRes.normalizedQuantity,
          unitPrice: newItem.current_price,
          isPriceOverride: false,
        });
        lastItem.item_id = newItem.id;
        lastItem.canonical_name = newItem.canonical_name;
        lastItem.items = {
          id: newItem.id,
          canonical_name: newItem.canonical_name,
          unit_type: targetUnit,
          current_price: newItem.current_price,
        };
        lastItem.quantity = parseRes.normalizedQuantity;
        lastItem.unit = parseRes.targetUnit;
        lastItem.unit_price_used = newItem.current_price;
        lastItem.is_price_override = false;
        lastItem.line_total = newLineTotal;

        const sessionRecord = IN_MEMORY_SESSIONS.get(context.sessionId);
        if (sessionRecord) {
          sessionRecord.subtotal = Math.max(0, Math.round((sessionRecord.subtotal - oldLineTotal + newLineTotal) * 100) / 100);
        }

        return {
          status: 'ok',
          message: `Changed item to ${newItem.canonical_name} (Total: Rs ${newLineTotal})`,
          earcon: 'chime',
          data: {
            updated_id: lastItem.id,
            canonical_name: newItem.canonical_name,
            line_total: newLineTotal,
            variant_group_id: newItem.variant_group_id,
            variant_group_name: newItem.variant_group_name,
            available_variants: newItem.available_variants,
          },
        };
      }
    }
  }

  // Find the last row in the active session
  const { data: lastItem, error: findError } = await supabase
    .from('session_items')
    .select('*, items(canonical_name, unit_type, current_price)')
    .eq('session_id', context.sessionId)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  if (findError || !lastItem) {
    return {
      status: 'not_found',
      message: 'No line item found in current session to edit.',
      earcon: 'warning',
    };
  }

  switch (args.correction_type) {
    case 'delete_row': {
      const { error: deleteError } = await supabase
        .from('session_items')
        .delete()
        .eq('id', lastItem.id);

      if (deleteError) {
        return { status: 'error', message: deleteError.message, earcon: 'warning' };
      }

      return {
        status: 'ok',
        message: `Removed ${lastItem.items?.canonical_name || 'last item'} from bill.`,
        earcon: 'chime',
        data: { deleted_id: lastItem.id },
      };
    }

    case 'change_quantity': {
      if (!args.new_value) {
        return { status: 'error', message: 'Missing new quantity value', earcon: 'warning' };
      }

      const unitType = lastItem.items?.unit_type || lastItem.unit;
      const parseRes = parseSpokenQuantity(args.new_value, unitType);

      if (!parseRes.valid) {
        return {
          status: parseRes.error === 'UNIT_MISMATCH' ? 'unit_mismatch' : 'error',
          message: parseRes.errorMessage || 'Invalid quantity format',
          earcon: 'warning',
          data: {
            error_code: parseRes.error,
            spokenQuantity: args.new_value,
          },
        };
      }

      if (parseRes.normalizedQuantity <= 0) {
        return {
          status: 'error',
          message: `Quantity must be greater than zero. Received: "${args.new_value}"`,
          earcon: 'warning',
        };
      }

      const sellingMode = (lastItem.items?.selling_mode as SellingMode) || inferSellingMode(parseRes.targetUnit, lastItem.items?.category);
      const newLineTotal = calculateLineTotal({
        sellingMode,
        unit: parseRes.targetUnit,
        quantity: parseRes.normalizedQuantity,
        unitPrice: lastItem.unit_price_used,
        isPriceOverride: lastItem.is_price_override,
      });

      const { error: updateError } = await supabase
        .from('session_items')
        .update({
          quantity: parseRes.normalizedQuantity,
          unit: parseRes.targetUnit,
          spoken_quantity_label: parseRes.spokenLabel,
          line_total: newLineTotal,
        })
        .eq('id', lastItem.id);

      if (updateError) {
        return { status: 'error', message: updateError.message, earcon: 'warning' };
      }

      return {
        status: 'ok',
        message: `Updated quantity to ${parseRes.spokenLabel} (Rs ${newLineTotal})`,
        earcon: 'chime',
        data: {
          updated_id: lastItem.id,
          quantity: parseRes.normalizedQuantity,
          unit: parseRes.targetUnit,
          line_total: newLineTotal,
        },
      };
    }

    case 'change_price': {
      if (!args.new_value) {
        return { status: 'error', message: 'Missing new price value', earcon: 'warning' };
      }

      const parsePriceRes = parsePricePhrase(args.new_value);
      if (!parsePriceRes.valid) {
        return { status: 'error', message: `Invalid price: "${args.new_value}". ${parsePriceRes.error || ''}`, earcon: 'warning' };
      }
      const parsedPrice = parsePriceRes.price!;

      const sellingMode = (lastItem.items?.selling_mode as SellingMode) || inferSellingMode(lastItem.unit, lastItem.items?.category);
      const newLineTotal = calculateLineTotal({
        sellingMode,
        unit: lastItem.unit,
        quantity: lastItem.quantity,
        unitPrice: parsedPrice,
        isPriceOverride: true,
      });

      const { error: updateError } = await supabase
        .from('session_items')
        .update({
          unit_price_used: parsedPrice,
          is_price_override: true,
          line_total: newLineTotal,
        })
        .eq('id', lastItem.id);

      if (updateError) {
        return { status: 'error', message: updateError.message, earcon: 'warning' };
      }

      return {
        status: 'ok',
        message: `Updated unit price to Rs ${parsedPrice} (Total: Rs ${newLineTotal})`,
        earcon: 'chime',
        data: {
          updated_id: lastItem.id,
          unit_price: parsedPrice,
          line_total: newLineTotal,
        },
      };
    }

    case 'change_item': {
      if (!args.new_value) {
        return { status: 'error', message: 'Missing replacement item name', earcon: 'warning' };
      }

      const resolveRes = await resolveItem(args.new_value);
      if (resolveRes.status !== 'ok' || !resolveRes.item) {
        return {
          status: resolveRes.status,
          message: `Could not resolve replacement item "${args.new_value}"`,
          earcon: 'warning',
          data: resolveRes.candidates,
        };
      }

      const newItem = resolveRes.item;
      const targetUnit = newItem.unit_type as CatalogUnitType;
      // Re-parse current quantity against new item unit
      const parseRes = parseSpokenQuantity(lastItem.spoken_quantity_label || `${lastItem.quantity} ${lastItem.unit}`, targetUnit);

      if (!parseRes.valid) {
        return {
          status: 'unit_mismatch',
          message: `Cannot switch to ${newItem.canonical_name}: unit mismatch (${lastItem.unit} -> ${targetUnit})`,
          earcon: 'warning',
        };
      }

      const sellingMode = ((newItem as any).selling_mode as SellingMode) || inferSellingMode(parseRes.targetUnit, (newItem as any).category);
      const newLineTotal = calculateLineTotal({
        sellingMode,
        unit: parseRes.targetUnit,
        quantity: parseRes.normalizedQuantity,
        unitPrice: newItem.current_price,
        isPriceOverride: false,
      });

      const { error: updateError } = await supabase
        .from('session_items')
        .update({
          item_id: newItem.id || (newItem as any).item_id,
          quantity: parseRes.normalizedQuantity,
          unit: parseRes.targetUnit,
          unit_price_used: newItem.current_price,
          is_price_override: false,
          line_total: newLineTotal,
        })
        .eq('id', lastItem.id);

      if (updateError) {
        return { status: 'error', message: updateError.message, earcon: 'warning' };
      }

      return {
        status: 'ok',
        message: `Changed item to ${newItem.canonical_name} (Total: Rs ${newLineTotal})`,
        earcon: 'chime',
        data: {
          updated_id: lastItem.id,
          canonical_name: newItem.canonical_name,
          line_total: newLineTotal,
          variant_group_id: newItem.variant_group_id,
          variant_group_name: newItem.variant_group_name,
          available_variants: newItem.available_variants,
        },
      };
    }
  }
}

/**
 * Detects whether a Supabase error is caused by a missing RPC in PostgREST's schema cache.
 * When true, allows fallback to safe direct table operations using the service-role client.
 * True runtime database errors (locks, deadlocks, check constraints) return false so they fail closed.
 */
function isSchemaCacheMissingFunction(error: any): boolean {
  if (!error) return false;
  if (error.code === 'PGRST202') return true;
  const msg = (error.message || '').toLowerCase();
  return msg.includes('could not find the function') && msg.includes('schema cache');
}

/**
 * Handler 3: update_catalog_price (with price_history audit trail)
 */
async function handleUpdateCatalogPrice(
  args: { item_name: string; new_price: number | string; per_quantity_text?: string; expected_item_id?: string },
  context: SessionContext,
  supabase: any
): Promise<ToolExecutionResult> {
  const cleanItemName = (args.item_name || '').trim();
  if (!cleanItemName) {
    return {
      status: 'error',
      message: 'Invalid item_name',
      earcon: 'warning',
    };
  }

  const resolveRes = await resolveItem(cleanItemName, { supabaseClient: supabase });
  if (resolveRes.status !== 'ok' || !resolveRes.item) {
    // Still validate bare price phrase when item not found? Keep clear error
    const preCheck = parsePricePhrase(args.new_price);
    if (!preCheck.valid) {
      return {
        status: 'error',
        message: `Invalid rate: "${args.new_price}". ${preCheck.error || ''}`,
        earcon: 'warning',
      };
    }
    return {
      status: resolveRes.status,
      message: `Cannot update rate: item "${cleanItemName}" not found`,
      earcon: 'warning',
    };
  }

  const item = resolveRes.item;
  if (args.expected_item_id && (item.id || (item as any).item_id) !== args.expected_item_id) {
    return {
      status: 'error',
      message: `Item "${item.canonical_name}" changed while awaiting confirmation. Please retry.`,
      earcon: 'warning',
    };
  }
  if (String(item.unit_type || '').toLowerCase() === 'g') {
    return {
      status: 'error',
      message: `"${item.canonical_name}" uses legacy unit 'g'. Convert it to 'kg' before changing its price to avoid 1000x repricing.`,
      earcon: 'warning',
    };
  }
  const rateRes = resolveCatalogRate({
    priceText: args.new_price,
    perQuantityText: args.per_quantity_text,
    unitType: item.unit_type,
    category: (item as any).category,
  });
  if (!rateRes.ok) {
    return {
      status: rateRes.code === 'UNIT_MISMATCH' ? 'unit_mismatch' : 'error',
      message: `Invalid rate: ${rateRes.error}`,
      earcon: 'warning',
    };
  }
  const newPrice = rateRes.rate;
  const packLabel = rateRes.packLabel;
  const oldPrice = (!supabase && IN_MEMORY_CATALOG_PRICES.has(item.id))
    ? IN_MEMORY_CATALOG_PRICES.get(item.id)!
    : item.current_price;
  const itemId = item.id || (item as any).item_id;

  if (supabase) {
    // Atomic stored procedure wrapping items price update, price_history insertion,
    // and active-bill line items repricing (Audit F4 & Feature Request #4)
    const { data: rpcData, error: rpcError } = await supabase.rpc('update_item_catalog_price', {
      p_item_id: itemId,
      p_new_price: newPrice,
      p_session_id: context?.sessionId || null,
    });

    if (rpcError) {
      if (isSchemaCacheMissingFunction(rpcError)) {
        console.warn(`[Catalog] RPC update_item_catalog_price not found in schema cache. Falling back to direct table update.`);

        // 1. Fetch current price from items for accurate audit trail
        const { data: currentDbItem } = await supabase
          .from('items')
          .select('current_price, canonical_name')
          .eq('id', itemId)
          .maybeSingle();

        const recordedOldPrice = currentDbItem?.current_price ?? oldPrice;

        // 2. Update catalog price in items
        const { error: updateError } = await supabase
          .from('items')
          .update({ current_price: newPrice })
          .eq('id', itemId);

        if (updateError) {
          return {
            status: 'error',
            message: `Failed to update catalog: ${updateError.message}`,
            earcon: 'warning',
          };
        }

        // 3. Insert audit row into price_history
        await supabase
          .from('price_history')
          .insert({
            item_id: itemId,
            old_price: recordedOldPrice,
            new_price: newPrice,
          });

        // 4. Reprice matching non-override items in active session ONLY if bill is 'open' (never resumed or finalized)
        if (context?.sessionId) {
          const { data: sessData } = await supabase
            .from('sessions')
            .select('status')
            .eq('id', context.sessionId)
            .maybeSingle();

          if (sessData?.status === 'open') {
            const { data: sessionRows } = await supabase
              .from('session_items')
              .select('id, quantity, unit, is_price_override')
              .eq('session_id', context.sessionId)
              .eq('item_id', itemId)
              .eq('is_price_override', false);

            if (sessionRows && sessionRows.length > 0) {
              const sellingMode = (currentDbItem as any)?.selling_mode || inferSellingMode(sessionRows[0].unit || 'kg');
              for (const row of sessionRows) {
                const newLineTotal = calculateLineTotal({
                  sellingMode,
                  unit: row.unit || 'kg',
                  quantity: Number(row.quantity),
                  unitPrice: newPrice,
                  isPriceOverride: false,
                });
                await supabase
                  .from('session_items')
                  .update({
                    unit_price_used: newPrice,
                    line_total: newLineTotal,
                  })
                  .eq('id', row.id);
              }
            }
          }
        }

        IN_MEMORY_CATALOG_PRICES.set(itemId, newPrice);
      } else {
        // Fail closed immediately: never perform non-atomic partial writes outside the transaction
        return {
          status: 'error',
          message: `Failed to update catalog: ${rpcError.message}`,
          earcon: 'warning',
        };
      }
    } else {
      IN_MEMORY_CATALOG_PRICES.set(itemId, newPrice);
    }
  } else {
    // In-memory fallback mode for tests and offline operation
    IN_MEMORY_CATALOG_PRICES.set(itemId, newPrice);
    IN_MEMORY_PRICE_HISTORY.push({
      item_id: itemId,
      old_price: oldPrice,
      new_price: newPrice,
      created_at: new Date().toISOString(),
    });

    // Reprice matching non-override line items ONLY if the active session is 'open' (never resumed or finalized)
    if (context?.sessionId) {
      const sessionRecord = IN_MEMORY_SESSIONS.get(context.sessionId);
      if (sessionRecord && sessionRecord.status === 'open') {
        const currentItems = IN_MEMORY_SESSION_ITEMS.get(context.sessionId) || [];
        let sessionSubtotal = 0;
        for (const row of currentItems) {
          const rowItemId = row.item_id || row.items?.id;
          if (rowItemId === itemId && !row.is_price_override) {
            row.unit_price_used = newPrice;
            const sellingMode = (row.items?.selling_mode as SellingMode) || inferSellingMode(row.unit || 'kg', row.items?.category);
            row.line_total = calculateLineTotal({
              sellingMode,
              unit: row.unit || 'kg',
              quantity: row.quantity,
              unitPrice: newPrice,
              isPriceOverride: false,
            });
          }
          sessionSubtotal += (row.line_total || 0);
        }
        sessionRecord.subtotal = Math.round(sessionSubtotal * 100) / 100;
      }
    }
  }

  // Notify connected operator WebSockets of the repriced bill items and catalog update
  if (context?.sessionId && typeof (globalThis as any).__broadcastBillUpdate === 'function') {
    (globalThis as any).__broadcastBillUpdate(context.sessionId);
  }
  if (typeof (globalThis as any).__broadcastCatalogUpdate === 'function') {
    (globalThis as any).__broadcastCatalogUpdate();
  }

  return {
    status: 'ok',
    message: `Updated catalog price of ${item.canonical_name} from Rs ${oldPrice} to Rs ${newPrice}/${item.unit_type}${packLabel ? ` (${packLabel})` : ''}`,
    earcon: 'chime',
    data: {
      canonical_name: item.canonical_name,
      old_price: oldPrice,
      new_price: newPrice,
      unit: item.unit_type,
      ...(packLabel ? { pack_label: packLabel } : {}),
    },
  };
}

/**
 * Handler 4: finalize_bill / close_bill
 */
async function handleFinalizeBill(context: SessionContext, supabase: any): Promise<ToolExecutionResult> {
  if (!context?.sessionId) {
    return {
      status: 'no_active_session',
      message: 'No open session to finalize',
      earcon: 'warning',
    };
  }

  // Idempotency: if session is already finalized/closed, return ok with existing subtotal
  if (context.status === 'finalized' || context.status === 'closed') {
    let existingSubtotal = 0.00;
    if (supabase) {
      const { data: closedSession } = await supabase
        .from('sessions')
        .select('subtotal')
        .eq('id', context.sessionId)
        .single();
      if (closedSession) existingSubtotal = closedSession.subtotal;
    } else {
      const s = IN_MEMORY_SESSIONS.get(context.sessionId);
      if (s) existingSubtotal = s.subtotal;
    }
    return {
      status: 'ok',
      message: `Bill is already finalized. Total: Rs ${existingSubtotal}`,
      earcon: 'chime',
      data: {
        session_id: context.sessionId,
        subtotal: existingSubtotal,
        status: 'finalized',
      },
    };
  }

  let subtotal = 0.00;

  if (supabase) {
    const { data: updatedSession, error } = await supabase
      .from('sessions')
      .update({
        status: 'finalized',
        closed_at: new Date().toISOString(),
      })
      .eq('id', context.sessionId)
      .select()
      .single();

    if (error) {
      return {
        status: 'error',
        message: `Failed to finalize session: ${error.message}`,
        earcon: 'warning',
      };
    }

    subtotal = updatedSession.subtotal;
  } else {
    const list = IN_MEMORY_SESSION_ITEMS.get(context.sessionId) || [];
    subtotal = list.reduce((sum, item) => sum + (item.line_total || 0), 0);
    subtotal = Math.round(subtotal * 100) / 100;
    const sessionRecord = IN_MEMORY_SESSIONS.get(context.sessionId);
    if (sessionRecord) {
      sessionRecord.status = 'finalized';
      sessionRecord.subtotal = subtotal;
    }
  }

  return {
    status: 'ok',
    message: `Bill finalized. Total: Rs ${subtotal}`,
    earcon: 'chime',
    data: {
      session_id: context.sessionId,
      subtotal,
      status: 'finalized',
    },
    contextUpdate: { status: 'finalized' },
  };
}

async function handleCloseBill(context: SessionContext, supabase: any): Promise<ToolExecutionResult> {
  return handleFinalizeBill(context, supabase);
}

/**
 * Handler 5: open_session
 */
async function handleOpenSession(
  args: { token_number: number },
  context: SessionContext,
  supabase: any
): Promise<ToolExecutionResult> {
  const tokenNum = typeof args.token_number === 'number' ? args.token_number : parseInt(args.token_number, 10);
  const todayIST = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

  if (!supabase) {
    let matchedSession: InMemorySessionRecord | undefined;
    for (const s of IN_MEMORY_SESSIONS.values()) {
      if (s.customerNumber === tokenNum) {
        matchedSession = s;
        break;
      }
    }
    const sessionId = matchedSession?.sessionId || `mock-session-token-${tokenNum}`;
    const subtotal = matchedSession?.subtotal ?? 0;
    if (matchedSession) {
      matchedSession.status = 'resumed';
    }
    return {
      status: 'ok',
      message: `Opened Token #${tokenNum} (Subtotal: Rs ${subtotal})`,
      earcon: 'chime',
      data: {
        session_id: sessionId,
        customer_number: tokenNum,
        subtotal,
        status: 'resumed',
      },
      contextUpdate: {
        sessionId,
        customerNumber: tokenNum,
        sessionDate: todayIST,
        status: 'resumed',
      },
    };
  }

  const { data: session, error } = await supabase
    .from('sessions')
    .select('*')
    .eq('session_date', todayIST)
    .eq('customer_number', tokenNum)
    .single();

  if (error || !session) {
    return {
      status: 'not_found',
      message: `Token #${tokenNum} not found for today.`,
      earcon: 'warning',
    };
  }

  // If closed or finalized, reopen/resume
  if (session.status === 'closed' || session.status === 'finalized') {
    await supabase.from('sessions').update({ status: 'resumed' }).eq('id', session.id);
  }

  return {
    status: 'ok',
    message: `Opened Token #${session.customer_number} (Subtotal: Rs ${session.subtotal})`,
    earcon: 'chime',
    data: {
      session_id: session.id,
      customer_number: session.customer_number,
      subtotal: session.subtotal,
      status: 'resumed',
    },
    contextUpdate: {
      sessionId: session.id,
      customerNumber: session.customer_number,
      sessionDate: session.session_date,
      status: 'resumed',
    },
  };
}

/**
 * Handler 6: start_new_bill
 */
async function handleStartNewBill(context: SessionContext, supabase: any): Promise<ToolExecutionResult> {
  try {
    const newContext = await createNewSession(supabase);

    return {
      status: 'ok',
      message: `Started new bill (Token #${newContext.customerNumber})`,
      earcon: 'chime',
      data: {
        session_id: newContext.sessionId,
        customer_number: newContext.customerNumber,
        session_date: newContext.sessionDate,
        subtotal: 0.00,
      },
      contextUpdate: newContext,
    };
  } catch (err: any) {
    return {
      status: 'error',
      message: `Failed to create new bill: ${err.message}`,
      earcon: 'warning',
    };
  }
}

export interface RegisterCatalogItemArgs {
  item_name: string;
  alias_text?: string;
  price_text: string | number;
  per_quantity_text?: string;
  unit_type: string;
  category?: string;
}

/**
 * Handler 7: register_catalog_item
 * Stage 10: Validated voice command to register new catalog items by speech.
 * Atomically registers item + alias in the catalog.
 * Crucially: does NOT create a bill row.
 */
async function handleRegisterCatalogItem(
  args: RegisterCatalogItemArgs,
  supabase: any
): Promise<ToolExecutionResult> {
  const cleanItemName = (args?.item_name || '').trim();
  if (!cleanItemName) {
    return {
      status: 'error',
      message: 'Item name cannot be empty for catalog registration.',
      earcon: 'warning',
    };
  }

  if (args?.price_text === undefined || args?.price_text === null) {
    return {
      status: 'error',
      message: 'Price is required for catalog registration.',
      earcon: 'warning',
    };
  }

  const rateRes = resolveCatalogRate({
    priceText: args.price_text,
    perQuantityText: args.per_quantity_text,
    unitType: args.unit_type,
    category: args.category,
  });
  if (!rateRes.ok) {
    const isUnitErr = rateRes.code === 'INVALID_UNIT' || rateRes.code === 'UNIT_MISMATCH' || rateRes.code === 'MISSING_UNIT';
    return {
      status: isUnitErr ? 'unit_mismatch' : 'error',
      message: rateRes.error,
      earcon: 'warning',
    };
  }

  const cleanUnitType = rateRes.unit;
  const cleanPrice = rateRes.rate;
  const cleanSellingMode = rateRes.sellingMode;
  const packLabel = rateRes.packLabel;
  const cleanAlias = (args.alias_text || cleanItemName).trim().toLowerCase();

  if (supabase) {
    // Call atomic RPC
    const { data, error } = await supabase.rpc('register_catalog_item', {
      p_canonical_name: cleanItemName,
      p_alias_text: cleanAlias,
      p_unit_type: cleanUnitType,
      p_price: cleanPrice,
      p_category: args.category || null,
    });

    if (error) {
      if (isSchemaCacheMissingFunction(error)) {
        console.warn(`[Catalog] RPC register_catalog_item not found in schema cache. Falling back to direct service-role table insert.`);

        // 1. Check canonical duplicate (case-insensitive)
        const { data: existingCanonical } = await supabase
          .from('items')
          .select('id, canonical_name, unit_type, current_price')
          .ilike('canonical_name', cleanItemName)
          .maybeSingle();

        if (existingCanonical) {
          const existingPrice = existingCanonical.current_price;
          const existingUnit = existingCanonical.unit_type || cleanUnitType;
          const msg = existingPrice !== undefined
            ? `${existingCanonical.canonical_name} already exists at ₹${existingPrice}/${existingUnit}. Say 'rate … karo' to change it.`
            : `Item "${existingCanonical.canonical_name}" already exists in catalog.`;
          return {
            status: 'error',
            message: msg,
            earcon: 'warning',
          };
        }

        // 2. Check exact alias duplicate (case-insensitive)
        const { data: existingAliasRow } = await supabase
          .from('item_aliases')
          .select('item_id, alias_text, items(canonical_name)')
          .ilike('alias_text', cleanAlias)
          .maybeSingle();

        if (existingAliasRow) {
          const matchedName = (existingAliasRow as any).items?.canonical_name || 'an existing item';
          return {
            status: 'error',
            message: `Alias "${cleanAlias}" is already mapped to "${matchedName}".`,
            earcon: 'warning',
          };
        }

        // 3. Check fuzzy similarity against existing aliases (>= 0.85 threshold to prevent typos)
        const { data: allDbAliases } = await supabase
          .from('item_aliases')
          .select('alias_text, items(canonical_name)');

        if (allDbAliases && allDbAliases.length > 0) {
          for (const row of allDbAliases) {
            if (row.alias_text && trigramSimilarity(row.alias_text, cleanAlias) >= 0.85) {
              const matchedName = (row as any).items?.canonical_name || 'an existing item';
              return {
                status: 'error',
                message: `Spoken alias "${cleanAlias}" is too similar to existing alias "${row.alias_text}" for "${matchedName}".`,
                earcon: 'warning',
              };
            }
          }
        }

        // 4. Insert into items table
        const { data: insertedItem, error: itemError } = await supabase
          .from('items')
          .insert({
            canonical_name: cleanItemName,
            unit_type: cleanUnitType,
            current_price: cleanPrice,
            selling_mode: cleanSellingMode,
            category: args.category || 'General',
          })
          .select('id, canonical_name, unit_type, current_price')
          .single();

        if (itemError || !insertedItem) {
          return {
            status: 'error',
            message: `Failed to register item: ${itemError?.message || 'Database insert failed'}`,
            earcon: 'warning',
          };
        }

        const newItemId = insertedItem.id;

        // 5. Insert into item_aliases table
        const { error: aliasError } = await supabase
          .from('item_aliases')
          .insert({
            item_id: newItemId,
            alias_text: cleanAlias,
          });

        if (aliasError) {
          // Compensating rollback: delete newly inserted item so orphaned SKUs are not left in catalog
          await supabase.from('items').delete().eq('id', newItemId);
          return {
            status: 'error',
            message: `Failed to register alias: ${aliasError.message}`,
            earcon: 'warning',
          };
        }

        // 6. Insert audit row into price_history
        await supabase
          .from('price_history')
          .insert({
            item_id: newItemId,
            old_price: cleanPrice,
            new_price: cleanPrice,
          });

        // Synchronize in-memory dynamic items cache
        addDynamicCatalogItem({
          id: newItemId,
          canonical_name: cleanItemName,
          unit_type: cleanUnitType as CatalogUnitType,
          current_price: cleanPrice,
          selling_mode: cleanSellingMode,
          category: args.category || 'General',
          aliases: [cleanAlias],
        });

        return {
          status: 'ok',
          message: `Registered "${cleanItemName}" at Rs ${cleanPrice}/${cleanUnitType}${packLabel ? ` (${packLabel})` : ''}`,
          earcon: 'chime',
          data: {
            item_id: newItemId,
            canonical_name: cleanItemName,
            unit_type: cleanUnitType,
            current_price: cleanPrice,
            selling_mode: cleanSellingMode,
            alias_text: cleanAlias,
            ...(packLabel ? { pack_label: packLabel } : {}),
          },
        };
      }

      if (typeof error.message === 'string' && error.message.includes('ITEM_ALREADY_EXISTS')) {
        try {
          const { data: existingDup } = await supabase
            .from('items')
            .select('canonical_name, unit_type, current_price')
            .ilike('canonical_name', cleanItemName)
            .maybeSingle();
          if (existingDup) {
            return {
              status: 'error',
              message: `${existingDup.canonical_name} already exists at ₹${existingDup.current_price}/${existingDup.unit_type}. Say 'rate … karo' to change it.`,
              earcon: 'warning',
            };
          }
        } catch {
          // fall through to generic RPC error message
        }
      }

      return {
        status: 'error',
        message: `Failed to register item: ${error.message}`,
        earcon: 'warning',
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    const registeredId = row?.item_id || row?.id;

    // Synchronize in-memory dynamic items cache on RPC success
    addDynamicCatalogItem({
      id: registeredId,
      canonical_name: cleanItemName,
      unit_type: cleanUnitType as CatalogUnitType,
      current_price: cleanPrice,
      selling_mode: cleanSellingMode,
      category: args.category || 'General',
      aliases: [cleanAlias],
    });

    return {
      status: 'ok',
      message: `Registered "${cleanItemName}" at Rs ${cleanPrice}/${cleanUnitType}${packLabel ? ` (${packLabel})` : ''}`,
      earcon: 'chime',
      data: {
        item_id: registeredId,
        canonical_name: cleanItemName,
        unit_type: cleanUnitType,
        current_price: cleanPrice,
        selling_mode: cleanSellingMode,
        alias_text: cleanAlias,
        ...(packLabel ? { pack_label: packLabel } : {}),
      },
    };
  }

  // In-memory fallback mode for offline/test operation
  const allItems = getAllCatalogItems();

  // Check canonical name conflict
  const existingName = allItems.find(
    (i) => i.canonical_name.toLowerCase() === cleanItemName.toLowerCase()
  );
  if (existingName) {
    const existingPrice = IN_MEMORY_CATALOG_PRICES.get(existingName.id) ?? existingName.current_price;
    return {
      status: 'error',
      message: `${existingName.canonical_name} already exists at ₹${existingPrice}/${existingName.unit_type}. Say 'rate … karo' to change it.`,
      earcon: 'warning',
    };
  }

  // Check alias conflict
  const existingAlias = allItems.find((i) =>
    i.aliases.some((a) => a.toLowerCase() === cleanAlias)
  );
  if (existingAlias) {
    return {
      status: 'error',
      message: `Alias "${cleanAlias}" is already mapped to "${existingAlias.canonical_name}".`,
      earcon: 'warning',
    };
  }

  // Near match check to prevent accidental duplicates
  for (const item of allItems) {
    for (const a of item.aliases) {
      if (trigramSimilarity(a, cleanAlias) >= 0.85) {
        return {
          status: 'error',
          message: `Spoken alias "${cleanAlias}" is too similar to existing alias "${a}" for "${item.canonical_name}".`,
          earcon: 'warning',
        };
      }
    }
  }

  const newId = `dyn-item-${Date.now()}`;
  const newItem: CatalogItem = {
    id: newId,
    canonical_name: cleanItemName,
    unit_type: cleanUnitType as CatalogUnitType,
    current_price: cleanPrice,
    selling_mode: cleanSellingMode,
    category: args.category || 'General',
    aliases: [cleanAlias],
  };

  addDynamicCatalogItem(newItem);
  if (typeof (globalThis as any).__broadcastCatalogUpdate === 'function') {
    (globalThis as any).__broadcastCatalogUpdate();
  }

  return {
    status: 'ok',
    message: `Registered "${cleanItemName}" at Rs ${cleanPrice}/${cleanUnitType}${packLabel ? ` (${packLabel})` : ''}`,
    earcon: 'chime',
    data: {
      item_id: newId,
      canonical_name: cleanItemName,
      unit_type: cleanUnitType,
      current_price: cleanPrice,
      selling_mode: cleanSellingMode,
      alias_text: cleanAlias,
      ...(packLabel ? { pack_label: packLabel } : {}),
    },
  };
}

export interface RegisterAndAddLineParams {
  canonicalName: string;
  aliasText?: string;
  sellingMode: 'loose_weight' | 'fixed_unit';
  unitType: CatalogUnitType;
  price: number;
  perQuantityText?: string;
  quantity: number;
  spokenQuantityLabel?: string;
  category?: string;
}

/**
 * Task 5: Atomically registers a previously unknown catalog SKU and inserts a bill line
 * on the active customer bill in a single transactional operation.
 */
export async function registerCatalogItemAndAddLine(
  params: RegisterAndAddLineParams,
  context: SessionContext,
  supabaseClient?: any
): Promise<ToolExecutionResult> {
  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();

  if (!context?.sessionId) {
    return {
      status: 'no_active_session',
      message: 'No active billing session found.',
      earcon: 'warning',
    };
  }

  // 1. Session verification: reject finalized/closed bills
  let activeStatus = context.status;
  if (supabase) {
    try {
      const selectBuilder = supabase.from('sessions')?.select('status');
      if (typeof selectBuilder?.eq === 'function') {
        const { data: dbSess } = await selectBuilder.eq('id', context.sessionId).maybeSingle();
        if (dbSess?.status) activeStatus = dbSess.status;
      }
    } catch {
      // Retain context.status
    }
  } else {
    const memSess = IN_MEMORY_SESSIONS.get(context.sessionId);
    if (memSess) activeStatus = memSess.status;
  }

  if (activeStatus === 'finalized' || activeStatus === 'closed') {
    return {
      status: 'error',
      message: 'Cannot add items to a finalized bill session.',
      earcon: 'warning',
    };
  }

  // 2. Validate input fields
  const cleanName = (params.canonicalName || '').trim();
  const cleanAlias = (params.aliasText || cleanName).trim().toLowerCase();
  let cleanSellingMode = params.sellingMode || inferSellingMode(params.unitType, params.category);
  let cleanUnitType = params.unitType;
  let cleanPrice = Number(params.price);
  const cleanQuantity = Number(params.quantity);

  if (params.perQuantityText && params.perQuantityText.trim()) {
    const rateRes = resolveCatalogRate({
      priceText: params.price,
      perQuantityText: params.perQuantityText,
      unitType: params.unitType,
      category: params.category,
    });
    if (!rateRes.ok) {
      return { status: 'error', message: rateRes.error, earcon: 'warning' };
    }
    cleanPrice = rateRes.rate;
    cleanUnitType = rateRes.unit;
    cleanSellingMode = rateRes.sellingMode;
  } else if (String(cleanUnitType).toLowerCase() === 'g') {
    return {
      status: 'error',
      message: 'Unit "g" requires a pack weight (e.g. "250g"). New catalog items are stored per kg.',
      earcon: 'warning',
    };
  } else if (cleanPrice < 1 || cleanPrice > 100000) {
    return {
      status: 'error',
      message: `Price ₹${cleanPrice} is outside the allowed range (₹1–₹100000).`,
      earcon: 'warning',
    };
  }

  if (!cleanName) {
    return { status: 'error', message: 'Item name cannot be empty.', earcon: 'warning' };
  }
  if (isNaN(cleanPrice) || cleanPrice <= 0) {
    return { status: 'error', message: `Invalid price: ${params.price}. Price must be greater than zero.`, earcon: 'warning' };
  }
  if (isNaN(cleanQuantity) || cleanQuantity <= 0) {
    return { status: 'error', message: `Invalid quantity: ${params.quantity}. Quantity must be greater than zero.`, earcon: 'warning' };
  }
  if (cleanSellingMode === 'loose_weight' && cleanUnitType !== 'kg') {
    return { status: 'error', message: `Selling mode loose_weight requires 'kg' unit type. Received: ${cleanUnitType}`, earcon: 'warning' };
  }

  // Calculate line total using centralized pricing rules (loose-weight ceiling)
  let lineTotal: number;
  try {
    lineTotal = calculateLineTotal({
      sellingMode: cleanSellingMode,
      unit: cleanUnitType,
      quantity: cleanQuantity,
      unitPrice: cleanPrice,
      isPriceOverride: false,
    });
  } catch (err: any) {
    return { status: 'error', message: err.message, earcon: 'warning' };
  }

  // 3. Database execution if Supabase client present
  if (supabase) {
    const { data, error } = await supabase.rpc('register_catalog_item_and_add_line', {
      p_canonical_name: cleanName,
      p_alias_text: cleanAlias,
      p_selling_mode: cleanSellingMode,
      p_unit_type: cleanUnitType,
      p_price: cleanPrice,
      p_session_id: context.sessionId,
      p_quantity: cleanQuantity,
      p_spoken_quantity_label: params.spokenQuantityLabel || `${cleanQuantity} ${cleanUnitType}`,
      p_category: params.category || 'General',
    });

    if (error) {
      if (error.code === 'PGRST202') {
        // Fallback to table inserts
        console.warn('[Catalog] RPC register_catalog_item_and_add_line not found. Falling back to table inserts.');

        // Check for existing item
        let itemId: string;
        const { data: existing } = await supabase
          .from('items')
          .select('id')
          .ilike('canonical_name', cleanName)
          .maybeSingle();

        if (existing) {
          itemId = existing.id;
        } else {
          const { data: newItem, error: itemErr } = await supabase
            .from('items')
            .insert({
              canonical_name: cleanName,
              unit_type: cleanUnitType,
              current_price: cleanPrice,
              selling_mode: cleanSellingMode,
              category: params.category || 'General',
              is_active: true,
            })
            .select('id')
            .single();

          if (itemErr || !newItem) {
            return { status: 'error', message: `Failed to insert item: ${itemErr?.message}`, earcon: 'warning' };
          }
          itemId = newItem.id;

          await supabase.from('item_aliases').insert({
            item_id: itemId,
            alias_text: cleanAlias,
          });
        }

        const { data: insertedLine, error: lineErr } = await supabase
          .from('session_items')
          .insert({
            session_id: context.sessionId,
            item_id: itemId,
            quantity: cleanQuantity,
            unit: cleanUnitType,
            spoken_quantity_label: params.spokenQuantityLabel || `${cleanQuantity} ${cleanUnitType}`,
            unit_price_used: cleanPrice,
            is_price_override: false,
            line_total: lineTotal,
          })
          .select('id')
          .single();

        if (lineErr) {
          return { status: 'error', message: `Failed to insert line item: ${lineErr.message}`, earcon: 'warning' };
        }

        if (typeof (globalThis as any).__broadcastBillUpdate === 'function') {
          (globalThis as any).__broadcastBillUpdate(context.sessionId);
        }
        if (typeof (globalThis as any).__broadcastCatalogUpdate === 'function') {
          (globalThis as any).__broadcastCatalogUpdate();
        }

        return {
          status: 'ok',
          message: `Added ${params.spokenQuantityLabel || `${cleanQuantity} ${cleanUnitType}`} ${cleanName} (Rs ${lineTotal})`,
          earcon: 'chime',
          data: {
            item_id: itemId,
            canonical_name: cleanName,
            line_item_id: insertedLine?.id,
            line_total: lineTotal,
            unit_price: cleanPrice,
            quantity: cleanQuantity,
          },
        };
      }

      return {
        status: 'error',
        message: `Failed to register and bill item: ${error.message}`,
        earcon: 'warning',
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (typeof (globalThis as any).__broadcastBillUpdate === 'function') {
      (globalThis as any).__broadcastBillUpdate(context.sessionId);
    }
    if (typeof (globalThis as any).__broadcastCatalogUpdate === 'function') {
      (globalThis as any).__broadcastCatalogUpdate();
    }

    return {
      status: 'ok',
      message: `Added ${params.spokenQuantityLabel || `${cleanQuantity} ${cleanUnitType}`} ${cleanName} (Rs ${row?.line_total || lineTotal})`,
      earcon: 'chime',
      data: row || {
        canonical_name: cleanName,
        line_total: lineTotal,
        unit_price: cleanPrice,
        quantity: cleanQuantity,
      },
    };
  }

  // In-memory fallback
  const existingDynamic = getAllCatalogItems().find(
    (i) => i.canonical_name.toLowerCase() === cleanName.toLowerCase()
  );
  let itemId = existingDynamic?.id;

  if (!itemId) {
    itemId = `dyn-item-${Date.now()}`;
    addDynamicCatalogItem({
      id: itemId,
      canonical_name: cleanName,
      unit_type: cleanUnitType,
      selling_mode: cleanSellingMode,
      current_price: cleanPrice,
      category: params.category || 'General',
      aliases: [cleanAlias],
      is_active: true,
    });
  }

  const lineItemId = `mem-line-${Date.now()}`;
  const lineItemRecord = {
    id: lineItemId,
    session_id: context.sessionId,
    item_id: itemId,
    canonical_name: cleanName,
    items: {
      id: itemId,
      canonical_name: cleanName,
      unit_type: cleanUnitType,
      selling_mode: cleanSellingMode,
      current_price: cleanPrice,
      category: params.category || 'General',
    },
    quantity: cleanQuantity,
    unit: cleanUnitType,
    spoken_quantity_label: params.spokenQuantityLabel || `${cleanQuantity} ${cleanUnitType}`,
    unit_price_used: cleanPrice,
    is_price_override: false,
    line_total: lineTotal,
    created_at: new Date().toISOString(),
  };

  const list = IN_MEMORY_SESSION_ITEMS.get(context.sessionId) || [];
  list.push(lineItemRecord);
  IN_MEMORY_SESSION_ITEMS.set(context.sessionId, list);

  const sessionRecord = IN_MEMORY_SESSIONS.get(context.sessionId);
  if (sessionRecord) {
    sessionRecord.subtotal = Math.round((sessionRecord.subtotal + lineTotal) * 100) / 100;
  }

  if (typeof (globalThis as any).__broadcastBillUpdate === 'function') {
    (globalThis as any).__broadcastBillUpdate(context.sessionId);
  }

  return {
    status: 'ok',
    message: `Added ${params.spokenQuantityLabel || `${cleanQuantity} ${cleanUnitType}`} ${cleanName} (Rs ${lineTotal})`,
    earcon: 'chime',
    data: {
      item_id: itemId,
      canonical_name: cleanName,
      line_item_id: lineItemId,
      line_total: lineTotal,
      unit_price: cleanPrice,
      quantity: cleanQuantity,
    },
  };
}

export interface PreparedCatalogConfirmation {
  status: 'ok';
  action: 'register_catalog_item' | 'update_catalog_price';
  itemName: string;
  aliasText?: string;
  unitType: CanonicalCatalogUnit;
  rate: number;
  sellingMode: SellingMode;
  packLabel?: string;
  category?: string;
  existingItemId?: string;
  oldPrice?: number;
}

/**
 * Validates a voice catalog mutation WITHOUT writing to the database or in-memory catalog.
 * Returns prepared confirmation details on success, or an error ToolExecutionResult if invalid/duplicate.
 */
export async function prepareCatalogConfirmation(
  toolName: 'register_catalog_item' | 'update_catalog_price',
  args: any,
  _context: SessionContext,
  supabaseClient?: any
): Promise<PreparedCatalogConfirmation | ToolExecutionResult> {
  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();

  if (toolName === 'register_catalog_item') {
    const cleanItemName = (args?.item_name || '').trim();
    if (!cleanItemName) {
      return {
        status: 'error',
        message: 'Item name cannot be empty for catalog registration.',
        earcon: 'warning',
      };
    }

    if (args?.price_text === undefined || args?.price_text === null) {
      return {
        status: 'error',
        message: 'Price is required for catalog registration.',
        earcon: 'warning',
      };
    }

    const rateRes = resolveCatalogRate({
      priceText: args.price_text,
      perQuantityText: args.per_quantity_text,
      unitType: args.unit_type,
      category: args.category,
    });
    if (!rateRes.ok) {
      const isUnitErr = rateRes.code === 'INVALID_UNIT' || rateRes.code === 'UNIT_MISMATCH' || rateRes.code === 'MISSING_UNIT';
      return {
        status: isUnitErr ? 'unit_mismatch' : 'error',
        message: rateRes.error,
        earcon: 'warning',
      };
    }

    const cleanAlias = (args.alias_text || cleanItemName).trim().toLowerCase();

    if (supabase) {
      const { data: existingCanonical } = await supabase
        .from('items')
        .select('id, canonical_name, unit_type, current_price')
        .ilike('canonical_name', cleanItemName)
        .maybeSingle();

      if (existingCanonical) {
        return {
          status: 'error',
          message: `${existingCanonical.canonical_name} already exists at ₹${existingCanonical.current_price}/${existingCanonical.unit_type}. Say 'rate … karo' to change it.`,
          earcon: 'warning',
        };
      }

      const { data: existingAliasRow } = await supabase
        .from('item_aliases')
        .select('item_id, alias_text, items(canonical_name)')
        .ilike('alias_text', cleanAlias)
        .maybeSingle();

      if (existingAliasRow) {
        const matchedName = (existingAliasRow as any).items?.canonical_name || 'an existing item';
        return {
          status: 'error',
          message: `Alias "${cleanAlias}" is already mapped to "${matchedName}".`,
          earcon: 'warning',
        };
      }

      // Near-match check matching migration 11 (similarity >= 0.85) so typos fail before showing the Save card
      const { data: allDbAliases } = await supabase
        .from('item_aliases')
        .select('alias_text, items(canonical_name)');

      if (allDbAliases && allDbAliases.length > 0) {
        for (const row of allDbAliases) {
          if (row.alias_text && trigramSimilarity(row.alias_text, cleanAlias) >= 0.85) {
            const matchedName = (row as any).items?.canonical_name || 'an existing item';
            return {
              status: 'error',
              message: `Spoken alias "${cleanAlias}" is too similar to existing alias "${row.alias_text}" for "${matchedName}".`,
              earcon: 'warning',
            };
          }
        }
      }
    } else {
      const allItems = getAllCatalogItems();
      const existingName = allItems.find(
        (i) => i.canonical_name.toLowerCase() === cleanItemName.toLowerCase()
      );
      if (existingName) {
        const existingPrice = IN_MEMORY_CATALOG_PRICES.get(existingName.id) ?? existingName.current_price;
        return {
          status: 'error',
          message: `${existingName.canonical_name} already exists at ₹${existingPrice}/${existingName.unit_type}. Say 'rate … karo' to change it.`,
          earcon: 'warning',
        };
      }

      const existingAlias = allItems.find((i) =>
        i.aliases.some((a) => a.toLowerCase() === cleanAlias)
      );
      if (existingAlias) {
        return {
          status: 'error',
          message: `Alias "${cleanAlias}" is already mapped to "${existingAlias.canonical_name}".`,
          earcon: 'warning',
        };
      }

      for (const item of allItems) {
        for (const a of item.aliases) {
          if (trigramSimilarity(a, cleanAlias) >= 0.85) {
            return {
              status: 'error',
              message: `Spoken alias "${cleanAlias}" is too similar to existing alias "${a}" for "${item.canonical_name}".`,
              earcon: 'warning',
            };
          }
        }
      }
    }

    return {
      status: 'ok',
      action: 'register_catalog_item',
      itemName: cleanItemName,
      aliasText: cleanAlias,
      unitType: rateRes.unit,
      rate: rateRes.rate,
      sellingMode: rateRes.sellingMode,
      packLabel: rateRes.packLabel,
      category: args.category || 'General',
    };
  }

  // update_catalog_price
  const cleanItemName = (args?.item_name || '').trim();
  if (!cleanItemName) {
    return {
      status: 'error',
      message: 'Invalid item_name',
      earcon: 'warning',
    };
  }

  const resolveRes = await resolveItem(cleanItemName, { supabaseClient: supabase });
  if (resolveRes.status !== 'ok' || !resolveRes.item) {
    const preCheck = parsePricePhrase(args?.new_price);
    if (!preCheck.valid) {
      return {
        status: 'error',
        message: `Invalid rate: "${args?.new_price}". ${preCheck.error || ''}`,
        earcon: 'warning',
      };
    }
    return {
      status: resolveRes.status,
      message: `Cannot update rate: item "${cleanItemName}" not found`,
      earcon: 'warning',
    };
  }

  const item = resolveRes.item;
  if (String(item.unit_type || '').toLowerCase() === 'g') {
    return {
      status: 'error',
      message: `"${item.canonical_name}" uses legacy unit 'g'. Convert it to 'kg' before changing its price to avoid 1000x repricing.`,
      earcon: 'warning',
    };
  }
  const rateRes = resolveCatalogRate({
    priceText: args?.new_price,
    perQuantityText: args?.per_quantity_text,
    unitType: item.unit_type,
    category: (item as any).category,
  });
  if (!rateRes.ok) {
    return {
      status: rateRes.code === 'UNIT_MISMATCH' ? 'unit_mismatch' : 'error',
      message: `Invalid rate: ${rateRes.error}`,
      earcon: 'warning',
    };
  }

  const itemId = item.id || (item as any).item_id;
  const oldPrice = (!supabase && IN_MEMORY_CATALOG_PRICES.has(itemId))
    ? IN_MEMORY_CATALOG_PRICES.get(itemId)!
    : item.current_price;

  return {
    status: 'ok',
    action: 'update_catalog_price',
    itemName: item.canonical_name,
    unitType: rateRes.unit,
    rate: rateRes.rate,
    sellingMode: rateRes.sellingMode,
    packLabel: rateRes.packLabel,
    existingItemId: itemId,
    oldPrice,
  };
}

/**
 * Atomically claims and commits a pending voice catalog confirmation (R1.3).
 * Never writes if expired, missing, wrong session, or already confirmed.
 */
export async function confirmPendingCatalogItem(
  pendingId: string,
  context: SessionContext,
  supabaseClient?: any
): Promise<ToolExecutionResult & { action?: 'register_catalog_item' | 'update_catalog_price' }> {
  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();

  if (!context?.sessionId) {
    return {
      status: 'no_active_session',
      message: 'No active billing session found.',
      earcon: 'warning',
    };
  }

  const pending = claimPendingCatalogConfirmation(pendingId, context.sessionId);
  if (!pending) {
    return {
      status: 'error',
      message: 'Pending catalogue confirmation expired, was cancelled, or was already saved.',
      earcon: 'warning',
    };
  }

  if (pending.action === 'register_catalog_item') {
    const res = await handleRegisterCatalogItem(
      {
        item_name: pending.itemName,
        alias_text: pending.aliasText,
        price_text: pending.rate,
        unit_type: pending.unitType,
        category: pending.category,
      },
      supabase
    );
    if (res.status === 'ok' && pending.packLabel) {
      return {
        ...res,
        action: pending.action,
        message: `Registered "${pending.itemName}" at Rs ${pending.rate}/${pending.unitType} (${pending.packLabel})`,
        data: { ...res.data, pack_label: pending.packLabel },
      };
    }
    return { ...res, action: pending.action };
  }

  const res = await handleUpdateCatalogPrice(
    {
      item_name: pending.itemName,
      new_price: pending.rate,
      expected_item_id: pending.existingItemId,
    },
    context,
    supabase
  );
  if (res.status === 'ok' && pending.packLabel) {
    return {
      ...res,
      action: pending.action,
      message: `Updated catalog price of ${pending.itemName} from Rs ${pending.oldPrice} to Rs ${pending.rate}/${pending.unitType} (${pending.packLabel})`,
      data: { ...res.data, pack_label: pending.packLabel },
    };
  }
  return { ...res, action: pending.action };
}

/**
 * Confirms an operator-selected candidate for a previously held ambiguous voice line.
 * Implements Task 4: Server-validated explicit confirmation with atomic claim,
 * authoritative price recheck, session integrity validation, and single bill line insertion.
 * Never creates or mutates catalog items or aliases.
 */
export async function confirmPendingCandidateItem(
  pendingId: string,
  selectedCandidateId: string,
  context: SessionContext,
  supabaseClient?: any
): Promise<ToolExecutionResult> {
  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();

  if (!context?.sessionId) {
    return {
      status: 'no_active_session',
      message: 'No active billing session found.',
      earcon: 'warning',
    };
  }

  // 1. Atomically claim/consume the pending confirmation (prevents replay/double writes)
  const pending = claimPendingConfirmation(pendingId, context.sessionId);
  if (!pending) {
    return {
      status: 'error',
      message: 'Invalid, expired, or already confirmed pending item.',
      earcon: 'warning',
    };
  }

  // 2. Validate selected candidate belongs to the server-issued candidate list
  const isCandidateValid = pending.candidates.some((c) => c.id === selectedCandidateId);
  if (!isCandidateValid) {
    return {
      status: 'error',
      message: 'Selected candidate does not belong to this pending ambiguity prompt.',
      earcon: 'warning',
    };
  }

  // 3. Verify session is not finalized or closed
  let activeStatus = context.status;
  if (supabase) {
    try {
      const selectBuilder = supabase.from('sessions')?.select('status');
      if (typeof selectBuilder?.eq === 'function') {
        const { data: dbSess } = await selectBuilder.eq('id', context.sessionId).maybeSingle();
        if (dbSess?.status) activeStatus = dbSess.status;
      }
    } catch {
      // Retain context.status
    }
  } else {
    const memSess = IN_MEMORY_SESSIONS.get(context.sessionId);
    if (memSess) activeStatus = memSess.status;
  }

  if (activeStatus === 'finalized' || activeStatus === 'closed') {
    return {
      status: 'error',
      message: 'Cannot add items to a finalized bill session.',
      earcon: 'warning',
    };
  }

  // 4. Fetch authoritative, current catalog item to prevent stale pricing
  let targetItem: { id: string; canonical_name: string; unit_type: string; current_price: number } | null = null;

  if (supabase) {
    const { data: dbItem, error: dbError } = await supabase
      .from('items')
      .select('id, canonical_name, unit_type, current_price')
      .eq('id', selectedCandidateId)
      .maybeSingle();

    if (!dbError && dbItem) {
      targetItem = dbItem;
    }
  }

  if (!targetItem) {
    const allItems = getAllCatalogItems();
    const fallbackItem = allItems.find((i) => i.id === selectedCandidateId);
    if (fallbackItem) {
      targetItem = {
        id: fallbackItem.id,
        canonical_name: fallbackItem.canonical_name,
        unit_type: fallbackItem.unit_type,
        current_price: (!supabase && IN_MEMORY_CATALOG_PRICES.has(fallbackItem.id))
          ? IN_MEMORY_CATALOG_PRICES.get(fallbackItem.id)!
          : fallbackItem.current_price,
      };
    }
  }

  if (!targetItem) {
    return {
      status: 'error',
      message: `Selected catalog item "${selectedCandidateId}" was not found in catalog.`,
      earcon: 'warning',
    };
  }

  // 5. Price calculation using server authoritative price and original validated quantity
  const isOverride = Boolean(pending.price_override);
  const unitPriceUsed = pending.price_override !== undefined ? pending.price_override : targetItem.current_price;
  const sellingMode = (targetItem as any).selling_mode || inferSellingMode(targetItem.unit_type);
  const lineTotal = calculateLineTotal({
    sellingMode,
    unit: targetItem.unit_type,
    quantity: pending.parsedQuantity,
    unitPrice: unitPriceUsed,
    isPriceOverride: isOverride,
  });

  // 6. Insert row into session_items
  if (supabase) {
    const { data: lineItem, error: insertError } = await supabase
      .from('session_items')
      .insert({
        session_id: context.sessionId,
        item_id: targetItem.id,
        quantity: pending.parsedQuantity,
        unit: targetItem.unit_type,
        spoken_quantity_label: pending.quantity_text,
        unit_price_used: unitPriceUsed,
        is_price_override: isOverride,
        line_total: lineTotal,
      })
      .select()
      .single();

    if (insertError || !lineItem) {
      return {
        status: 'error',
        message: `Database write failed: ${insertError?.message || 'Unknown error'}`,
        earcon: 'warning',
      };
    }

    if (typeof (globalThis as any).__broadcastBillUpdate === 'function') {
      (globalThis as any).__broadcastBillUpdate(context.sessionId);
    }

    return {
      status: 'ok',
      message: `Added ${pending.quantity_text} ${targetItem.canonical_name} at Rs ${unitPriceUsed}`,
      earcon: 'chime',
      data: {
        line_item_id: lineItem.id,
        canonical_name: targetItem.canonical_name,
        quantity: pending.parsedQuantity,
        unit: targetItem.unit_type,
        spoken_label: pending.quantity_text,
        unit_price: unitPriceUsed,
        is_price_override: isOverride,
        line_total: lineTotal,
      },
    };
  }

  // Offline / Mock in-memory insertion
  const mockId = `mock-row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const fallbackItem = {
    id: mockId,
    session_id: context.sessionId,
    item_id: targetItem.id,
    quantity: pending.parsedQuantity,
    unit: targetItem.unit_type,
    spoken_quantity_label: pending.quantity_text,
    unit_price_used: unitPriceUsed,
    is_price_override: isOverride,
    line_total: lineTotal,
    created_at: new Date().toISOString(),
    items: {
      id: targetItem.id,
      canonical_name: targetItem.canonical_name,
      unit_type: targetItem.unit_type,
      current_price: targetItem.current_price,
    },
  };

  const currentItems = IN_MEMORY_SESSION_ITEMS.get(context.sessionId) || [];
  currentItems.push(fallbackItem);
  IN_MEMORY_SESSION_ITEMS.set(context.sessionId, currentItems);

  // Update session subtotal
  const sessionRecord = IN_MEMORY_SESSIONS.get(context.sessionId);
  if (sessionRecord) {
    sessionRecord.subtotal = Math.round((sessionRecord.subtotal + lineTotal) * 100) / 100;
  }

  if (typeof (globalThis as any).__broadcastBillUpdate === 'function') {
    (globalThis as any).__broadcastBillUpdate(context.sessionId);
  }

  return {
    status: 'ok',
    message: `Added ${pending.quantity_text} ${targetItem.canonical_name} at Rs ${unitPriceUsed}`,
    earcon: 'chime',
    data: {
      line_item_id: mockId,
      canonical_name: targetItem.canonical_name,
      quantity: pending.parsedQuantity,
      unit: targetItem.unit_type,
      spoken_label: pending.quantity_text,
      unit_price: unitPriceUsed,
      is_price_override: isOverride,
      line_total: lineTotal,
    },
  };
}

export interface MergeCatalogItemsParams {
  sourceId: string;
  targetId: string;
  activeSessionId?: string;
  supabaseClient?: any;
}

export interface MergeCatalogItemsResult {
  status: 'ok' | 'error';
  message: string;
  earcon?: 'chime' | 'warning';
  data?: {
    survivor_id: string;
    survivor_name: string;
    archived_id: string;
    archived_name: string;
    reassigned_aliases_count: number;
    updated_session_rows_count: number;
  };
}

export async function mergeCatalogItems(
  params: MergeCatalogItemsParams
): Promise<MergeCatalogItemsResult> {
  // 1. Reject self-merge
  if (params.sourceId === params.targetId) {
    return {
      status: 'error',
      message: `Cannot merge an item into itself (${params.sourceId})`,
      earcon: 'warning',
    };
  }

  const supabase = params.supabaseClient !== undefined ? params.supabaseClient : getServerSupabase();

  if (supabase) {
    try {
      const { data, error } = await supabase.rpc('merge_catalog_items', {
        p_source_id: params.sourceId,
        p_target_id: params.targetId,
        p_active_session_id: params.activeSessionId || null,
      });

      if (error) {
        return {
          status: 'error',
          message: error.message || 'Database merge RPC failed',
          earcon: 'warning',
        };
      }

      const res = Array.isArray(data) ? data[0] : data;
      if (res) {
        return {
          status: 'ok',
          message: `Merged ${res.archived_name} into ${res.survivor_name}`,
          earcon: 'chime',
          data: {
            survivor_id: res.survivor_id,
            survivor_name: res.survivor_name,
            archived_id: res.archived_id,
            archived_name: res.archived_name,
            reassigned_aliases_count: res.reassigned_aliases_count,
            updated_session_rows_count: res.updated_session_rows_count,
          },
        };
      }
    } catch (err: any) {
      console.warn('[mergeCatalogItems] Supabase RPC failed or unmocked, falling back to in-memory:', err.message);
    }
  }

  // Fallback: In-memory store
  const allItems = getAllCatalogItems();
  const source = allItems.find((i) => i.id === params.sourceId);
  if (!source) {
    return {
      status: 'error',
      message: `Source item not found with id: ${params.sourceId}`,
      earcon: 'warning',
    };
  }

  const target = allItems.find((i) => i.id === params.targetId);
  if (!target || target.is_active === false) {
    return {
      status: 'error',
      message: `Target survivor item not found or is already archived: ${params.targetId}`,
      earcon: 'warning',
    };
  }

  const sourceMode = source.selling_mode || inferSellingMode(source.unit_type, source.category);
  const targetMode = target.selling_mode || inferSellingMode(target.unit_type, target.category);
  if (sourceMode !== targetMode) {
    return {
      status: 'error',
      message: `Incompatible selling modes cannot be merged: source "${source.canonical_name}" (${sourceMode}) vs survivor "${target.canonical_name}" (${targetMode})`,
      earcon: 'warning',
    };
  }

  // Active session status check
  if (params.activeSessionId) {
    const sessionRecord = IN_MEMORY_SESSIONS.get(params.activeSessionId);
    if (sessionRecord && (sessionRecord.status === 'finalized' || sessionRecord.status === 'closed')) {
      return {
        status: 'error',
        message: `Cannot modify items in a finalized bill (session_id: ${params.activeSessionId}, status: ${sessionRecord.status})`,
        earcon: 'warning',
      };
    }
  }

  // Archive source item
  source.is_active = false;
  source.archived_at = new Date().toISOString();
  source.replaced_by_item_id = target.id;

  // Reassign aliases
  if (!target.aliases) target.aliases = [];
  const existingAliases = new Set(target.aliases.map((a) => a.toLowerCase().trim()));
  let reassignedCount = 0;

  for (const alias of source.aliases || []) {
    const clean = alias.toLowerCase().trim();
    if (!existingAliases.has(clean)) {
      target.aliases.push(alias);
      existingAliases.add(clean);
      reassignedCount++;
    }
  }

  const cleanSourceName = source.canonical_name.toLowerCase().trim();
  if (!existingAliases.has(cleanSourceName)) {
    target.aliases.push(source.canonical_name);
    existingAliases.add(cleanSourceName);
  }

  // Update rows in active open session if applicable
  let updatedRowsCount = 0;
  if (params.activeSessionId) {
    const sessionRecord = IN_MEMORY_SESSIONS.get(params.activeSessionId);
    if (sessionRecord && sessionRecord.status === 'open') {
      const items = IN_MEMORY_SESSION_ITEMS.get(params.activeSessionId) || [];
      for (const item of items) {
        if (item.item_id === source.id) {
          item.item_id = target.id;
          if (item.items) {
            item.items.id = target.id;
            item.items.canonical_name = target.canonical_name;
            item.items.current_price = target.current_price;
            item.items.unit_type = target.unit_type;
          }
          updatedRowsCount++;
        }
      }
    }
  }

  if (typeof (globalThis as any).__broadcastCatalogUpdate === 'function') {
    (globalThis as any).__broadcastCatalogUpdate();
  }

  return {
    status: 'ok',
    message: `Merged ${source.canonical_name} into ${target.canonical_name}`,
    earcon: 'chime',
    data: {
      survivor_id: target.id,
      survivor_name: target.canonical_name,
      archived_id: source.id,
      archived_name: source.canonical_name,
      reassigned_aliases_count: reassignedCount,
      updated_session_rows_count: updatedRowsCount,
    },
  };
}

