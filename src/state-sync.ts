export interface VisibilitySyncGate {
  notifyDataChanged(): void;
  notifyFocusChanged(): void;
  notifyHidden(): void;
  notifyVisible(): void;
  isStale(): { data: boolean; focus: boolean };
}

export function createVisibilitySyncGate({
  isDocumentHidden,
  onSyncData,
  onSyncFocus,
}: {
  isDocumentHidden: () => boolean;
  onSyncData: () => void;
  onSyncFocus: () => void;
}): VisibilitySyncGate {
  let nativeHidden = false;
  let dataStale = false;
  let focusStale = false;

  const isSuspended = () => nativeHidden || isDocumentHidden();

  return {
    notifyDataChanged() {
      if (isSuspended()) {
        dataStale = true;
        return;
      }
      dataStale = false;
      focusStale = false;
      onSyncData();
    },
    notifyFocusChanged() {
      if (isSuspended()) {
        focusStale = true;
        return;
      }
      focusStale = false;
      onSyncFocus();
    },
    notifyHidden() {
      nativeHidden = true;
    },
    notifyVisible() {
      nativeHidden = false;
      if (isDocumentHidden()) return;
      if (dataStale) {
        dataStale = false;
        focusStale = false;
        onSyncData();
        return;
      }
      if (focusStale) {
        focusStale = false;
        onSyncFocus();
      }
    },
    isStale() {
      return { data: dataStale, focus: focusStale };
    },
  };
}
