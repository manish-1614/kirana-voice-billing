/**
 * Kirana Voice Billing — Tool Dispatcher Test Suite
 *
 * Safety boundary: ALL tests run against the deterministic in-memory store
 * (dispatchToolCall with supabaseClient=null) or an injected mock Supabase client.
 * This file never reads .env.local, never imports dotenv, and never contacts
 * a live Supabase project or the Gemini API.
 *
 * Verifies all 6 tool handlers (18 cases):
 * - add_line_item (pricing snapshot, quantity parsing, unit mismatch, ambiguity)
 * - edit_last_line_item (delete_row, change_quantity, change_price, change_item)
 * - update_catalog_price (atomic RPC path + failure surfacing)
 * - close_bill (status update and final subtotal)
 * - start_new_bill (atomic sequential token, RPC failure fail-closed)
 * - open_session (resuming existing daily tokens)
 */

import { getAllCatalogItems } from './catalog-data';
import {
  dispatchToolCall,
  createNewSession,
  SessionContext,
  resetInMemoryStore,
  IN_MEMORY_SESSION_ITEMS,
  IN_MEMORY_SESSIONS,
  IN_MEMORY_CATALOG_PRICES,
  registerCatalogItemAndAddLine,
} from './tool-dispatcher';

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runTests() {
  console.log('\n--- Running Tool Dispatcher Test Suite (In-Memory / Isolated) ---\n');
  resetInMemoryStore();

  // Helper to ensure all calls run against the deterministic in-memory store
  const dispatch = (name: string, args: any, ctx: SessionContext) =>
    dispatchToolCall(name, args, ctx, null);

  // Step 1: Create a fresh session for testing (null client forces safe in-memory mode)
  const context: SessionContext = await createNewSession(null);
  console.log(`✅ Test Session Created: Token #${context.customerNumber} (${context.sessionId})`);

  // Test 1: add_line_item (chini, 1 paav -> 250g of Sugar)
  const res1 = await dispatch('add_line_item', {
    item_name: 'chini',
    quantity_text: '1 paav',
  }, context);

  assert(res1.status === 'ok', `Expected status 'ok', got ${res1.status}: ${res1.message}`);
  assert(res1.earcon === 'chime', `Expected earcon 'chime', got ${res1.earcon}`);
  assert(res1.data.quantity === 0.25, `Expected 0.25 kg, got ${res1.data.quantity}`);
  assert(res1.data.line_total === 11, `Expected Rs 11, got ${res1.data.line_total}`);
  console.log(`✅ Test 1 Passed: Added 1 paav chini -> Rs ${res1.data.line_total} (chime)`);

  // Test 2: add_line_item with price override ("aata", "2 kilo", override: 35)
  const res2 = await dispatch('add_line_item', {
    item_name: 'aata',
    quantity_text: '2 kilo',
    price_override: 35,
  }, context);

  assert(res2.status === 'ok', `Expected status 'ok', got ${res2.status}`);
  assert(res2.data.is_price_override === true, 'Expected is_price_override to be true');
  assert(res2.data.line_total === 70, `Expected Rs 70, got ${res2.data.line_total}`);
  console.log(`✅ Test 2 Passed: Added aata with price override Rs 35 -> Rs ${res2.data.line_total}`);

  // Test 3: add_line_item unit mismatch ("chini", "2 packet")
  const res3 = await dispatch('add_line_item', {
    item_name: 'chini',
    quantity_text: '2 packet',
  }, context);

  assert(res3.status === 'unit_mismatch', `Expected 'unit_mismatch', got ${res3.status}`);
  assert(res3.earcon === 'warning', 'Expected earcon warning');
  console.log(`✅ Test 3 Passed: Unit mismatch rejected correctly: ${res3.message}`);

  // Test 4: add_line_item not_found ("unknown_grocery_xyz")
  const res4 = await dispatch('add_line_item', {
    item_name: 'unknown_grocery_xyz',
    quantity_text: '1 kilo',
  }, context);

  assert(res4.status === 'not_found', `Expected 'not_found', got ${res4.status}`);
  assert(res4.earcon === 'warning', 'Expected earcon warning');
  console.log(`✅ Test 4 Passed: Unrecognized item rejected with warning: ${res4.message}`);

  // Test 5: edit_last_line_item (change_quantity to "1 kilo" on aata)
  const res5 = await dispatch('edit_last_line_item', {
    correction_type: 'change_quantity',
    new_value: '1 kilo',
  }, context);

  assert(res5.status === 'ok', `Expected 'ok', got ${res5.status}`);
  assert(res5.data.line_total === 35, `Expected Rs 35, got ${res5.data.line_total}`);
  console.log(`✅ Test 5 Passed: Corrected last item quantity to 1 kilo -> Rs ${res5.data.line_total}`);

  // Test 6: edit_last_line_item (delete_row on aata)
  const res6 = await dispatch('edit_last_line_item', {
    correction_type: 'delete_row',
  }, context);

  assert(res6.status === 'ok', `Expected 'ok', got ${res6.status}`);
  console.log(`✅ Test 6 Passed: Deleted last row successfully: ${res6.message}`);

  // Test 7: update_catalog_price (chini ka rate 75 karo)
  const res7 = await dispatch('update_catalog_price', {
    item_name: 'chini',
    new_price: 75,
  }, context);

  assert(res7.status === 'ok', `Expected 'ok', got ${res7.status}`);
  assert(res7.data.new_price === 75, 'Expected new price 75');
  console.log(`✅ Test 7 Passed: Updated catalog rate: ${res7.message}`);

  // Revert catalog price back to 44 so catalog stays clean
  await dispatch('update_catalog_price', {
    item_name: 'chini',
    new_price: 44,
  }, context);
  console.log(`✅ Reverted test catalog rate back to Rs 44.`);

  // Test 8: close_bill
  const res8 = await dispatch('close_bill', {}, context);
  assert(res8.status === 'ok', `Expected 'ok', got ${res8.status}`);
  assert(res8.data.subtotal === 11, `Expected remaining subtotal Rs 11, got ${res8.data.subtotal}`);
  console.log(`✅ Test 8 Passed: Bill closed successfully: ${res8.message}`);

  // Test 9: open_session (reopen the token we just closed)
  const res9 = await dispatch('open_session', {
    token_number: context.customerNumber,
  }, context);

  assert(res9.status === 'ok', `Expected 'ok', got ${res9.status}`);
  assert(res9.data.customer_number === context.customerNumber, 'Expected matching customer number');
  assert(res9.data.status === 'resumed', `Expected resumed status, got ${res9.data.status}`);
  console.log(`✅ Test 9 Passed: Reopened session token #${res9.data.customer_number}`);

  // Test 10: start_new_bill (atomic increment)
  const res10 = await dispatch('start_new_bill', {}, context);
  assert(res10.status === 'ok', `Expected 'ok', got ${res10.status}`);
  assert(res10.data.customer_number > context.customerNumber, 'Expected higher customer token');
  console.log(`✅ Test 10 Passed: Started new bill -> Token #${res10.data.customer_number}`);

  // Test 11: add_line_item with Hindi price word phrase ("besan", "1 kilo", price_override: "nabbe rupaye")
  const res11 = await dispatch('add_line_item', {
    item_name: 'besan',
    quantity_text: '1 kilo',
    price_override: 'nabbe rupaye',
  }, res10.contextUpdate ? { ...context, ...res10.contextUpdate } : context);

  assert(res11.status === 'ok', `Expected 'ok', got ${res11.status}`);
  assert(res11.data.unit_price === 90, `Expected unit price 90, got ${res11.data.unit_price}`);
  console.log(`✅ Test 11 Passed: Added line item with spoken Hindi price phrase "nabbe rupaye" -> Rs ${res11.data.unit_price}`);

  // Test 12: Ensure override is NOT carried over to next line item in the session
  const res12 = await dispatch('add_line_item', {
    item_name: 'besan',
    quantity_text: '1 kilo',
  }, res10.contextUpdate ? { ...context, ...res10.contextUpdate } : context);

  assert(res12.status === 'ok', `Expected 'ok', got ${res12.status}`);
  assert(res12.data.is_price_override === false, 'Next item without override must have is_price_override: false');
  console.log(`✅ Test 12 Passed: Subsequent item correctly used default catalog rate without leaking previous override.`);

  // Test 13: Injected mock Supabase client seam verification
  let mockSupabaseInsertCalled = false as boolean;
  const mockDbClient = {
    from: (table: string) => ({
      insert: (record: any) => ({
        select: () => ({
          single: async () => {
            mockSupabaseInsertCalled = true;
            return {
              data: {
                id: 'mock-line-item-123',
                ...record,
              },
              error: null,
            };
          },
        }),
      }),
      select: () => ({
        ilike: () => ({
          maybeSingle: async () => ({ data: null }),
        }),
      }),
    }),
    rpc: async () => ({ data: null, error: null }),
  };

  const res13 = await dispatchToolCall('add_line_item', {
    item_name: 'chini',
    quantity_text: '1 paav',
  }, context, mockDbClient);

  assert(res13.status === 'ok', `Expected status 'ok', got ${res13.status}`);
  assert(mockSupabaseInsertCalled === true, 'Injected mock Supabase client insert must be called');
  console.log('✅ Test 13 Passed: Dependency injection with mock Supabase client operates deterministically.');

  // Test 14: Non-positive quantity ("0 kilo") fails closed without adding row
  const beforeCount14 = (IN_MEMORY_SESSION_ITEMS.get(context.sessionId) || []).length;
  const res14 = await dispatchToolCall('add_line_item', {
    item_name: 'chini',
    quantity_text: '0 kilo',
  }, context, null);

  assert(res14.status === 'error', `Expected status 'error' for 0 kilo, got ${res14.status}`);
  assert(res14.earcon === 'warning', 'Expected warning earcon for 0 kilo');
  const afterCount14 = (IN_MEMORY_SESSION_ITEMS.get(context.sessionId) || []).length;
  assert(beforeCount14 === afterCount14, '0 kilo must not insert a row into session items');
  console.log('✅ Test 14 Passed: "0 kilo" is rejected fail-closed without modifying session items.');

  // Test 15: Unrecognized colloquial text ("kuch packet") fails closed without adding row
  const beforeCount15 = (IN_MEMORY_SESSION_ITEMS.get(context.sessionId) || []).length;
  const res15 = await dispatchToolCall('add_line_item', {
    item_name: 'maggi',
    quantity_text: 'kuch packet',
  }, context, null);

  assert(res15.status === 'error', `Expected status 'error' for unrecognized quantity, got ${res15.status}`);
  assert(res15.earcon === 'warning', 'Expected warning earcon for unrecognized quantity');
  const afterCount15 = (IN_MEMORY_SESSION_ITEMS.get(context.sessionId) || []).length;
  assert(beforeCount15 === afterCount15, 'Unrecognized quantity must not insert a row into session items');
  console.log('✅ Test 15 Passed: Unrecognized quantity phrase is rejected fail-closed without modifying session items.');

  // Test 16: edit_last_line_item with change_quantity to 0 or negative fails closed
  const res16 = await dispatchToolCall('edit_last_line_item', {
    correction_type: 'change_quantity',
    new_value: '0 kilo',
  }, context, null);

  assert(res16.status === 'error', `Expected status 'error' for edit with 0 kilo, got ${res16.status}`);
  assert(res16.earcon === 'warning', 'Expected warning earcon for 0 kilo edit');
  console.log('✅ Test 16 Passed: Editing quantity to non-positive value is rejected fail-closed.');

  // Test 17: start_new_bill fails closed if token allocation RPC fails (no fallback to token 1)
  const failingRpcClient: any = {
    rpc: async (fnName: string) => {
      if (fnName === 'get_next_customer_token') {
        return { data: null, error: { message: 'Database connection timeout during token generation' } };
      }
      return { data: null, error: null };
    },
    from: () => ({
      insert: () => ({ select: () => ({ single: async () => ({ data: null, error: null }) }) }),
    }),
  };

  const res17 = await dispatchToolCall('start_new_bill', {}, context, failingRpcClient);
  assert(res17.status === 'error', `Expected status 'error' when token RPC fails, got ${res17.status}`);
  assert(res17.earcon === 'warning', 'Expected warning earcon on token allocation failure');
  assert(!!res17.message?.includes('Database connection timeout'), 'Error message must reflect token allocation failure');
  console.log('✅ Test 17 Passed: start_new_bill fails closed on token RPC error without defaulting to token 1.');

  // Test 18: update_catalog_price uses atomic RPC and surfaces failure if RPC fails
  let atomicRpcCalled = false as boolean;
  const atomicRpcClient: any = {
    rpc: async (fnName: string, params: any) => {
      if (fnName === 'resolve_item_by_alias') {
        return {
          data: [{
            item_id: 'sugar-uuid-1',
            canonical_name: 'Sugar (Chini)',
            unit_type: 'kg',
            current_price: 44,
            matched_alias: 'chini',
            similarity: 1.0,
            is_exact: true,
          }],
          error: null,
        };
      }
      if (fnName === 'update_item_catalog_price') {
        atomicRpcCalled = true;
        return { data: [{ item_id: params.p_item_id, canonical_name: 'Sugar (Chini)', old_price: 44, new_price: params.p_new_price }], error: null };
      }
      return { data: null, error: null };
    },
    from: () => ({
      select: () => ({
        ilike: () => ({
          maybeSingle: async () => ({
            data: { id: 'sugar-uuid-1', canonical_name: 'Sugar (Chini)', current_price: 44, unit_type: 'kg' },
            error: null,
          }),
        }),
      }),
    }),
  };

  const res18 = await dispatchToolCall('update_catalog_price', {
    item_name: 'Sugar (Chini)',
    new_price: 52,
  }, context, atomicRpcClient);

  assert(res18.status === 'ok', `Expected status 'ok', got ${res18.status}`);
  assert(atomicRpcCalled === true, 'Atomic RPC update_item_catalog_price must be called');
  console.log('✅ Test 18 Passed: update_catalog_price invokes atomic update_item_catalog_price RPC.');

  // Test 19: add_line_item with "shunya kilo" fails closed without adding row
  const beforeCount19 = (IN_MEMORY_SESSION_ITEMS.get(context.sessionId) || []).length;
  const res19 = await dispatchToolCall('add_line_item', {
    item_name: 'chini',
    quantity_text: 'shunya kilo',
  }, context, null);

  assert(res19.status === 'error', `Expected status 'error' for shunya kilo, got ${res19.status}`);
  assert(res19.earcon === 'warning', 'Expected warning earcon for shunya kilo');
  const afterCount19 = (IN_MEMORY_SESSION_ITEMS.get(context.sessionId) || []).length;
  assert(beforeCount19 === afterCount19, 'shunya kilo must not insert a row into session items');
  console.log('✅ Test 19 Passed: Spoken zero quantity "shunya kilo" is rejected fail-closed.');

  // Test 20: start_new_bill fails closed on session insertion collision / error
  const duplicateCollisionClient: any = {
    rpc: async (fnName: string) => {
      if (fnName === 'get_next_customer_token') {
        return { data: 5, error: null };
      }
      return { data: null, error: null };
    },
    from: (table: string) => ({
      insert: () => ({
        select: () => ({
          single: async () => ({
            data: null,
            error: { message: 'duplicate key value violates unique constraint "uq_session_date_token"' },
          }),
        }),
      }),
    }),
  };

  const res20 = await dispatchToolCall('start_new_bill', {}, context, duplicateCollisionClient);
  assert(res20.status === 'error', `Expected status 'error' when session insert collides, got ${res20.status}`);
  assert(res20.earcon === 'warning', 'Expected warning earcon on session insert collision');
  assert(!!res20.message?.includes('duplicate key value'), 'Error message must reflect unique constraint violation');
  console.log('✅ Test 20 Passed: start_new_bill fails closed on token collision without reporting fake success.');

  // Test 21: update_catalog_price reprices earlier non-override lines in active session
  resetInMemoryStore();
  const repricingContext = await createNewSession(null);
  // Add 2 kg chini at catalog rate Rs 44 -> Rs 88
  await dispatchToolCall('add_line_item', {
    item_name: 'chini',
    quantity_text: '2 kilo',
  }, repricingContext, null);

  let itemsBeforeUpdate = IN_MEMORY_SESSION_ITEMS.get(repricingContext.sessionId) || [];
  assert(itemsBeforeUpdate[0].unit_price_used === 44, 'Initial unit price should be 44');
  assert(itemsBeforeUpdate[0].line_total === 88, 'Initial line total should be 88');

  // Change catalog rate to Rs 50
  const res21 = await dispatchToolCall('update_catalog_price', {
    item_name: 'chini',
    new_price: 50,
  }, repricingContext, null);

  assert(res21.status === 'ok', 'Catalog price update should succeed');
  const itemsAfterUpdate = IN_MEMORY_SESSION_ITEMS.get(repricingContext.sessionId) || [];
  assert(itemsAfterUpdate[0].unit_price_used === 50, 'Line item unit price should be repriced to Rs 50');
  assert(itemsAfterUpdate[0].line_total === 100, 'Line total should be recalculated to Rs 100');
  const sessionAfter21 = IN_MEMORY_SESSIONS.get(repricingContext.sessionId);
  assert(sessionAfter21?.subtotal === 100, `Session subtotal should be updated to 100, got ${sessionAfter21?.subtotal}`);
  console.log('✅ Test 21 Passed: update_catalog_price reprices earlier non-override lines in active session.');

  // Test 22: update_catalog_price preserves explicit negotiated price overrides
  // Add 1 kg chini with explicit negotiated price override Rs 40
  await dispatchToolCall('add_line_item', {
    item_name: 'chini',
    quantity_text: '1 kilo',
    price_override: 40,
  }, repricingContext, null);

  // Update catalog rate to Rs 60
  await dispatchToolCall('update_catalog_price', {
    item_name: 'chini',
    new_price: 60,
  }, repricingContext, null);

  const itemsAfterOverrideCheck = IN_MEMORY_SESSION_ITEMS.get(repricingContext.sessionId) || [];
  const overrideItem = itemsAfterOverrideCheck.find((it: any) => it.is_price_override === true);
  assert(overrideItem !== undefined, 'Override item must be present');
  assert(overrideItem.unit_price_used === 40, 'Negotiated override price must be preserved at Rs 40');
  assert(overrideItem.line_total === 40, 'Negotiated line total must remain Rs 40');
  console.log('✅ Test 22 Passed: Explicit price overrides are preserved during catalog rate updates.');

  // Test 23: Failing atomic RPC fails closed without dual-write fallback
  const failingAtomicClient: any = {
    rpc: async (fnName: string) => {
      if (fnName === 'resolve_item_by_alias') {
        return {
          data: [{ item_id: 'sugar-1', canonical_name: 'Sugar (Chini)', unit_type: 'kg', current_price: 44, matched_alias: 'chini', similarity: 1.0, is_exact: true }],
          error: null,
        };
      }
      if (fnName === 'update_item_catalog_price') {
        return { data: null, error: { message: 'Database locked during atomic update' } };
      }
      return { data: null, error: null };
    },
    from: () => ({
      select: () => ({
        ilike: () => ({
          maybeSingle: async () => ({
            data: { id: 'sugar-1', canonical_name: 'Sugar (Chini)', current_price: 44, unit_type: 'kg' },
            error: null,
          }),
        }),
      }),
    }),
  };

  const res23 = await dispatchToolCall('update_catalog_price', {
    item_name: 'chini',
    new_price: 70,
  }, repricingContext, failingAtomicClient);

  assert(res23.status === 'error', 'Failing atomic RPC must fail closed with status error');
  assert(res23.earcon === 'warning', 'Expected warning earcon on RPC failure');
  assert(!!res23.message?.includes('Database locked'), 'Error message must reflect atomic RPC failure');
  console.log('✅ Test 23 Passed: Failing atomic RPC fails closed immediately without non-atomic fallback.');

  // Test 24: register_catalog_item registers new item without adding bill row
  const regSession: SessionContext = {
    sessionId: 'reg-session-1',
    customerNumber: 10,
    sessionDate: '2026-10-03',
    status: 'open',
  };
  const itemsBeforeReg = (IN_MEMORY_SESSION_ITEMS.get(regSession.sessionId) || []).length;

  const res24 = await dispatchToolCall('register_catalog_item', {
    item_name: 'Urad Dal',
    alias_text: 'urad dal',
    unit_type: 'kg',
    price_text: '120 rupya',
  }, regSession, null);

  assert(res24.status === 'ok', 'Registration should succeed');
  assert(res24.earcon === 'chime', 'Registration should produce chime earcon');
  assert(res24.data.canonical_name === 'Urad Dal', 'Canonical name mismatch');
  assert(res24.data.current_price === 120, 'Price should be 120');
  assert(res24.data.unit_type === 'kg', 'Unit should be kg');
  const itemsAfterReg = (IN_MEMORY_SESSION_ITEMS.get(regSession.sessionId) || []).length;
  assert(itemsAfterReg === itemsBeforeReg, 'Registration must not create a bill row');
  console.log('✅ Test 24 Passed: register_catalog_item registers new SKU without creating a bill row.');

  // Test 25: Follow-up add_line_item uses newly registered item and computes correct total
  const res25 = await dispatchToolCall('add_line_item', {
    item_name: 'urad dal',
    quantity_text: '2 kilo',
  }, regSession, null);

  assert(res25.status === 'ok', 'Follow-up add_line_item should succeed');
  assert(res25.data.canonical_name === 'Urad Dal', 'Should resolve newly registered Urad Dal');
  assert(res25.data.quantity === 2, 'Quantity should be 2 kg');
  assert(res25.data.unit_price === 120, 'Unit price should be Rs 120/kg');
  assert(res25.data.line_total === 240, 'Line total should be 2 * 120 = 240');
  console.log('✅ Test 25 Passed: Follow-up add_line_item resolves newly registered item and prices accurately (2kg * 120 = 240).');

  // Test 26: Duplicate registration fails closed
  const res26a = await dispatchToolCall('register_catalog_item', {
    item_name: 'Urad Dal',
    alias_text: 'urad dal',
    unit_type: 'kg',
    price_text: '130',
  }, regSession, null);
  assert(res26a.status === 'error', 'Duplicate canonical name must fail');
  assert(res26a.earcon === 'warning', 'Duplicate should produce warning earcon');

  const res26b = await dispatchToolCall('register_catalog_item', {
    item_name: 'Kaali Urad',
    alias_text: 'urad dal', // Existing alias
    unit_type: 'kg',
    price_text: '130',
  }, regSession, null);
  assert(res26b.status === 'error', 'Duplicate alias must fail');
  console.log('✅ Test 26 Passed: Duplicate canonical name or alias rejected fail-closed.');

  // Test 27: Invalid rate or unit fails closed
  const res27a = await dispatchToolCall('register_catalog_item', {
    item_name: 'Moong Chhilka',
    unit_type: 'invalid_unit',
    price_text: '100',
  }, regSession, null);
  assert(res27a.status === 'unit_mismatch', 'Invalid unit type must fail with unit_mismatch');

  const res27b = await dispatchToolCall('register_catalog_item', {
    item_name: 'Moong Chhilka',
    unit_type: 'kg',
    price_text: '0 rupaye',
  }, regSession, null);
  assert(res27b.status === 'error', 'Non-positive price must fail');
  console.log('✅ Test 27 Passed: Invalid unit type or non-positive price rejected fail-closed.');

  // Test 28: Mock Supabase client invokes atomic register_catalog_item RPC
  let rpcCalledWith: any = null;
  const mockRegisterDbClient: any = {
    rpc: async (fnName: string, params: any) => {
      if (fnName === 'register_catalog_item') {
        rpcCalledWith = params;
        return {
          data: [{ item_id: 'db-item-99', canonical_name: params.p_canonical_name, unit_type: params.p_unit_type, current_price: params.p_price, alias_text: params.p_alias_text }],
          error: null,
        };
      }
      return { data: null, error: null };
    },
  };

  const res28 = await dispatchToolCall('register_catalog_item', {
    item_name: 'Poha Thin',
    alias_text: 'patla chuda',
    unit_type: 'kg',
    price_text: '55',
  }, regSession, mockRegisterDbClient);

  assert(res28.status === 'ok', 'DB RPC registration should succeed');
  assert(rpcCalledWith !== null, 'RPC must be called');
  assert(rpcCalledWith.p_canonical_name === 'Poha Thin', 'Correct canonical name passed');
  assert(rpcCalledWith.p_alias_text === 'patla chuda', 'Correct alias passed');
  assert(rpcCalledWith.p_unit_type === 'kg', 'Correct unit passed');
  assert(rpcCalledWith.p_price === 55, 'Correct price passed');
  console.log('✅ Test 28 Passed: Mock Supabase client invokes atomic register_catalog_item RPC with correct parameters.');

  // Test 29: When register_catalog_item RPC returns PGRST202 schema cache error, direct table fallback succeeds
  const insertedRows: { items: any[]; aliases: any[]; history: any[] } = {
    items: [],
    aliases: [],
    history: [],
  };

  const schemaMissingClient: any = {
    rpc: async (fnName: string) => {
      if (fnName === 'register_catalog_item') {
        return {
          data: null,
          error: {
            code: 'PGRST202',
            message: 'Could not find the function public.register_catalog_item(p_alias_text, p_canonical_name, p_category, p_price, p_unit_type) in the schema cache',
          },
        };
      }
      return { data: null, error: null };
    },
    from: (table: string) => ({
      select: (cols: string) => ({
        ilike: (col: string, val: string) => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
        eq: (col: string, val: string) => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
        then: (resolve: any) => resolve({ data: [], error: null }),
      }),
      insert: (record: any) => ({
        select: (cols: string) => ({
          single: async () => {
            const row = { id: `mock-fallback-item-${Date.now()}`, ...record };
            insertedRows.items.push(row);
            return { data: row, error: null };
          },
        }),
        then: (resolve: any) => {
          if (table === 'item_aliases') insertedRows.aliases.push(record);
          if (table === 'price_history') insertedRows.history.push(record);
          return resolve({ data: record, error: null });
        },
      }),
      delete: () => ({
        eq: (col: string, val: string) => Promise.resolve({ data: null, error: null }),
      }),
    }),
  };

  const res29 = await dispatchToolCall('register_catalog_item', {
    item_name: 'Masoor Dal',
    alias_text: 'masoor dal',
    unit_type: 'kg',
    price_text: '90 rupya',
  }, regSession, schemaMissingClient);

  assert(res29.status === 'ok', 'Direct table fallback registration must succeed');
  assert(res29.earcon === 'chime', 'Expected chime earcon on fallback success');
  assert(res29.data.canonical_name === 'Masoor Dal', 'Expected Masoor Dal canonical name');
  assert(res29.data.current_price === 90, 'Expected price 90');
  assert(insertedRows.items.length === 1, 'Item row should be inserted');
  assert(insertedRows.aliases.length === 1, 'Alias row should be inserted');
  assert(insertedRows.history.length === 1, 'Price history row should be inserted');
  console.log('✅ Test 29 Passed: register_catalog_item gracefully falls back to direct table inserts on PGRST202 schema cache error.');

  // Test 30: Direct table fallback performs compensating delete if alias insertion fails
  let deletedItemId: string | null = null;
  const aliasFailingClient: any = {
    rpc: async () => ({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function in schema cache' },
    }),
    from: (table: string) => ({
      select: () => ({
        ilike: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        then: (resolve: any) => resolve({ data: [], error: null }),
      }),
      insert: (record: any) => {
        if (table === 'items') {
          return {
            select: () => ({
              single: async () => ({ data: { id: 'orphan-candidate-id', ...record }, error: null }),
            }),
          };
        }
        if (table === 'item_aliases') {
          return {
            then: (resolve: any) => resolve({ data: null, error: { message: 'Unique constraint violation on alias' } }),
          };
        }
        return {
          then: (resolve: any) => resolve({ data: null, error: null }),
        };
      },
      delete: () => ({
        eq: (col: string, val: string) => {
          deletedItemId = val;
          return Promise.resolve({ data: null, error: null });
        },
      }),
    }),
  };

  const res30 = await dispatchToolCall('register_catalog_item', {
    item_name: 'Chana Daal',
    alias_text: 'chana daal',
    unit_type: 'kg',
    price_text: '80',
  }, regSession, aliasFailingClient);

  assert(res30.status === 'error', 'Must fail when alias insertion fails');
  assert(deletedItemId === 'orphan-candidate-id', 'Compensating delete must clean up newly inserted item row');
  console.log('✅ Test 30 Passed: Direct table fallback performs compensating delete on item row if alias insertion fails.');

  // Test 31: Direct table fallback rejects duplicate canonical name or alias
  const duplicateClient: any = {
    rpc: async () => ({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function in schema cache' },
    }),
    from: (table: string) => ({
      select: () => ({
        ilike: () => ({
          maybeSingle: async () => ({ data: { id: 'dup-1', canonical_name: 'Masoor Dal' }, error: null }),
        }),
        then: (resolve: any) => resolve({ data: [], error: null }),
      }),
    }),
  };

  const res31 = await dispatchToolCall('register_catalog_item', {
    item_name: 'Masoor Dal',
    alias_text: 'masoor dal',
    unit_type: 'kg',
    price_text: '90',
  }, regSession, duplicateClient);

  assert(res31.status === 'error', 'Must reject duplicate canonical name in fallback');
  assert(!!res31.message?.includes('already exists in catalog'), 'Duplicate message expected');
  console.log('✅ Test 31 Passed: Direct table fallback enforces duplicate canonical name rejection.');

  // Test 32: update_catalog_price falls back to direct table update on PGRST202 schema cache error
  let updatedPriceId: string | null = null;
  let updatedNewPrice: number | null = null;
  const updatePriceSchemaMissingClient: any = {
    rpc: async (fnName: string) => {
      if (fnName === 'resolve_item_by_alias') {
        return {
          data: [{ item_id: 'item-masoor-1', canonical_name: 'Masoor Dal', unit_type: 'kg', current_price: 90, matched_alias: 'masoor dal', similarity: 1.0, is_exact: true }],
          error: null,
        };
      }
      if (fnName === 'update_item_catalog_price') {
        return {
          data: null,
          error: {
            code: 'PGRST202',
            message: 'Could not find the function public.update_item_catalog_price(p_item_id, p_new_price, p_session_id) in the schema cache',
          },
        };
      }
      return { data: null, error: null };
    },
    from: (table: string) => {
      const builder: any = {
        select: () => builder,
        eq: () => builder,
        ilike: () => builder,
        maybeSingle: async () => ({ data: { current_price: 90, canonical_name: 'Masoor Dal' }, error: null }),
        single: async () => ({ data: { current_price: 90, canonical_name: 'Masoor Dal' }, error: null }),
        update: (fields: any) => {
          if (fields.current_price !== undefined) {
            updatedNewPrice = fields.current_price;
          }
          return {
            eq: (col: string, val: string) => {
              updatedPriceId = val;
              return Promise.resolve({ error: null });
            },
          };
        },
        insert: () => Promise.resolve({ error: null }),
        then: (resolve: any) => resolve({ data: [], error: null }),
      };
      return builder;
    },
  };

  const res32 = await dispatchToolCall('update_catalog_price', {
    item_name: 'masoor dal',
    new_price: 95,
  }, regSession, updatePriceSchemaMissingClient);

  assert(res32.status === 'ok', 'update_catalog_price must succeed with direct table fallback');
  assert(res32.earcon === 'chime', 'Chime earcon expected on price update fallback');
  assert(updatedPriceId !== null, 'Item ID must be targeted for price update');
  assert(updatedNewPrice === 95, 'Price must be updated to 95');
  console.log('✅ Test 32 Passed: update_catalog_price falls back to direct table update on PGRST202 schema cache error.');

  // Test 33: update_catalog_price fails closed on non-schema-cache database errors
  const res33 = await dispatchToolCall('update_catalog_price', {
    item_name: 'masoor dal',
    new_price: 98,
  }, regSession, {
    rpc: async (fnName: string) => {
      if (fnName === 'resolve_item_by_alias') {
        return {
          data: [{ item_id: 'item-masoor-1', canonical_name: 'Masoor Dal', unit_type: 'kg', current_price: 90, matched_alias: 'masoor dal', similarity: 1.0, is_exact: true }],
          error: null,
        };
      }
      if (fnName === 'update_item_catalog_price') {
        return {
          data: null,
          error: { code: '40001', message: 'could not serialize access due to concurrent update' },
        };
      }
      return { data: null, error: null };
    },
    from: () => ({
      select: () => ({
        ilike: () => ({
          maybeSingle: async () => ({ data: { id: 'item-masoor-1', canonical_name: 'Masoor Dal', current_price: 90, unit_type: 'kg' }, error: null }),
        }),
      }),
    }),
  });

  assert(res33.status === 'error', 'Must fail closed on concurrency serialization error');
  assert(res33.earcon === 'warning', 'Warning earcon expected');
  assert(!!res33.message?.includes('concurrent update'), 'Error message must reflect DB serialization error');
  console.log('✅ Test 33 Passed: Non-schema-cache DB errors fail closed immediately without invoking fallback.');

  // Test 34: Loose-weight ceiling rule via add_line_item (250g @ Rs 115/kg -> Rs 29)
  const ceilingSession: SessionContext = {
    sessionId: `test-ceiling-sess-${Date.now()}`,
    customerNumber: 77,
    sessionDate: '2026-11-01',
    status: 'open',
  };
  IN_MEMORY_SESSIONS.set(ceilingSession.sessionId, {
    ...ceilingSession,
    subtotal: 0,
    createdAt: new Date().toISOString(),
  });

  // Temporarily set Chini catalog price to Rs 115
  IN_MEMORY_CATALOG_PRICES.set('item-001', 115);
  const res34 = await dispatchToolCall('add_line_item', {
    item_name: 'chini',
    quantity_text: 'dhai sau gram', // 0.25 kg
  }, ceilingSession, null);

  assert(res34.status === 'ok', 'add_line_item for 0.25 kg chini must succeed');
  assert(res34.data.line_total === 29, `Expected line total Rs 29 (ceil of 0.25 * 115 = 28.75), got Rs ${res34.data.line_total}`);
  console.log('✅ Test 34 Passed: Loose-weight ceiling rule applies to 0.25 kg @ Rs 115 = Rs 29.');

  // Test 35: Loose-weight ceiling rule with negotiated price override
  const res35 = await dispatchToolCall('add_line_item', {
    item_name: 'chini',
    quantity_text: 'aadha kilo', // 0.5 kg
    price_override: '115 rupaye', // override Rs 115
  }, ceilingSession, null);
  assert(res35.status === 'ok', 'add_line_item with price override must succeed');
  assert(res35.data.line_total === 58, `Expected line total Rs 58 (ceil of 0.5 * 115 = 57.5), got Rs ${res35.data.line_total}`);
  console.log('✅ Test 35 Passed: Loose-weight price override applies ceiling rule (0.5 kg @ Rs 115 = Rs 58).');

  // Test 36: Resumed bill is NOT auto-repriced by catalog price update
  const resumedSession: SessionContext = {
    sessionId: `test-resumed-sess-${Date.now()}`,
    customerNumber: 88,
    sessionDate: '2026-11-01',
    status: 'resumed',
  };
  IN_MEMORY_SESSIONS.set(resumedSession.sessionId, {
    ...resumedSession,
    subtotal: 58,
    createdAt: new Date().toISOString(),
  });
  IN_MEMORY_SESSION_ITEMS.set(resumedSession.sessionId, [{
    id: 'resumed-row-1',
    item_id: 'item-001',
    quantity: 0.5,
    unit: 'kg',
    unit_price_used: 115,
    is_price_override: false,
    line_total: 58,
  }]);

  await dispatchToolCall('update_catalog_price', {
    item_name: 'chini',
    new_price: 150,
  }, resumedSession, null);

  const resumedItems = IN_MEMORY_SESSION_ITEMS.get(resumedSession.sessionId)!;
  assert(resumedItems[0].unit_price_used === 115, 'Resumed bill row price must NOT change on catalog update');
  assert(resumedItems[0].line_total === 58, 'Resumed bill row line_total must NOT change on catalog update');
  assert(IN_MEMORY_SESSIONS.get(resumedSession.sessionId)!.subtotal === 58, 'Resumed bill subtotal must NOT change');
  console.log('✅ Test 36 Passed: Resumed bill rows are strictly preserved and never auto-repriced by catalog updates.');

  // Revert Chini catalog price
  IN_MEMORY_CATALOG_PRICES.set('item-001', 44);

  // Test 37: registerCatalogItemAndAddLine loose weight with ceil rule (0.5 kg Suji @ Rs 65/kg -> Rs 33)
  const addAndBillSession: SessionContext = {
    sessionId: `test-add-bill-${Date.now()}`,
    customerNumber: 99,
    sessionDate: '2026-11-01',
    status: 'open',
  };
  IN_MEMORY_SESSIONS.set(addAndBillSession.sessionId, {
    ...addAndBillSession,
    subtotal: 0,
    createdAt: new Date().toISOString(),
  });

  const res37 = await registerCatalogItemAndAddLine({
    canonicalName: 'Suji (Semolina)',
    aliasText: 'suji',
    sellingMode: 'loose_weight',
    unitType: 'kg',
    price: 65,
    quantity: 0.5,
  }, addAndBillSession, null);

  assert(res37.status === 'ok', 'registerCatalogItemAndAddLine must succeed for loose item');
  assert(res37.data.line_total === 33, `Expected line total Rs 33 (ceil of 0.5 * 65 = 32.5), got Rs ${res37.data.line_total}`);
  const items37 = IN_MEMORY_SESSION_ITEMS.get(addAndBillSession.sessionId)!;
  assert(items37.length === 1, 'Line item must be appended to session');
  assert(items37[0].line_total === 33, 'Line total in session must be 33');
  console.log('✅ Test 37 Passed: registerCatalogItemAndAddLine registers loose SKU and adds ceiled line (0.5kg @ Rs 65 -> Rs 33).');

  // Test 38: registerCatalogItemAndAddLine fixed unit item (2 packet Parle-G @ Rs 10 -> Rs 20)
  const res38 = await registerCatalogItemAndAddLine({
    canonicalName: 'Parle-G Biscuit',
    aliasText: 'parle g',
    sellingMode: 'fixed_unit',
    unitType: 'packet',
    price: 10,
    quantity: 2,
  }, addAndBillSession, null);

  assert(res38.status === 'ok', 'registerCatalogItemAndAddLine must succeed for packet item');
  assert(res38.data.line_total === 20, `Expected line total Rs 20, got Rs ${res38.data.line_total}`);
  assert(IN_MEMORY_SESSION_ITEMS.get(addAndBillSession.sessionId)!.length === 2, 'Session now has 2 items');
  console.log('✅ Test 38 Passed: registerCatalogItemAndAddLine registers packet SKU and adds fixed line (2 pkt @ Rs 10 -> Rs 20).');

  // Test 39: registerCatalogItemAndAddLine rejects invalid price/quantity/unit
  const res39a = await registerCatalogItemAndAddLine({
    canonicalName: 'Invalid Price Item',
    sellingMode: 'fixed_unit',
    unitType: 'packet',
    price: -5,
    quantity: 1,
  }, addAndBillSession, null);
  assert(res39a.status === 'error', 'Negative price must be rejected');

  const res39b = await registerCatalogItemAndAddLine({
    canonicalName: 'Invalid Loose Unit',
    sellingMode: 'loose_weight',
    unitType: 'packet',
    price: 50,
    quantity: 1,
  }, addAndBillSession, null);
  assert(res39b.status === 'error', 'Loose weight with packet unit must be rejected');
  console.log('✅ Test 39 Passed: registerCatalogItemAndAddLine rejects invalid price and unit combinations safely.');

  // Test 40: registerCatalogItemAndAddLine fails closed on finalized session
  const finalizedAddBillSession: SessionContext = {
    sessionId: `test-finalized-add-bill-${Date.now()}`,
    customerNumber: 100,
    sessionDate: '2026-11-01',
    status: 'finalized',
  };
  IN_MEMORY_SESSIONS.set(finalizedAddBillSession.sessionId, {
    ...finalizedAddBillSession,
    subtotal: 0,
    createdAt: new Date().toISOString(),
  });

  const res40 = await registerCatalogItemAndAddLine({
    canonicalName: 'Should Fail Item',
    sellingMode: 'fixed_unit',
    unitType: 'packet',
    price: 25,
    quantity: 1,
  }, finalizedAddBillSession, null);
  assert(res40.status === 'error', 'Finalized bill must reject registerCatalogItemAndAddLine');
  console.log('✅ Test 40 Passed: registerCatalogItemAndAddLine is rejected fail-closed on finalized bills.');

  const res40b = await registerCatalogItemAndAddLine({
    canonicalName: 'Legacy Gram Item',
    sellingMode: 'fixed_unit',
    unitType: 'g',
    price: 25,
    quantity: 1,
  }, addAndBillSession, null);
  assert(res40b.status === 'error', 'registerCatalogItemAndAddLine must reject unit g without perQuantityText');
  console.log('✅ Test 40b Passed: registerCatalogItemAndAddLine rejects unit g without perQuantityText.');

  // Test 40c: a pack size inside price_text is refused, never stored as the unit rate
  const res40c = await dispatchToolCall('register_catalog_item', {
    item_name: 'Hidden Pack Item',
    price_text: '25 ka 250g',
    unit_type: 'kg',
  }, addAndBillSession, null);
  assert(res40c.status === 'error', 'price_text containing a pack size must be rejected');
  assert(!getAllCatalogItems().some((i) => i.canonical_name === 'Hidden Pack Item'), 'nothing may be saved');
  console.log('✅ Test 40c Passed: pack size inside price_text saves nothing.');

  // Test 41 (R1.2): Owner phrase pack-price register_catalog_item ("gota sarso ko database me add karo, Rs. 25 ka 250g")
  const res41 = await dispatchToolCall('register_catalog_item', {
    item_name: 'Gota Sarso',
    unit_type: 'g',
    price_text: '25',
    per_quantity_text: '250g',
  }, regSession, null);
  assert(res41.status === 'ok', `Expected ok, got ${res41.status}: ${res41.message}`);
  assert(res41.data.current_price === 100, `Expected ₹100/kg, got ₹${res41.data.current_price}`);
  assert(res41.data.unit_type === 'kg', `Expected unit 'kg' (never 'g'), got '${res41.data.unit_type}'`);
  assert(res41.data.selling_mode === 'loose_weight', `Expected 'loose_weight', got '${res41.data.selling_mode}'`);
  assert(res41.data.pack_label === '₹25 per 250g', `Expected pack_label '₹25 per 250g', got '${res41.data.pack_label}'`);
  console.log('✅ Test 41 Passed: pack-price register_catalog_item computes ₹100/kg and converts g -> kg.');

  // Test 42 (R1.2): Duplicate message tells operator existing rate and how to change it
  const res42 = await dispatchToolCall('register_catalog_item', {
    item_name: 'Gota Sarso',
    unit_type: 'kg',
    price_text: '120',
  }, regSession, null);
  assert(res42.status === 'error', 'Duplicate item must fail');
  assert(
    res42.message === "Gota Sarso already exists at ₹100/kg. Say 'rate … karo' to change it.",
    `Unexpected duplicate message: ${res42.message}`
  );
  console.log('✅ Test 42 Passed: duplicate registration returns helpful existing-rate message.');

  // Test 43 (R1.2): Pack-price update_catalog_price ("sarso ka rate 30 rupaye paav karo")
  const res43 = await dispatchToolCall('update_catalog_price', {
    item_name: 'Gota Sarso',
    new_price: '30 rupaye',
    per_quantity_text: 'paav',
  }, regSession, null);
  assert(res43.status === 'ok', `Expected ok, got ${res43.status}: ${res43.message}`);
  assert(res43.data.new_price === 120, `Expected ₹120/kg, got ₹${res43.data.new_price}`);
  assert(res43.data.pack_label === '₹30 rupaye per paav' || res43.data.pack_label === '₹30 per paav', `Unexpected pack_label: ${res43.data.pack_label}`);
  console.log('✅ Test 43 Passed: pack-price update_catalog_price computes ₹120/kg from ₹30 per paav.');

  console.log('\n🎉 ALL 43 TOOL DISPATCHER TESTS PASSED SUCCESSFULLY!\n');
}

runTests().catch((err) => {
  console.error('\n❌ Test failed with error:', err);
  process.exit(1);
});
