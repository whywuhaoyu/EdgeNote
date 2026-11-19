import { useEffect, useState } from 'react';
import { getEntryEditOwners, isDesktop, onNative, type EntryEditOwners } from './api';

const emptyOwners = {};

export function useEntryEditOwners(generation?: number): EntryEditOwners['owners'] {
  const [state, setState] = useState<EntryEditOwners>();
  useEffect(() => {
    if (!isDesktop || generation === undefined) return;
    let active = true;
    const accept = (next: EntryEditOwners) => {
      if (!active || next.generation !== generation) return;
      setState(current => current?.generation === generation && current.revision > next.revision ? current : next);
    };
    const subscription = onNative<EntryEditOwners>('entry-edit-owners-changed', accept);
    void subscription.then(getEntryEditOwners).then(accept).catch(() => undefined);
    return () => { active = false; void subscription.then(off => off()).catch(() => undefined); };
  }, [generation]);
  return state && state.generation === generation ? state.owners : emptyOwners;
}
