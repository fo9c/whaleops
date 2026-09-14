export function videoRecreationMode(run = {}) {
  const types = new Set((run.inputMedia || []).map(item => item.type));
  // Native playground modes retain edit/extend intent, which media alone cannot distinguish.
  if (['first', 'first-last', 'reference', 'edit', 'extend', 'document'].includes(run.mode)) return run.mode;
  if (types.has('file')) return 'document';
  if (types.has('first_frame')) return types.has('last_frame') ? 'first-last' : 'first';
  if (types.size || ['one-click-remake', 'replacement'].includes(run.mode)) return 'reference';
  return 'text';
}
