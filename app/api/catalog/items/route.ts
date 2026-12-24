import { NextRequest, NextResponse } from 'next/server';
import { pinsMatch } from '@/lib/ws-auth';
import {
  createCatalogItem,
  changeCatalogItemPrice,
  renameCatalogItem,
  addCatalogItemAlias,
  archiveCatalogItem,
  listArchivedCatalogItems,
  restoreCatalogItem,
} from '@/lib/catalog-admin';

function checkPin(req: NextRequest): NextResponse | null {
  const expectedPin = process.env.SHOP_PIN || (process.env.NODE_ENV === 'production' ? '' : '1234');
  if (!expectedPin) {
    return NextResponse.json({ error: 'Server PIN is not configured' }, { status: 503 });
  }
  const providedPin = req.headers.get('x-shop-pin');
  if (!pinsMatch(providedPin, expectedPin)) {
    return NextResponse.json({ error: 'Unauthorized: Invalid Shop PIN' }, { status: 401 });
  }
  return null;
}

/** Lists archived items so they can be restored. */
export async function GET(req: NextRequest) {
  const denied = checkPin(req);
  if (denied) return denied;

  const res = await listArchivedCatalogItems();
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.status });
  }
  return NextResponse.json({ items: res.data });
}

export async function POST(req: NextRequest) {
  const denied = checkPin(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const res = await createCatalogItem({
      name: body.name ?? body.canonicalName,
      priceText: body.priceText ?? body.price,
      perQuantityText: body.perQuantityText,
      unitType: body.unitType,
      category: body.category,
      aliasText: body.aliasText,
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }
    return NextResponse.json({ item: res.data }, { status: res.status });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Bad request' }, { status: 400 });
  }
}

export async function PATCH(req: NextRequest) {
  const denied = checkPin(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const action = body.action;

    let res;
    switch (action) {
      case 'price':
        res = await changeCatalogItemPrice({
          itemId: body.itemId,
          priceText: body.priceText ?? body.price,
          perQuantityText: body.perQuantityText,
          activeSessionId: body.sessionId ?? null,
        });
        break;
      case 'rename':
        res = await renameCatalogItem({
          itemId: body.itemId,
          newName: body.newName ?? body.name,
        });
        break;
      case 'add_alias':
        res = await addCatalogItemAlias({
          itemId: body.itemId,
          aliasText: body.aliasText,
        });
        break;
      case 'archive':
        res = await archiveCatalogItem({
          itemId: body.itemId,
        });
        break;
      case 'restore':
        res = await restoreCatalogItem({
          itemId: body.itemId,
        });
        break;
      default:
        return NextResponse.json(
          { error: 'Unknown action. Use price, rename, add_alias, archive, or restore.' },
          { status: 400 }
        );
    }

    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }
    return NextResponse.json({ item: res.data }, { status: res.status });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Bad request' }, { status: 400 });
  }
}

export async function DELETE() {
  return NextResponse.json(
    { error: 'Catalogue items are archived via PATCH {action: "archive"}, never hard-deleted.' },
    { status: 405 }
  );
}
