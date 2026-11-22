/** Includes the disarm tick and persistent parking handoff; shared with the game-loop regression fixture. */
export function retainADASOutputForStep(enabled: boolean, wasEnabled: boolean, retainsDisarmedHold: boolean): boolean {
  return enabled || wasEnabled || retainsDisarmedHold;
}

/** Disarm output is exclusive for that step; later assistance consumes its adapted handoff input. */
export function allowOrdinaryAssistanceForStep(enabled: boolean, wasEnabled: boolean): boolean {
  return !enabled && !wasEnabled;
}
