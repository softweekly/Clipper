let draggedAssetId: string | null = null;

export function setDraggedAssetId(assetId: string): void {
  draggedAssetId = assetId;
}

export function getDraggedAssetId(): string | null {
  return draggedAssetId;
}

export function clearDraggedAssetId(): void {
  draggedAssetId = null;
}
