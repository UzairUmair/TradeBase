export function hasSaleReturn(id: string, returns: readonly { type: string; originalId: string }[]) {
  return returns.some(entry => entry.type === 'sale' && entry.originalId === id);
}

// Router replacement can leave the editor mounted after the save resolves.
export function createSaveGate() {
  let locked = false;
  return {
    begin() {
      if (locked) return false;
      locked = true;
      return true;
    },
    failed() { locked = false; },
  };
}
