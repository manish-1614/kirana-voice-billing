/**
 * Kirana Voice Billing — Tool Call Batch Planner & Priority Classifier
 *
 * Implements Task 1 of Conflict Resolution and Catalog Priority (2026-10-03):
 * - Partitions tool calls in a voice burst into priority groups:
 *   1. Catalog mutations (`register_catalog_item`, `update_catalog_price`)
 *   2. Bill line additions (`add_line_item`)
 *   3. Non-catalog control/correction tools (`edit_last_line_item`, `close_bill`, etc.)
 * - Preserves stable relative ordering within each group.
 * - Detects and rejects unsafe/incompatible mixed control batches (e.g., close_bill preceding add_line_item,
 *   or start_new_bill following add_line_item) to prevent destructive session leapfrogging.
 * - Guarantees every original call ID is preserved exactly once in the plan.
 */

export type ToolCallCategory = 'catalog_mutation' | 'bill_addition' | 'control_mutation' | 'unknown';

export interface RawToolCall {
  id: string;
  name: string;
  args: any;
}

export interface PlannedToolCall {
  id: string;
  name: string;
  args: any;
  originalIndex: number;
  category: ToolCallCategory;
}

export interface ToolCallBatchPlan {
  isValid: boolean;
  incompatibleReason?: string;
  plannedCalls: PlannedToolCall[];
  originalCalls: RawToolCall[];
}

export function classifyToolCall(name: string): ToolCallCategory {
  switch (name) {
    case 'register_catalog_item':
    case 'update_catalog_price':
      return 'catalog_mutation';

    case 'add_line_item':
      return 'bill_addition';

    case 'edit_last_line_item':
    case 'close_bill':
    case 'finalize_bill':
    case 'reopen_bill':
    case 'start_new_bill':
    case 'open_session':
      return 'control_mutation';

    default:
      return 'unknown';
  }
}

/**
 * Plans and orders a batch of Gemini tool calls for an utterance.
 * Guarantees that catalog mutations run first, followed by bill line additions,
 * while rejecting dangerous mixed control batches.
 */
export function planToolCallBatch(calls: RawToolCall[]): ToolCallBatchPlan {
  if (!calls || calls.length === 0) {
    return {
      isValid: true,
      plannedCalls: [],
      originalCalls: [],
    };
  }

  const annotated: PlannedToolCall[] = calls.map((call, index) => ({
    id: call.id,
    name: call.name,
    args: call.args,
    originalIndex: index,
    category: classifyToolCall(call.name),
  }));

  // Detect unsafe mixed control batches:
  // 1. Session lifecyle controls (close_bill, start_new_bill, open_session)
  const sessionControls = annotated.filter((c) =>
    ['close_bill', 'finalize_bill', 'reopen_bill', 'start_new_bill', 'open_session'].includes(c.name)
  );
  const billAdds = annotated.filter((c) => c.category === 'bill_addition');
  const catalogMutations = annotated.filter((c) => c.category === 'catalog_mutation');

  if (sessionControls.length > 0) {
    // If multiple distinct session lifecycle actions exist in the same burst (e.g. start_new_bill AND close_bill)
    if (sessionControls.length > 1) {
      return {
        isValid: false,
        incompatibleReason: `Incompatible mixed control batch: Multiple session lifecycle actions (${sessionControls.map((c) => c.name).join(', ')}) cannot be executed safely in a single utterance.`,
        plannedCalls: annotated,
        originalCalls: calls,
      };
    }

    const sessionControl = sessionControls[0];

    // If close_bill was spoken before add_line_item in original order,
    // closing the bill would invalidate subsequent additions.
    if ((sessionControl.name === 'close_bill' || sessionControl.name === 'finalize_bill') && billAdds.some((a) => a.originalIndex > sessionControl.originalIndex)) {
      return {
        isValid: false,
        incompatibleReason: `Incompatible mixed control batch: "${sessionControl.name}" preceded bill additions ("add_line_item"). Cannot add items to a closed bill in the same utterance.`,
        plannedCalls: annotated,
        originalCalls: calls,
      };
    }

    // If start_new_bill was spoken after add_line_item in original order,
    // it is ambiguous whether the items belong to the active bill or the new bill.
    if (sessionControl.name === 'start_new_bill' && (billAdds.length > 0 || catalogMutations.length > 0)) {
      if (sessionControl.originalIndex > 0) {
        return {
          isValid: false,
          incompatibleReason: `Incompatible mixed control batch: "start_new_bill" appeared after bill items or catalog actions. Session boundary is ambiguous.`,
          plannedCalls: annotated,
          originalCalls: calls,
        };
      }
    }
  }

  // Partition into ordered priority groups preserving relative order within each:
  // Priority 0 (if valid start_new_bill was at index 0): session initialization
  // Priority 1: Catalog mutations (register_catalog_item, update_catalog_price)
  // Priority 2: Bill line additions (add_line_item)
  // Priority 3: Non-catalog corrections / controls (edit_last_line_item, close_bill)
  // Priority 4: Unknowns
  const p0SessionInit: PlannedToolCall[] = [];
  const p1Catalog: PlannedToolCall[] = [];
  const p2BillAdds: PlannedToolCall[] = [];
  const p3Controls: PlannedToolCall[] = [];
  const p4Unknowns: PlannedToolCall[] = [];

  for (const item of annotated) {
    if (item.name === 'start_new_bill' && item.originalIndex === 0) {
      p0SessionInit.push(item);
    } else if (item.category === 'catalog_mutation') {
      p1Catalog.push(item);
    } else if (item.category === 'bill_addition') {
      p2BillAdds.push(item);
    } else if (item.category === 'control_mutation') {
      p3Controls.push(item);
    } else {
      p4Unknowns.push(item);
    }
  }

  const plannedCalls: PlannedToolCall[] = [
    ...p0SessionInit,
    ...p1Catalog,
    ...p2BillAdds,
    ...p3Controls,
    ...p4Unknowns,
  ];

  return {
    isValid: true,
    plannedCalls,
    originalCalls: calls,
  };
}
